"""Advance durable source revisions through deterministic and fallback extraction."""

import asyncio
import logging
import subprocess
from time import monotonic, time

from .fallback import decode
from .offers import evidence, parse

log = logging.getLogger(__name__)


class Extractor:
    def __init__(self, store, fallback, *, batch_size=12, retry_seconds=60):
        self.store = store
        self.fallback = fallback
        self.batch_size = batch_size
        self.retry_seconds = retry_seconds
        self.retry_at = 0
        self.fallback_ready = asyncio.Event()

    def classify(self, now):
        batch = self.store.pending(self.batch_size)
        for source in batch:
            offers = parse(source, now)
            if offers:
                self.store.complete(source, offers, "parsed", now=now)
            else:
                pieces = evidence(source, now) if self.fallback else []
                if any(ranks for _, ranks, _, _ in pieces) and any(slots for _, _, _, slots in pieces):
                    self.store.defer(source)
                    self.fallback_ready.set()
                else:
                    self.store.complete(source, [], "none", now=now)
        return len(batch)

    async def resolve(self, now):
        if now < self.retry_at:
            return 0
        batch = self.store.fallback_batch(self.batch_size, now - self.retry_seconds)
        if not batch:
            return 0
        started = monotonic()
        try:
            raw = await asyncio.to_thread(self.fallback, batch, now)
            result = decode(raw, batch, now + int(monotonic() - started))
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError):
            finished = now + int(monotonic() - started)
            self.retry_at = finished + self.retry_seconds
            log.warning("Scrim extraction provider failed; retrying after its cooldown")
            for source in batch:
                self.store.complete(source, [], "failed", now=finished)
        else:
            for source in batch:
                offers = result[source.message_id]
                self.store.complete(source, offers, "llm" if offers else "none", now=now)
        return len(batch)

    async def run(self, changed, lookback):
        async with asyncio.TaskGroup() as tasks:
            tasks.create_task(self.parse_pending(changed, lookback))
            if self.fallback:
                tasks.create_task(self.resolve_pending())

    async def parse_pending(self, changed, lookback):
        while True:
            now = int(time())
            self.store.prune(now, now - int(lookback.total_seconds()))
            if self.classify(now) == self.batch_size:
                await asyncio.sleep(0)
                continue
            try:
                await asyncio.wait_for(changed.wait(), timeout=self.retry_seconds)
            except TimeoutError:
                continue
            changed.clear()

    async def resolve_pending(self):
        while True:
            if await self.resolve(int(time())) == self.batch_size:
                continue
            try:
                await asyncio.wait_for(self.fallback_ready.wait(), timeout=self.retry_seconds)
            except TimeoutError:
                continue
            self.fallback_ready.clear()
            # Coalesce a burst of unresolved posts into one call.
            await asyncio.sleep(1)
