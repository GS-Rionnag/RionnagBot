"""Deliver approved adverts once and reconcile interrupted deliveries from history."""

import asyncio
import json
import logging
import re
from collections import Counter
from datetime import UTC, datetime
from time import time

import aiohttp
import discord
from curl_cffi.requests import RequestsError

from .offers import CANONICAL_RANKS, rank_key

log = logging.getLogger(__name__)
GAME = "marvel-rivals"
ADVERT_SCHEMA_VERSION = 5
COMPOSITION = {"vanguard": 2, "duelist": 2, "strategist": 2}
RECOVERY_SECONDS = 120
DISCORD_READ_ERRORS = (discord.HTTPException, RequestsError, OSError, TimeoutError)
JOB = """SELECT q.*, s.game, s.status AS session_status, s.starts_at, s.confirmed_by
         FROM advert_queue q JOIN scrim_sessions s ON s.id = q.session_id"""


def anonymous(content, starts_at):
    timestamp = f"<t:{starts_at}:F>"
    if content == f"LFS at {timestamp}":
        return True
    match = re.fullmatch(r"LFS ([A-Za-z ]+) - ([A-Za-z ]+) at " + re.escape(timestamp), content)
    return bool(
        match and all(rank in CANONICAL_RANKS for rank in match.groups())
        and rank_key(match[1]) <= rank_key(match[2])
    )


async def post_once(http, token, channel_id, content, nonce):
    # discord.py-self retries ambiguous timeouts and gateway errors on send. This POST is single-shot.
    async with http.post(
        f"https://discord.com/api/v10/channels/{channel_id}/messages",
        headers={"Authorization": token},
        json={"content": content, "nonce": nonce, "allowed_mentions": {"parse": []}},
        allow_redirects=False,
    ) as response:
        response.raise_for_status()
        if not 200 <= response.status < 300:
            raise RuntimeError("Advert delivery unconfirmed")
        body = await response.json()
        identifier = body.get("id") if isinstance(body, dict) else None
        if not isinstance(identifier, str) or not re.fullmatch(r"\d{17,20}", identifier):
            raise ValueError("Advert response omitted its message ID")
        return identifier


