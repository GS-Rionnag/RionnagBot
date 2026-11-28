"""The assistant account: the few Discord actions the sidecar performs as that user.

Everything goes through discord.py-self, so requests look like the account's own client.
The library retries a message create after gateway errors and timeouts, which can post the
same DM or advert twice, so its HTTP session is wrapped to try a create only once.
"""

import io
import re
from dataclasses import dataclass
from datetime import UTC, datetime

import discord
from curl_cffi.requests import RequestsError

MESSAGE_CREATE = re.compile(r"/channels/[0-9]+/messages(?:\?.*)?$")
# The only places a queued attachment may be fetched from.
ATTACHMENT_ROOTS = ("https://cdn.discordapp.com/", "https://media.discordapp.net/")
HISTORY_LIMIT = 100


class Unconfirmed(RuntimeError):
    """A message create may or may not have reached Discord."""


class AttachmentError(Exception):
    """An attachment cannot be fetched, now or later."""


@dataclass(frozen=True)
class SentMessage:
    message_id: str
    own: bool
    content: str
    nonce: str | None
    attachments: int


class SingleCreate:
    """The library's session, except that a message create gets exactly one attempt.

    A rate limit is a definite rejection, so retrying that stays the library's job.
    """

    def __init__(self, session):
        self.session = session

    def __getattr__(self, name):
        return getattr(self.session, name)

    async def request(self, method, url, **kwargs):
        if method != "POST" or not MESSAGE_CREATE.search(url):
            return await self.session.request(method, url, **kwargs)
        try:
            response = await self.session.request(method, url, **kwargs)
        except (RequestsError, OSError):
            raise Unconfirmed("The message create was not answered") from None
        # Success and client errors are final answers. After anything else it may have posted.
        if response.status_code in (200, 201, 204) or 400 <= response.status_code < 500:
            return response
        raise Unconfirmed("The message create was not confirmed")


class Account:
    def __init__(self, client, downloads):
        """`downloads` is a plain HTTP session, without the account's credentials."""
        self.client = client
        self.downloads = downloads
        self.accepted = set()

    async def guard(self):
        http = self.client.http
        await http.startup()
        # Raises if a library update moves the session: sending nothing beats sending twice.
        session = http._HTTPClient__session
        if not isinstance(session, SingleCreate):
            http._HTTPClient__session = SingleCreate(session)

    async def dm_channel(self, user_id, *, accept=False):
        channel = await self.client.create_dm(discord.Object(user_id))
        # A stranger's first DM waits as a message request, which is accepted before replying.
        if accept and not channel.is_accepted() and channel.id not in self.accepted:
            try:
                await channel.accept()
            except discord.CaptchaRequired:
                raise
            except discord.HTTPException as error:
                if error.status == 429 or error.status >= 500:
                    raise
                # Already accepted elsewhere, or refused: the send gives the final answer.
            self.accepted.add(channel.id)
        return channel.id

    async def send(self, channel_id, content, *, nonce, files=()):
        await self.guard()
        uploads = [discord.File(io.BytesIO(data), filename=name) for name, data in files]
        message = await self.client.get_partial_messageable(channel_id).send(
            content or None, nonce=nonce, files=uploads or None,
            allowed_mentions=discord.AllowedMentions.none(),
        )
        return str(message.id)

    def message(self, channel_id, message_id):
        return self.client.get_partial_messageable(channel_id).get_partial_message(message_id)

    async def edit(self, channel_id, message_id, content):
        await self.message(channel_id, message_id).edit(
            content=content, allowed_mentions=discord.AllowedMentions.none()
        )

    async def delete(self, channel_id, message_id):
        await self.message(channel_id, message_id).delete()

    async def react(self, channel_id, message_id, emoji):
        await self.message(channel_id, message_id).add_reaction(emoji)

    async def history(self, channel_id, after, before):
        """The channel's messages between two Unix times."""
        found = self.client.get_partial_messageable(channel_id).history(
            after=datetime.fromtimestamp(after, UTC), before=datetime.fromtimestamp(before, UTC),
            limit=HISTORY_LIMIT,
        )
        return [
            SentMessage(
                str(message.id), message.author.id == self.client.user.id, message.content,
                None if message.nonce is None else str(message.nonce), len(message.attachments),
            )
            async for message in found
        ]

    async def download(self, url, limit):
        """The file's bytes, or None when it is larger than `limit`."""
        if not isinstance(url, str) or not url.startswith(ATTACHMENT_ROOTS):
            raise AttachmentError
        async with self.downloads.get(url, allow_redirects=False) as response:
            if response.status == 429 or response.status >= 500:
                raise OSError("Attachment host unavailable")
            if response.status != 200:
                raise AttachmentError
            if (response.content_length or 0) > limit:
                return None
            data = bytearray()
            async for chunk in response.content.iter_chunked(65_536):
                data += chunk
                if len(data) > limit:
                    return None
            return bytes(data)
