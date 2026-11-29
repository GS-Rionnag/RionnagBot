"""Store the DMs the app should handle, and wake it.

Accepted senders are members of the scrim post server (seen through the account's mutual
servers with them) and the people the app allows in `dm_allow`. Everyone else is ignored.
"""

import asyncio
import json
import logging
from collections import defaultdict
from time import time

import discord
from curl_cffi.requests import RequestsError

log = logging.getLogger(__name__)

HANDLED = (discord.MessageType.default, discord.MessageType.reply)
# Waits before asking again about a sender whose profile could not be read.
CHECK_RETRIES = (5, 30)
# Past this many remembered senders, expired answers are dropped.
REMEMBERED = 1000


class DirectMessages:
    def __init__(self, store, link, *, source_guild, cache_seconds, on_captcha=lambda: None,
                 clock=time, sleep=asyncio.sleep):
        self.store = store
        self.link = link
        self.source_guild = source_guild
        self.cache_seconds = cache_seconds
        self.on_captcha = on_captcha
        self.clock = clock
        self.sleep = sleep
        self.checked = {}  # user ID -> (good until, is a member)
        self.locks = defaultdict(asyncio.Lock)

    async def on_message(self, client, message):
        if not self.incoming(client, message):
            return
        # One sender at a time: their messages stay in order and are checked once.
        async with self.locks[message.author.id]:
            if self.allowed(message.author.id) or await self.member(message.author):
                if self.save(message):
                    await self.link.wake_node("dm")

    def incoming(self, client, message):
        channel = message.channel
        # A channel the library has not cached yet has no type, but a server message still
        # names its server.
        return (
            client.user is not None
            and message.guild is None
            and getattr(channel, "guild_id", None) is None
            and channel.type in (discord.ChannelType.private, None)
            and message.type in HANDLED
            and message.author.id != client.user.id
            and not message.author.bot
        )

    def allowed(self, user_id):
        row = self.store.db.execute(
            "SELECT 1 FROM dm_allow WHERE user_id = ? AND until > ?",
            (str(user_id), int(self.clock())),
        ).fetchone()
        return row is not None

    async def member(self, author):
        until, found = self.checked.get(author.id, (0, False))
        if self.clock() < until:
            return found
        for delay in (0, *CHECK_RETRIES):
            if delay:
                await self.sleep(delay)
            try:
                profile = await author.profile(with_mutual_guilds=True, with_mutual_friends=False)
                found = any(guild.id == self.source_guild for guild in profile.mutual_guilds or ())
            except (discord.NotFound, discord.Forbidden):
                found = False  # Discord shows no profile for someone with nothing in common.
            except discord.CaptchaRequired:
                self.on_captcha()
                break  # Asking again would only draw more attention to the account.
            except (discord.HTTPException, RequestsError, OSError, TimeoutError) as error:
                log.warning("Could not check a sender (%s)", type(error).__name__)
                continue
            self.remember(author.id, found)
            return found
        log.warning("A direct message was left unread because its sender could not be checked")
        return False

    def remember(self, user_id, found):
        now = self.clock()
        if len(self.checked) >= REMEMBERED:
            self.checked = {key: value for key, value in self.checked.items() if value[0] > now}
        self.checked[user_id] = (now + self.cache_seconds, found)

    def save(self, message):
        attachments = [
            {"url": a.url, "filename": a.filename, "size": a.size, "content_type": a.content_type}
            for a in message.attachments
        ]
        return self.store.db.execute(
            """INSERT INTO dm_inbox (message_id, channel_id, author_id, author_name,
                   author_avatar_url, content, attachments, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(message_id) DO NOTHING""",
            (str(message.id), str(message.channel.id), str(message.author.id),
             message.author.display_name, message.author.display_avatar.url, message.content,
             json.dumps(attachments), int(message.created_at.timestamp())),
        ).rowcount
