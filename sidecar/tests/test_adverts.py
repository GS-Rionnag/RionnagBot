import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from sidecar.adverts import Adverts, post_once
from sidecar.store import open_store
from sidecar.tests.support import migrate

NOW = 1800000000
START = NOW + 7200
CONTENT = f"LFS Grandmaster - Celestial at <t:{START}:F>"
PLAYERS = {str(mid): role for mid, role in enumerate(
    ["vanguard", "vanguard", "duelist", "duelist", "strategist", "strategist"], 31)}


class AdvertsTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        self.store = open_store(path)
        self.db = self.store.db
        self.addCleanup(self.db.close)

        for mid, role in PLAYERS.items():
            self.db.execute("INSERT INTO members VALUES (?, 'name', 'display', NULL, 0, 0)", (mid,))
            self.db.execute(
                """INSERT INTO profiles (discord_id, game, account_uid, account_name, time_zone,
                       best_role, second_role, updated_at)
                   VALUES (?, 'marvel-rivals', ?, 'rival', 'America/New_York', ?, 'strategist', 0)""",
                (mid, mid, role),
            )
            self.db.execute(
                """INSERT INTO applications (discord_id, game, status, account_uid, submitted_at, updated_at)
                   VALUES (?, 'marvel-rivals', 'accepted', ?, 0, 0)""", (mid, mid)
            )
        self.db.execute(
            """INSERT INTO scrim_sessions
               (id, game, starts_at, ends_at, status, confirmed_by, confirmed_at)
               VALUES (1, 'marvel-rivals', ?, ?, 'confirmed', '50', ?)""",
            (START, START + 7200, NOW),
        )
        self.db.executemany(
            "INSERT INTO session_players VALUES (1, ?, ?, 'playing', 0)", PLAYERS.items()
        )
        self.db.execute(
            """INSERT INTO advert_queue (session_id, content, lineup, requested_by, requested_at, updated_at)
               VALUES (1, ?, ?, '50', ?, ?)""", (CONTENT, json.dumps(PLAYERS), NOW, NOW)
        )
        self.history = []
        self.channel = SimpleNamespace(id=60, guild=SimpleNamespace(id=20), history=self.read_history)
        self.guild = SimpleNamespace(
            owner_id=50, fetch_member=AsyncMock(side_effect=lambda mid: SimpleNamespace(id=mid, bot=False))
        )
        self.client = SimpleNamespace(
            user=SimpleNamespace(id=50), get_guild=lambda _: self.guild,
            get_channel=lambda _: self.channel,
        )
        self.send = AsyncMock(return_value="123456789012345678")

    async def read_history(self, *, after, before, limit):
        self.assertLess(after.timestamp(), NOW + 1)
        self.assertGreater(before.timestamp(), NOW)
        for event in self.history:
            yield event

    def adverts(self):
        return Adverts(self.store, self.client, self.send, guild_id=90, third_eye_id=91,
                       destination_id=60, clock=lambda: NOW)

    def job(self):
        return self.db.execute("SELECT * FROM advert_queue").fetchone()

    async def test_owner_sends_once_and_resolves_default_destination(self):
        adverts = self.adverts()
        await adverts.run_once()
        await adverts.run_once()
        self.send.assert_awaited_once_with(60, CONTENT, "1")
        self.assertEqual(self.job()["status"], "sent")
        self.assertEqual(self.job()["destination_channel_id"], "60")
        self.assertEqual(self.job()["destination_guild_id"], "20")
        self.assertEqual(self.guild.fetch_member.await_count, 6)

    async def test_withdrawal_during_membership_lookup_blocks_send(self):
        async def member(mid):
            self.db.execute("UPDATE session_players SET status = 'withdrawn' WHERE discord_id = '31'")
            return SimpleNamespace(id=mid, bot=False)

        self.guild.fetch_member.side_effect = member
        await self.adverts().run_once()
        self.send.assert_not_called()
        self.assertEqual(self.job()["status"], "failed")

    async def test_cancellation_before_claim_never_sends(self):
        async def member(mid):
            with self.store.write():
                self.db.execute("UPDATE scrim_sessions SET status = 'cancelled'")
                self.db.execute("UPDATE advert_queue SET status = 'cancelled' WHERE status = 'queued'")
            return SimpleNamespace(id=mid, bot=False)

        self.guild.fetch_member.side_effect = member
        await self.adverts().run_once()
        self.send.assert_not_called()
        self.assertEqual(self.job()["status"], "cancelled")

    async def test_crash_or_timeout_after_send_recovers_without_second_post(self):
        self.send.side_effect = TimeoutError
        await self.adverts().run_once()
        self.assertEqual(self.job()["status"], "uncertain")
        self.db.execute("UPDATE advert_queue SET status = 'sending'")
        self.history = [SimpleNamespace(author=SimpleNamespace(id=50), id=75, content=CONTENT)]
        await self.adverts().run_once()
        self.send.assert_awaited_once()
        self.assertEqual(self.job()["status"], "sent")
        self.assertEqual(self.job()["message_id"], "75")

    async def test_cancellation_after_claim_leaves_the_post_receipt_for_the_owner(self):
        async def send_after_cancel(*args):
            self.assertEqual(self.job()["status"], "sending")
            self.db.execute("UPDATE scrim_sessions SET status = 'cancelled'")
            return "123456789012345678"

        self.send.side_effect = send_after_cancel
        await self.adverts().run_once()
        self.send.assert_awaited_once()
        self.assertEqual(self.job()["status"], "sent")
        self.assertEqual(self.job()["destination_guild_id"], "20")
        self.assertEqual(self.job()["message_id"], "123456789012345678")

    async def test_member_without_a_second_role_plays_the_main_role(self):
        self.db.execute("UPDATE profiles SET second_role = NULL")
        await self.adverts().run_once()
        self.assertEqual(self.job()["status"], "sent")

    async def test_missing_second_role_cannot_fill_another_role(self):
        self.db.execute(
            "UPDATE profiles SET best_role = 'duelist', second_role = NULL WHERE discord_id = '31'"
        )
        await self.adverts().run_once()
        self.send.assert_not_called()
        self.assertEqual(self.job()["status"], "failed")

    async def test_rejects_wrong_account_or_queue_owner(self):
        self.client.user.id = 51
        await self.adverts().run_once()
        self.assertEqual(self.job()["status"], "queued")
        self.client.user.id = 50
        self.db.execute("UPDATE advert_queue SET requested_by = '90'")
        await self.adverts().run_once()
        self.assertEqual(self.job()["status"], "failed")
        self.send.assert_not_called()

    async def test_rejects_missing_live_member_profile_role_or_unsafe_content(self):
        async def bot(mid):
            return SimpleNamespace(id=mid, bot=(mid == 32))

        for change in (
            None,
            "UPDATE profiles SET best_role = 'duelist' WHERE discord_id = '31'",
            "UPDATE advert_queue SET content = content || ' @everyone'",
        ):
            with self.subTest(change=change):
                self.guild.fetch_member.side_effect = bot if change is None else (
                    lambda mid: SimpleNamespace(id=mid, bot=False)
                )
                if change:
                    self.db.execute(change)
                await self.adverts().run_once()
                self.send.assert_not_called()
                self.assertEqual(self.job()["status"], "failed")
                self.db.execute("UPDATE advert_queue SET status = 'queued'")
                self.db.execute("UPDATE profiles SET best_role = 'vanguard' WHERE discord_id = '31'")

    async def test_history_matches_only_logged_in_author_and_exact_content(self):
        self.db.execute("UPDATE advert_queue SET status = 'sending', destination_channel_id = '60'")
        self.history = [
            SimpleNamespace(author=SimpleNamespace(id=51), id=74, content=CONTENT),
            SimpleNamespace(author=SimpleNamespace(id=50), id=75, content=CONTENT + " extra"),
        ]
        await self.adverts().run_once()
        self.assertEqual(self.job()["status"], "uncertain")
        self.send.assert_not_called()

    async def test_single_http_post_disables_mentions_redirects_and_retries(self):
        response = AsyncMock()
        response.__aenter__.return_value = response
        response.raise_for_status = Mock(side_effect=OSError)
        http = SimpleNamespace(post=Mock(return_value=response))
        with self.assertRaises(OSError):
            await post_once(http, "test-only", 60, CONTENT, "1")
        http.post.assert_called_once()
        self.assertFalse(http.post.call_args.kwargs["allow_redirects"])
        self.assertEqual(http.post.call_args.kwargs["json"]["allowed_mentions"], {"parse": []})
