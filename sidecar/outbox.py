"""Carry out the app's queued assistant actions in order, without ever sending a message twice.

A row is claimed (`sending`) right before its one attempt. If nobody knows whether a message
arrived, the row becomes `uncertain` and the channel's recent history decides between `done`
and `failed`. Reactions, edits and deletes are safe to repeat, so those are tried again.
"""

import asyncio
import json
import logging
import re
import sqlite3
from collections import Counter
from time import time

import discord

from .account import AttachmentError

log = logging.getLogger(__name__)

SENDS = ("dm_send", "advert_post")
# Waits between attempts at one row. When they run out the row fails.
RETRY_DELAYS = (5, 15, 30, 60, 120, 300)
RECONCILE_DELAY = 10
SWEEP_SECONDS = 30
# Where a claimed message can sit in history, in seconds around the claim.
HISTORY_BEFORE, HISTORY_AFTER = 60, 300
UPLOAD_LIMIT = 10 * 1024 * 1024
MAX_FILES = 10
NONCE_LENGTH = 25


class Refused(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def text(payload, key, *, minimum=0, maximum=None):
    value = payload.get(key)
    if not isinstance(value, str) or len(value) < minimum or (maximum and len(value) > maximum):
        raise Refused("invalid_payload")
    return value


def discord_id(payload, key):
    value = text(payload, key)
    if not re.fullmatch(r"[0-9]{1,20}", value):
        raise Refused("invalid_payload")
    return int(value)


def attachments_of(payload):
    items = payload.get("attachments") or []
    if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
        raise Refused("invalid_payload")
    return [(text(item, "url", minimum=1), text(item, "filename", minimum=1)) for item in items]


def compose(content, links):
    """The text sent when some attachments go as links."""
    return "\n".join(part for part in (content, *links) if part).strip()


def same_message(message, content, urls):
    """Whether history's message is this send, for when it no longer carries the nonce."""
    found = message.content.strip()
    lines = set(found.split("\n"))
    linked = [url for url in urls if url in lines]
    return message.attachments + len(linked) == len(urls) and found == compose(content, linked)


def refusal(kind, error):
    """The final error code for a failure, "done" if nothing is left to do, else None."""
    if isinstance(error, Refused):
        return error.code
    if isinstance(error, AttachmentError):
        return "attachment_failed"
    if isinstance(error, discord.CaptchaRequired):
        return "captcha_required"
    if isinstance(error, discord.Forbidden):
        return "dm_closed" if kind == "dm_send" else "forbidden"
    if isinstance(error, discord.NotFound):
        return "done" if kind == "advert_delete" else "not_found"
    if isinstance(error, discord.HTTPException) and 400 <= error.status < 500 and error.status != 429:
        return f"http_{error.status}"
    return None


def rate_limited(error):
    return isinstance(error, discord.RateLimited) or (
        isinstance(error, discord.HTTPException) and error.status == 429
    )


class SendGate:
    """Closed until the sidecar restarts once Discord asks the account for a captcha.

    Going on acting after that is what gets an account banned.
    """

    def __init__(self):
        self.paused = False
        # Whether a failed row has told the app.
        self.reported = False

    def pause(self):
        if not self.paused:
            self.paused = True
            log.error("Discord asked the account for a captcha. Nothing more is sent until "
                      "the sidecar restarts.")


class Outbox:
    def __init__(self, store, account, link, *, send_enabled, advert_channel, gate=None,
                 advert_dry_run=False, clock=time):
        self.store = store
        self.account = account
        self.link = link
        self.send_enabled = send_enabled
        self.advert_channel = advert_channel
        # Testing: adverts are logged and given made-up message IDs; nothing is posted.
        self.advert_dry_run = advert_dry_run
        self.fake_ids = 0
        self.gate = gate or SendGate()
        self.clock = clock
        self.attempts = Counter()
        self.not_before = {}

    def recover(self):
        """Doubt every claimed row. Only for when no attempt is running: at start, between passes.

        `updated_at` keeps the claim time, which bounds the history check.
        """
        self.store.db.execute(
            "UPDATE sidecar_outbox SET status = 'uncertain' WHERE status = 'sending'"
        )

    async def run(self, ready, wake):
        self.recover()
        while True:
            await ready()
            wake.clear()
            wait = None
            try:
                self.recover()
                wait = await self.drain()
            except sqlite3.OperationalError:
                log.warning("The send queue could not be updated")
            try:
                await asyncio.wait_for(wake.wait(), timeout=min(wait or SWEEP_SECONDS, SWEEP_SECONDS))
            except TimeoutError:
                pass

    async def drain(self):
        """Work through the queue. Returns the seconds until its first row may be tried again."""
        # While sending is off, queued rows stay put; unconfirmed sends are still looked up.
        statuses = "'queued', 'uncertain'" if self.send_enabled else "'uncertain'"
        query = f"SELECT * FROM sidecar_outbox WHERE status IN ({statuses}) ORDER BY id LIMIT 1"
        # A waiting row holds back the rows behind it, so actions happen in the order queued.
        while not self.gate.paused and (row := self.store.db.execute(query).fetchone()):
            wait = self.not_before.get(row["id"], 0) - self.clock()
            if wait > 0:
                return wait
            if row["status"] == "queued":
                await self.attempt(row)
            else:
                await self.reconcile(row)
        if self.gate.paused:
            await self.report_pause()
        return None

    async def report_pause(self):
        """Fail the oldest waiting row if no row has told the app why sending stopped."""
        if self.gate.reported or not self.send_enabled:
            return
        row = self.store.db.execute(
            "SELECT * FROM sidecar_outbox WHERE status = 'queued' ORDER BY id LIMIT 1"
        ).fetchone()
        if row:
            self.gate.reported = True
            await self.finish(row, "failed", error="captcha_required")

    def captcha(self, error):
        if isinstance(error, discord.CaptchaRequired):
            self.gate.pause()
            # The row in hand carries the news.
            self.gate.reported = True

    async def attempt(self, row):
        kind, claimed = row["kind"], False
        try:
            action = await self.prepare(kind, self.payload(row))
            if not self.move(row, "sending", "queued"):
                return  # The app changed or removed the row meanwhile.
            claimed = True
            result = await action()
        except Exception as error:
            self.captcha(error)
            code = refusal(kind, error)
            if code == "done":
                await self.finish(row, "done", result={})
            elif code:
                await self.finish(row, "failed", error=code)
            elif claimed and kind in SENDS and not rate_limited(error):
                log.warning("A send was not confirmed (%s); checking history", type(error).__name__)
                self.move(row, "uncertain", "sending")
                self.attempts.pop(row["id"], None)
                self.not_before[row["id"]] = self.clock() + RECONCILE_DELAY
            else:
                log.warning("A queued action failed (%s)", type(error).__name__)
                self.move(row, "queued", "sending")
                if not self.wait(row):
                    await self.finish(row, "failed", error="unavailable")
        else:
            await self.finish(row, "done", result=result)

    async def reconcile(self, row):
        kind = row["kind"]
        if kind not in SENDS:
            self.move(row, "queued", "uncertain")
            return
        try:
            payload = self.payload(row)
            content, nonce = text(payload, "content"), text(payload, "nonce")
            urls = [url for url, _ in attachments_of(payload)]
            if kind == "dm_send":
                channel = await self.account.dm_channel(discord_id(payload, "user_id"))
            else:
                channel = discord_id(payload, "channel_id")
            claimed_at = row["updated_at"]
            history = await self.account.history(
                channel, claimed_at - HISTORY_BEFORE, claimed_at + HISTORY_AFTER
            )
        except Exception as error:
            # A captcha here fails the row as unconfirmed; the next waiting row reports it.
            if isinstance(error, discord.CaptchaRequired):
                self.gate.pause()
            log.warning("Could not check a send (%s)", type(error).__name__)
            if refusal(kind, error) or not self.wait(row):
                await self.finish(row, "failed", error="unconfirmed")
            return

        taken = self.recorded_messages(claimed_at)
        mine = sorted(
            (m for m in history if m.own and m.message_id not in taken),
            key=lambda m: int(m.message_id),
        )
        found = next((m for m in mine if m.nonce == nonce), None) or next(
            (m for m in mine if m.nonce is None and same_message(m, content, urls)), None
        )
        if found is None:
            await self.finish(row, "failed", error="not_delivered")
            return
        result = {"message_id": found.message_id}
        if kind == "dm_send":
            result = {"channel_id": str(channel), **result}
        await self.finish(row, "done", result=result)

    def recorded_messages(self, since):
        rows = self.store.db.execute(
            """SELECT json_extract(result, '$.message_id') FROM sidecar_outbox
               WHERE status = 'done' AND kind IN ('dm_send', 'advert_post') AND updated_at >= ?""",
            (since - HISTORY_AFTER,),
        )
        return {row[0] for row in rows}

    def payload(self, row):
        payload = json.loads(row["payload"])
        if not isinstance(payload, dict):
            raise Refused("invalid_payload")
        return payload

    async def prepare(self, kind, payload):
        """Everything that may safely be repeated. Returns the one action to take once claimed."""
        if kind == "dm_send":
            user = discord_id(payload, "user_id")
            content = text(payload, "content")
            nonce = text(payload, "nonce", minimum=1, maximum=NONCE_LENGTH)
            attachments = attachments_of(payload)
            channel = await self.account.dm_channel(user, accept=True)
            files, content = await self.attach(content, attachments)

            async def send():
                message = await self.account.send(channel, content, nonce=nonce, files=files)
                return {"channel_id": str(channel), "message_id": message}

            return send

        channel = discord_id(payload, "channel_id")
        if kind == "react":
            message, emoji = discord_id(payload, "message_id"), text(payload, "emoji", minimum=1)

            async def react():
                await self.account.react(channel, message, emoji)
                return {}

            return react

        # The account posts, edits and deletes adverts only in the one configured channel.
        if channel != self.advert_channel:
            raise Refused("channel_not_allowed")
        if self.advert_dry_run:
            return self.pretend(kind, payload)
        if kind == "advert_post":
            content = text(payload, "content", minimum=1)
            nonce = text(payload, "nonce", minimum=1, maximum=NONCE_LENGTH)

            async def post():
                return {"message_id": await self.account.send(channel, content, nonce=nonce)}

            return post

        message = discord_id(payload, "message_id")
        content = text(payload, "content", minimum=1) if kind == "advert_edit" else None

        async def change():
            if kind == "advert_edit":
                await self.account.edit(channel, message, content)
            else:
                await self.account.delete(channel, message)
            return {}

        return change

    def pretend(self, kind, payload):
        content = text(payload, "content", minimum=1) if kind != "advert_delete" else None
        if kind != "advert_post":
            discord_id(payload, "message_id")

        async def action():
            if kind != "advert_post":
                log.info("DRY RUN %s (not sent):\n%s", kind, content or "")
                return {}
            # A well-formed snowflake for the current time, unique within this run.
            self.fake_ids += 1
            fake = ((int(self.clock() * 1000) - 1_420_070_400_000) << 22) + self.fake_ids
            log.info("DRY RUN advert_post (not sent), id %s:\n%s", fake, content)
            return {"message_id": str(fake)}

        return action

    async def attach(self, content, attachments):
        files, links = [], []
        for url, filename in attachments:
            data = None
            if len(files) < MAX_FILES:
                data = await self.account.download(url, UPLOAD_LIMIT)
            if data is None:
                links.append(url)
            else:
                files.append((filename, data))
        return files, compose(content, links)

    def wait(self, row):
        """Schedule another attempt, or return False when there have been enough."""
        tried = self.attempts[row["id"]]
        if tried >= len(RETRY_DELAYS):
            return False
        self.attempts[row["id"]] = tried + 1
        self.not_before[row["id"]] = self.clock() + RETRY_DELAYS[tried]
        return True

    def move(self, row, status, current):
        return self.store.db.execute(
            """UPDATE sidecar_outbox SET status = ?,
                   updated_at = CASE WHEN ? = 'sending' THEN ? ELSE updated_at END
               WHERE id = ? AND status = ?""",
            (status, status, int(self.clock()), row["id"], current),
        ).rowcount

    async def finish(self, row, status, *, result=None, error=None):
        changed = self.store.db.execute(
            """UPDATE sidecar_outbox SET status = ?, result = ?, error = ?, updated_at = ?
               WHERE id = ? AND status IN ('queued', 'sending', 'uncertain')""",
            (status, None if result is None else json.dumps(result), error, int(self.clock()),
             row["id"]),
        ).rowcount
        self.attempts.pop(row["id"], None)
        self.not_before.pop(row["id"], None)
        if changed:
            await self.link.wake_node("outbox")
