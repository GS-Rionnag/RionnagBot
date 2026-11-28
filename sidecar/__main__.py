"""Run the independent search endpoint and opt-in Discord features."""

import argparse
import asyncio
import logging
from contextlib import closing
from functools import partial
from pathlib import Path
from tempfile import gettempdir

import aiohttp
import discord

from rionnag.instance import SingleInstance

from .adverts import ADVERT_SCHEMA_VERSION, Adverts, post_once
from .collector import Collector
from .config import load_settings, snowflake
from .extraction import Extractor
from .fallback import Codex
from .search import start_search
from .store import open_store

log = logging.getLogger("sidecar.runner")


class Gateway(discord.Client):
    def __init__(self, collector):
        super().__init__(chunk_guilds_at_startup=False)
        self.collector = collector
        self.refresh_needed = asyncio.Event()

    async def on_error(self, event_method, /, *args, **kwargs):
        log.error("A Discord event could not be processed")
        self.refresh_needed.set()

    async def on_ready(self):
        log.info("Sidecar account connected")
        self.refresh_needed.set()

    async def on_message(self, message):
        await self.collector.on_message(self, message)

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


async def watch_adverts(gateway, adverts):
    while True:
        await gateway.wait_until_ready()
        await adverts.run_once()
        await asyncio.sleep(10)


async def connect(gateway, token):
    await gateway.start(token)
    raise RuntimeError("Discord gateway closed")


async def run(args, settings):
    minimum_version = ADVERT_SCHEMA_VERSION if settings.destination else 1
    store = open_store(args.database, minimum_version=minimum_version)
    if store is None:
        log.info("Waiting for the app database migration")
    while store is None:
        await asyncio.sleep(1)
        store = open_store(args.database, minimum_version=minimum_version)

    with closing(store.db):
        runner = await start_search(args.port, settings.browser_fallback)
        log.info("Rivals search is listening on loopback")
        try:
            if not settings.user_token:
                await asyncio.Future()
                return

            internal = {args.rionnag_guild, args.third_eye_guild}
            collector = Collector(store, settings.sources, internal)
            fallback = (
                Codex(settings.codex_executable, settings.codex_model) if settings.llm_enabled else None
            )
            extractor = Extractor(store, fallback)
            async with (
                Gateway(collector) as gateway,
                aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as http,
                asyncio.TaskGroup() as tasks,
            ):
                tasks.create_task(connect(gateway, settings.user_token))
                if settings.sources:
                    tasks.create_task(gateway.refresh_sources())
                    tasks.create_task(extractor.run(collector.changed, collector.lookback))
                if settings.destination:
                    adverts = Adverts(
                        store, gateway, partial(post_once, http, settings.user_token),
                        guild_id=args.rionnag_guild, third_eye_id=args.third_eye_guild,
                        destination_id=settings.destination,
                    )
                    tasks.create_task(watch_adverts(gateway, adverts))
        finally:
            await runner.cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8101)
    parser.add_argument("--rionnag-guild", type=snowflake, default=1554260744327929987)
    parser.add_argument("--third-eye-guild", type=snowflake, default=1549838808680374293)
    parser.add_argument("--settings", type=Path, default=Path(__file__).with_name("sidecar.env"))
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if args.rionnag_guild == args.third_eye_guild:
        parser.error("The configured guilds must differ")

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
