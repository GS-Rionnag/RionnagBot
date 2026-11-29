"""Run the independent search endpoint and opt-in Discord features."""

import argparse
import asyncio
import logging
from contextlib import closing
from pathlib import Path
from tempfile import gettempdir

import aiohttp
import discord

from .account import Account
from .collector import AdvertActivity, Collector
from .config import load_settings
from .dms import DirectMessages
from .extraction import Extractor
from .fallback import configured_fallback
from .instance import SingleInstance
from .link import Link
from .outbox import Outbox, SendGate
from .search import start_search
from .store import open_store

log = logging.getLogger("sidecar.runner")


class Gateway(discord.Client):
    def __init__(self, collector, *listeners):
        super().__init__(chunk_guilds_at_startup=False)
        self.collector = collector
        self.listeners = (collector, *listeners)
        self.refresh_needed = asyncio.Event()

    async def on_error(self, event_method, /, *args, **kwargs):
        log.error("A Discord event could not be processed")
        self.refresh_needed.set()

    async def on_ready(self):
        log.info("Sidecar account connected")
        self.refresh_needed.set()

    async def on_message(self, message):
        # Side by side, so a slow sender check or one failure does not hold up the others.
        await asyncio.gather(*(listener.on_message(self, message) for listener in self.listeners))

    async def on_raw_message_edit(self, event):
        await self.collector.on_edit(self, event)

    async def on_raw_message_delete(self, event):
        await self.collector.on_delete(event, [event.message_id])

    async def on_raw_bulk_message_delete(self, event):
        await self.collector.on_delete(event, event.message_ids)

    async def refresh_sources(self):
        while True:
            await self.wait_until_ready()
            self.refresh_needed.clear()
            await self.collector.refresh(self)
            try:
                await asyncio.wait_for(self.refresh_needed.wait(), timeout=300)
            except TimeoutError:
                pass


async def connect(gateway, token):
    await gateway.start(token)
    raise RuntimeError("Discord gateway closed")


async def run(args, settings):
    store = open_store(args.database)
    if store is None:
        log.info("Waiting for the app database migration")
    while store is None:
        await asyncio.sleep(1)
        store = open_store(args.database)

    with closing(store.db):
        outbox_wake = asyncio.Event()
        runner = await start_search(
            args.port, settings.browser_fallback, secret=settings.link_secret, wake=outbox_wake
        )
        log.info("Rivals search is listening on loopback")
        if not settings.link_secret:
            log.warning("No link secret, so the app cannot wake the sidecar. "
                        "Expected only outside the supervisor.")
        try:
            if not settings.user_token:
                await asyncio.Future()
                return

            collector = Collector(store, settings.sources)
            extractor = Extractor(
                store, configured_fallback(settings) if settings.sources else None,
                daily_calls=settings.llm_daily_calls,
            )
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=30)) as http:
                link = Link(settings.link_secret, settings.node_link_port, http)
                gate = SendGate()
                gateway = Gateway(
                    collector,
                    AdvertActivity(store, link, settings.advert_channel),
                    DirectMessages(
                        store, link, source_guild=settings.dm_source_guild,
                        cache_seconds=settings.dm_mutual_cache_seconds, on_captcha=gate.pause,
                    ),
                )
                async with gateway, asyncio.TaskGroup() as tasks:
                    outbox = Outbox(
                        store, Account(gateway, http), link, send_enabled=settings.send_enabled,
                        advert_channel=settings.advert_channel, gate=gate,
                        advert_dry_run=settings.advert_dry_run,
                    )
                    tasks.create_task(connect(gateway, settings.user_token))
                    tasks.create_task(outbox.run(gateway.wait_until_ready, outbox_wake))
                    if settings.sources:
                        tasks.create_task(gateway.refresh_sources())
                        tasks.create_task(extractor.run(collector.changed, collector.lookback))
        finally:
            await runner.cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8101)
    parser.add_argument("--settings", type=Path, default=Path(__file__).with_name("sidecar.env"))
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")

    # Third-party diagnostics can include Discord/provider payloads. Log only our own summaries.
    logging.getLogger().addHandler(logging.NullHandler())
    logger = logging.getLogger("sidecar")
    logger.addHandler(logging.StreamHandler())
    logger.propagate = False
    logger.setLevel(logging.INFO)
    try:
        settings = load_settings(args.settings)
    except ValueError:
        log.error("Sidecar settings are invalid. Check sidecar.env.example.")
        return 2
    except OSError:
        log.error("Sidecar settings could not be read")
        return 2

    try:
        with SingleInstance(Path(gettempdir()) / "rionnag-esports-sidecar.lock"):
            asyncio.run(run(args, settings))
    except KeyboardInterrupt:
        return 0
    except Exception as error:
        log.error("Sidecar stopped (%s)", type(error).__name__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
