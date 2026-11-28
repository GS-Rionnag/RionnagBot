"""Watch server channels: the scrim finder channels, and activity under the advert."""

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta

import discord
from curl_cffi.requests import RequestsError

from .store import Source

log = logging.getLogger(__name__)


class Collector:
    def __init__(self, store, channels, lookback_hours=24):
        self.store = store
        self.lookback = timedelta(hours=lookback_hours)
        self.locks = {channel: asyncio.Lock() for channel in channels}
        self.changed = asyncio.Event()

    def in_server(self, obj):
        return getattr(obj, "guild", None) is not None

    def save(self, client, message, *, history=False):
        if not self.in_server(message) or client.user is None:
            return
        channel_id, message_id = str(message.channel.id), str(message.id)
        if message.author.id == client.user.id:
            self.store.delete(channel_id, [message_id])
            if history:
                self.store.advance(channel_id, message_id)
            return
        source = Source(
            message_id, channel_id, str(message.guild.id), str(message.author.id),
            int(message.created_at.timestamp()), message.content,
            json.dumps([embed.to_dict() for embed in message.embeds], sort_keys=True),
            message.jump_url,
        )
        if self.store.put(source, history=history):
            self.changed.set()

    async def catch_up(self, client, channel_id):
        async with self.locks[channel_id]:
            channel = client.get_channel(channel_id) or await client.fetch_channel(channel_id)
            if not self.in_server(channel):
                return
            key = str(channel_id)
            known = self.store.known_messages(key)
            floor = datetime.now(UTC) - self.lookback
            cursor = self.store.cursor(key)
            if cursor is not None:
                floor = min(floor, discord.utils.snowflake_time(cursor))
            if known:
                # Replay retained future offers too, so offline edits and deletes take effect.
                floor = min(floor, datetime.fromtimestamp(min(known.values()) - 1, UTC))
            async for message in channel.history(after=floor, oldest_first=True, limit=None):
                self.save(client, message, history=True)
                known.pop(str(message.id), None)
            self.store.delete(key, known)

    async def refresh(self, client):
        for channel_id in self.locks:
            try:
                await self.catch_up(client, channel_id)
            except (discord.HTTPException, RequestsError, OSError, TimeoutError):
                log.warning("Could not refresh a scrim source channel")

    async def on_message(self, client, message):
        if message.channel.id in self.locks and self.in_server(message):
            async with self.locks[message.channel.id]:
                self.save(client, message)

    def watches_event(self, event):
        return event.channel_id in self.locks and event.guild_id is not None

    async def on_edit(self, client, event):
        if not self.watches_event(event):
            return
        async with self.locks[event.channel_id]:
            try:
                channel = client.get_channel(event.channel_id) or await client.fetch_channel(event.channel_id)
                if self.in_server(channel):
                    self.save(client, await channel.fetch_message(event.message_id))
            except discord.NotFound:
                self.store.delete(str(event.channel_id), [str(event.message_id)])
            except (discord.HTTPException, RequestsError, OSError, TimeoutError):
                log.warning("Could not refresh an edited scrim source message")

    async def on_delete(self, event, message_ids):
        if self.watches_event(event):
            async with self.locks[event.channel_id]:
                self.store.delete(str(event.channel_id), map(str, message_ids))


class AdvertActivity:
    """Count what others post under the advert, so the app knows when to bump it."""

    def __init__(self, store, link, channel_id):
        self.store = store
        self.link = link
        self.channel_id = channel_id

    async def on_message(self, client, message):
        if (
            self.channel_id is None or message.channel.id != self.channel_id
            or client.user is None or message.author.id == client.user.id
        ):
            return
        # The app creates the row when it first posts; until then there is nothing to bump.
        counted = self.store.db.execute(
            """UPDATE advert_post SET others_since_post = others_since_post + 1
               WHERE id = 1 AND channel_id = ?""",
            (str(self.channel_id),),
        ).rowcount
        if counted:
            await self.link.wake_node("advert")
