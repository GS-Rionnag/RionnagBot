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

    async def process(self, now):
        batch = self.store.pending(self.batch_size, retry_before=now - self.retry_seconds)
        unresolved = []
        for source in batch:
            offers = parse(source, now)
            if offers:
                self.store.complete(source, offers, "parsed", now=now)
            else:
                pieces = evidence(source, now) if self.fallback else []
                if any(ranks for _, ranks, _, _ in pieces) and any(slots for _, _, _, slots in pieces):
                    unresolved.append(source)
                else:
                    self.store.complete(source, [], "none", now=now)

        if unresolved:
            if now >= self.retry_at:
                started = monotonic()
                try:
                    raw = await asyncio.to_thread(self.fallback, unresolved, now)
                    result = decode(raw, unresolved, now + int(monotonic() - started))
                except (ValueError, RuntimeError, OSError, subprocess.SubprocessError):
                    self.retry_at = now + int(monotonic() - started) + self.retry_seconds
                    log.warning("Scrim extraction provider failed; retrying after its cooldown")
                else:
                    for source in unresolved:
                        offers = result[source.message_id]
                        self.store.complete(source, offers, "llm" if offers else "none", now=now)
                    return len(batch)
            for source in unresolved:
                self.store.complete(source, [], "failed", now=now)
        return len(batch)

    async def run(self, changed, lookback):
        while True:
            now = int(time())
            self.store.prune(now, now - int(lookback.total_seconds()))
            if await self.process(now) == self.batch_size:
                await asyncio.sleep(0)
                continue
            try:
                await asyncio.wait_for(changed.wait(), timeout=self.retry_seconds)
            except TimeoutError:
                continue
            changed.clear()
            await asyncio.sleep(1)