class Adverts:
    def __init__(self, store, client, send, *, guild_id, third_eye_id, destination_id, clock=time):
        self.store = store
        self.client = client
        self.send = send
        self.guild_id = guild_id
        self.internal_guilds = {guild_id, third_eye_id}
        self.destination_id = destination_id
        self.clock = clock
        self.next_check = {}

    def check(self, job, owner_id):
        if job["game"] != GAME or job["session_status"] != "confirmed" or job["starts_at"] <= self.clock():
            return "Session is no longer eligible", set()
        if job["requested_by"] != str(owner_id) or job["confirmed_by"] != str(owner_id):
            return "Only the RIONNAG owner may approve an advert", set()
        if job["destination_channel_id"] not in {None, str(self.destination_id)}:
            return "Advert destination is not allowed", set()
        if not anonymous(job["content"], job["starts_at"]):
            return "Advert does not use the anonymous format", set()

        raw = json.loads(job["lineup"])
        if not isinstance(raw, dict) or any(not mid.isascii() or not mid.isdecimal()
                                            or not isinstance(role, str) for mid, role in raw.items()):
            return "Invalid queued lineup", set()
        lineup = {mid: role.casefold() for mid, role in raw.items()}
        if Counter(lineup.values()) != COMPOSITION:
            return "Invalid queued lineup", set()
        players = self.store.db.execute(
            """SELECT sp.discord_id, sp.role, p.best_role, p.second_role, p.account_name,
                      p.account_uid AS profile_uid, a.account_uid AS application_uid
               FROM session_players sp
               LEFT JOIN profiles p ON p.discord_id = sp.discord_id AND p.game = ?
               LEFT JOIN applications a ON a.discord_id = sp.discord_id AND a.game = ?
                   AND a.status = 'accepted'
               WHERE sp.session_id = ? AND sp.status = 'playing'""",
            (GAME, GAME, job["session_id"]),
        ).fetchall()
        roster = {row["discord_id"]: row["role"].casefold() for row in players}
        if roster != lineup or any(
            not row["profile_uid"] or row["profile_uid"] != row["application_uid"]
            or not row["account_name"] or row["role"].casefold() not in {
                (row["best_role"] or "").casefold(), (row["second_role"] or "").casefold()
            }
            for row in players
        ):
            return "The approved roster or a starting player's profile changed", set()
        return None, set(lineup)

    async def channel(self, channel_id):
        channel = self.client.get_channel(channel_id) or await self.client.fetch_channel(channel_id)
        guild = getattr(channel, "guild", None)
        if (
            channel.id == channel_id and guild and guild.id not in self.internal_guilds
            and hasattr(channel, "history")
        ):
            return channel
        return None

    async def run_once(self):
        user = self.client.user
        guild = self.client.get_guild(self.guild_id)
        if user is None or guild is None or user.id != guild.owner_id:
            return

        jobs = self.store.db.execute(
            JOB + " WHERE q.status IN ('queued', 'sending', 'uncertain') ORDER BY q.id"
        ).fetchall()
        active = {job["id"] for job in jobs}
        self.next_check = {key: deadline for key, deadline in self.next_check.items() if key in active}
        for job in jobs:
            try:
                if job["status"] == "queued":
                    await self.deliver(job, guild, user.id)
                elif self.clock() >= self.next_check.get(job["id"], 0):
                    self.next_check[job["id"]] = self.clock() + 300
                    await self.reconcile(job, user.id)
            except DISCORD_READ_ERRORS:
                log.warning("Could not verify an advert against Discord")

    async def deliver(self, job, guild, owner_id):
        reason, players = self.check(job, owner_id)
        if reason:
            self.state(job["id"], "failed", reason, from_status=("queued",))
            return
        channel = await self.channel(self.destination_id)
        if channel is None:
            self.state(job["id"], "failed", "Advert destination is not an external server channel",
                       from_status=("queued",))
            return

        async def live(mid):
            try:
                member = await guild.fetch_member(int(mid))
            except discord.NotFound:
                return False
            return str(member.id) == mid and not member.bot

        player_ids = sorted(players)
        memberships = await asyncio.gather(*(live(mid) for mid in player_ids))
        live_players = {mid for mid, present in zip(player_ids, memberships, strict=True) if present}

        with self.store.write():
            # The app may cancel or change the roster while we await Discord.
            current = self.store.db.execute(JOB + " WHERE q.id = ?", (job["id"],)).fetchone()
            if not current or current["status"] != "queued":
                return
            reason, current_players = self.check(current, guild.owner_id)
            if reason or guild.owner_id != owner_id or current_players != live_players:
                self.state(current["id"], "failed", reason or "A starting player is no longer in the guild",
                           from_status=("queued",))
                return
            self.store.db.execute(
                """UPDATE advert_queue SET status = 'sending', destination_channel_id = ?,
                   destination_guild_id = ?, updated_at = ?, error = NULL WHERE id = ?""",
                (str(channel.id), str(channel.guild.id), int(self.clock()), current["id"]),
            )
        # The committed claim is the point after which the sidecar may deliver even if
        # the owner cancels. Keep the result for the owner to handle in Discord.
        try:
            message_id = await self.send(channel.id, current["content"], str(current["id"]))
        except (aiohttp.ClientError, OSError, ValueError, RuntimeError):
            self.state(current["id"], "uncertain", "Delivery unconfirmed; checking account history")
        else:
            self.state(current["id"], "sent", message_id=message_id)

    async def reconcile(self, job, owner_id):
        reason = "Delivery unconfirmed; check the destination manually"
        if job["destination_channel_id"] == str(self.destination_id):
            channel = await self.channel(self.destination_id)
            if channel is not None and job["destination_guild_id"] in {None, str(channel.guild.id)}:
                attempted_at = job["updated_at"]
                after = datetime.fromtimestamp(attempted_at - 1, UTC)
                before = datetime.fromtimestamp(attempted_at + RECOVERY_SECONDS, UTC)
                history = channel.history(after=after, before=before, limit=None)
                matches = [
                    str(message.id) async for message in history
                    if message.author.id == owner_id and message.content == job["content"]
                ]
                if len(matches) == 1:
                    self.state(job["id"], "sent", message_id=matches[0], guild_id=str(channel.guild.id))
                    return
        self.state(job["id"], "uncertain", reason)

    def state(self, job_id, status, reason=None, message_id=None, *, guild_id=None,
              from_status=("sending", "uncertain")):
        # Keep the claim time intact until delivery is confirmed for bounded history reconciliation.
        self.store.db.execute(
            f"""UPDATE advert_queue SET status = ?, error = ?, message_id = ?,
                destination_guild_id = coalesce(?, destination_guild_id),
                updated_at = CASE WHEN ? = 'uncertain' THEN updated_at ELSE ? END
                WHERE id = ? AND status IN ({','.join('?' for _ in from_status)})""",
            (status, reason, message_id, guild_id, status, int(self.clock()), job_id, *from_status),
        )
