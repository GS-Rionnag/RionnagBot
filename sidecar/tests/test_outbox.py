import asyncio
import json
import logging
import tempfile
import unittest
from contextlib import suppress
from pathlib import Path
from types import SimpleNamespace

import discord

from sidecar.account import AttachmentError, SentMessage, Unconfirmed
from sidecar.outbox import Outbox, SendGate
from sidecar.store import open_store
from sidecar.tests.support import migrate

NOW = 1_800_000_000
ADVERTS = "223456789012345678"
USER = "323456789012345678"
CDN = "https://cdn.discordapp.com/attachments/1/2/"


def refused(kind, status, message=""):
    return kind(SimpleNamespace(status=status, reason="refused"), message)


def captcha():
    return discord.CaptchaRequired(
        SimpleNamespace(status=400, reason="refused"), {"captcha_key": ["captcha-required"]}
    )


class FakeAccount:
    def __init__(self):
        self.calls = []
        self.errors = {}
        self.sent = []
        self.files = {}
        self.next_id = 900
        self.during_download = None

    async def act(self, name, *args):
        self.calls.append((name, *args))
        queued = self.errors.get(name)
        if queued:
            raise queued.pop(0)

    async def dm_channel(self, user_id, *, accept=False):
        await self.act("dm_channel", user_id, accept)
        return 555

    async def send(self, channel_id, content, *, nonce, files=()):
        await self.act("send", channel_id, content, nonce, list(files))
        self.next_id += 1
        return str(self.next_id)

    async def edit(self, channel_id, message_id, content):
        await self.act("edit", channel_id, message_id, content)

    async def delete(self, channel_id, message_id):
        await self.act("delete", channel_id, message_id)

    async def react(self, channel_id, message_id, emoji):
        await self.act("react", channel_id, message_id, emoji)

    async def history(self, channel_id, after, before):
        await self.act("history", channel_id, after, before)
        return list(self.sent)

    async def download(self, url, limit):
        await self.act("download", url, limit)
        if self.during_download:
            self.during_download()
        return self.files[url]


class FakeLink:
    def __init__(self):
        self.topics = []

    async def wake_node(self, topic):
        self.topics.append(topic)


class OutboxTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # Many cases fail on purpose; their summaries are not test output.
        logger, quiet = logging.getLogger("sidecar.outbox"), logging.NullHandler()
        logger.addHandler(quiet)
        self.addCleanup(logger.removeHandler, quiet)
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        self.store = open_store(path)
        self.db = self.store.db
        self.addCleanup(self.db.close)
        self.account = FakeAccount()
        self.link = FakeLink()
        self.now = NOW
        self.outbox = self.make()

    def make(self, *, send_enabled=True, advert_channel=int(ADVERTS), gate=None):
        return Outbox(
            self.store, self.account, self.link, send_enabled=send_enabled,
            advert_channel=advert_channel, gate=gate, clock=lambda: self.now,
        )

    def add(self, kind, payload, status="queued", updated_at=NOW):
        return self.db.execute(
            """INSERT INTO sidecar_outbox (kind, payload, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)""",
            (kind, json.dumps(payload), status, updated_at, updated_at),
        ).lastrowid

    def dm(self, content="Hello", nonce="n1", status="queued", **extra):
        return self.add(
            "dm_send", {"user_id": USER, "content": content, "nonce": nonce, **extra}, status
        )

    def advert(self, content="Looking for scrim(s):", nonce="a1", status="queued"):
        return self.add(
            "advert_post", {"channel_id": ADVERTS, "content": content, "nonce": nonce}, status
        )

    def row(self, identifier):
        row = self.db.execute("SELECT * FROM sidecar_outbox WHERE id = ?", (identifier,)).fetchone()
        return {**row, "result": json.loads(row["result"]) if row["result"] else None}

    def state(self, identifier):
        row = self.row(identifier)
        return row["status"], row["error"]

    def names(self):
        return [call[0] for call in self.account.calls]

    async def test_dm_send_accepts_the_request_and_records_both_ids(self):
        row = self.dm()
        self.assertIsNone(await self.outbox.drain())
        self.assertEqual(self.account.calls, [
            ("dm_channel", int(USER), True), ("send", 555, "Hello", "n1", []),
        ])
        self.assertEqual(self.state(row), ("done", None))
        self.assertEqual(self.row(row)["result"], {"channel_id": "555", "message_id": "901"})
        self.assertEqual(self.link.topics, ["outbox"])

    async def test_react_calls_the_account(self):
        row = self.add("react", {"channel_id": "555", "message_id": "77", "emoji": "✅"})
        await self.outbox.drain()
        self.assertEqual(self.account.calls, [("react", 555, 77, "✅")])
        self.assertEqual((self.state(row), self.row(row)["result"]), (("done", None), {}))

    async def test_dry_run_adverts_are_logged_not_sent_but_dms_still_go(self):
        self.outbox = Outbox(
            self.store, self.account, self.link, send_enabled=True,
            advert_channel=int(ADVERTS), advert_dry_run=True, clock=lambda: self.now,
        )
        post = self.advert()
        edit = self.add(
            "advert_edit", {"channel_id": ADVERTS, "message_id": "901", "content": "changed"}
        )
        delete = self.add("advert_delete", {"channel_id": ADVERTS, "message_id": "901"})
        with self.assertLogs("sidecar.outbox", "INFO") as logs:
            await self.outbox.drain()
        self.assertEqual(self.account.calls, [])
        fake = self.row(post)["result"]["message_id"]
        self.assertRegex(fake, r"^[0-9]{17,20}$")
        for row in (post, edit, delete):
            self.assertEqual(self.state(row), ("done", None))
        self.assertTrue(any("Looking for scrim(s):" in line for line in logs.output))
        other = self.advert()
        await self.outbox.drain()
        self.assertNotEqual(self.row(other)["result"]["message_id"], fake)

    async def test_advert_post_edit_and_delete_call_the_account(self):
        post = self.advert()
        edit = self.add(
            "advert_edit", {"channel_id": ADVERTS, "message_id": "901", "content": "changed"}
        )
        delete = self.add("advert_delete", {"channel_id": ADVERTS, "message_id": "901"})
        await self.outbox.drain()
        self.assertEqual(self.account.calls, [
            ("send", int(ADVERTS), "Looking for scrim(s):", "a1", []),
            ("edit", int(ADVERTS), 901, "changed"),
            ("delete", int(ADVERTS), 901),
        ])
        self.assertEqual(self.row(post)["result"], {"message_id": "901"})
        for row in (edit, delete):
            self.assertEqual((self.state(row), self.row(row)["result"]), (("done", None), {}))
        self.assertEqual(self.link.topics, ["outbox"] * 3)

    async def test_rows_are_processed_in_id_order(self):
        self.dm("first", "1")
        self.add("react", {"channel_id": "555", "message_id": "77", "emoji": "x"})
        self.dm("second", "2")
        await self.outbox.drain()
        self.assertEqual(
            [call[2] if call[0] == "send" else call[0] for call in self.account.calls
             if call[0] != "dm_channel"],
            ["first", "react", "second"],
        )

    async def test_disabled_sending_leaves_rows_queued(self):
        self.outbox = self.make(send_enabled=False)
        rows = [self.dm(), self.advert(),
                self.add("react", {"channel_id": "1", "message_id": "2", "emoji": "x"})]
        self.outbox.recover()
        self.assertIsNone(await self.outbox.drain())
        self.assertEqual(self.account.calls, [])
        self.assertEqual([self.state(row)[0] for row in rows], ["queued"] * 3)
        self.assertEqual(self.link.topics, [])

    async def test_a_row_stuck_in_sending_becomes_uncertain_and_keeps_its_claim_time(self):
        row = self.dm(status="sending")
        self.now = NOW + 500
        self.outbox.recover()
        self.assertEqual(self.state(row)[0], "uncertain")
        self.assertEqual(self.row(row)["updated_at"], NOW)
        self.assertEqual(self.account.calls, [])

    async def test_uncertain_send_is_done_when_history_holds_its_nonce(self):
        row = self.advert(status="sending")
        self.account.sent = [SentMessage("444", True, "something else", "a1", 0)]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.names(), ["history"])
        _, channel, after, before = self.account.calls[0]
        self.assertEqual(channel, int(ADVERTS))
        self.assertTrue(after < NOW < before)
        self.assertEqual((self.state(row), self.row(row)["result"]),
                         (("done", None), {"message_id": "444"}))
        self.assertEqual(self.link.topics, ["outbox"])

    async def test_uncertain_send_fails_and_is_never_resent_when_history_lacks_it(self):
        row = self.dm(status="sending")
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.account.calls[0], ("dm_channel", int(USER), False))
        self.assertEqual(self.names(), ["dm_channel", "history"])
        self.assertEqual(self.state(row), ("failed", "not_delivered"))

    async def test_history_without_nonces_matches_only_own_unclaimed_identical_text(self):
        earlier = self.dm("ok", "1", status="done")
        self.db.execute("UPDATE sidecar_outbox SET result = ? WHERE id = ?",
                        (json.dumps({"channel_id": "555", "message_id": "10"}), earlier))
        first = self.dm("ok", "2", status="sending")
        second = self.dm("ok", "3", status="sending")
        self.account.sent = [
            SentMessage("10", True, "ok", None, 0),   # already belongs to the earlier row
            SentMessage("11", False, "ok", None, 0),  # the other person's message
            SentMessage("12", True, "ok then", None, 0),
            SentMessage("13", True, "ok", None, 1),   # has an attachment the row does not
            SentMessage("14", True, "ok", None, 0),
        ]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.row(first)["result"], {"channel_id": "555", "message_id": "14"})
        self.assertEqual(self.state(second), ("failed", "not_delivered"))
        self.assertNotIn("send", self.names())

    async def test_a_message_carrying_another_nonce_is_not_matched_by_text(self):
        row = self.dm("ok", "2", status="sending")
        self.account.sent = [SentMessage("14", True, "ok", "other", 0)]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.state(row), ("failed", "not_delivered"))

    async def test_history_matches_uploaded_and_linked_attachments(self):
        attachments = [{"url": CDN + "a.png", "filename": "a.png"},
                       {"url": CDN + "big.mp4", "filename": "big.mp4"}]
        row = self.dm("", "5", status="sending", attachments=attachments)
        self.account.sent = [SentMessage("20", True, CDN + "big.mp4", None, 1)]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.row(row)["result"]["message_id"], "20")

    async def test_uncertain_rows_are_checked_even_while_sending_is_disabled(self):
        self.outbox = self.make(send_enabled=False)
        row = self.dm(status="sending")
        react = self.add(
            "react", {"channel_id": "1", "message_id": "2", "emoji": "x"}, "sending"
        )
        self.account.sent = [SentMessage("14", True, "Hello", "n1", 0)]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.state(row)[0], "done")
        self.assertEqual(self.state(react)[0], "queued")
        self.assertEqual(self.names(), ["dm_channel", "history"])

    async def test_interrupted_edits_deletes_and_reactions_are_applied_again(self):
        row = self.add(
            "advert_edit", {"channel_id": ADVERTS, "message_id": "9", "content": "c"}, "sending"
        )
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.names(), ["edit"])
        self.assertEqual(self.state(row), ("done", None))

    async def test_ambiguous_send_is_checked_later_and_holds_back_later_rows(self):
        first = self.dm("first", "1")
        second = self.dm("second", "2")
        self.account.errors["send"] = [Unconfirmed()]
        wait = await self.outbox.drain()
        self.assertEqual(self.state(first)[0], "uncertain")
        self.assertEqual(self.state(second)[0], "queued")
        self.assertGreater(wait, 0)
        self.assertEqual(self.names(), ["dm_channel", "send"])
        self.account.sent = [SentMessage("14", True, "first", "1", 0)]
        self.now += wait
        self.assertIsNone(await self.outbox.drain())
        self.assertEqual(self.state(first)[0], "done")
        self.assertEqual(self.state(second)[0], "done")
        self.assertEqual([call[2] for call in self.account.calls if call[0] == "send"],
                         ["first", "second"])

    async def test_any_unexpected_send_error_is_uncertain_and_logged_without_detail(self):
        row = self.dm()
        self.account.errors["send"] = [KeyError("private payload detail")]
        with self.assertLogs("sidecar.outbox", level="WARNING") as logged:
            await self.outbox.drain()
        self.assertNotIn("private", str(logged.output))
        self.assertEqual(self.state(row)[0], "uncertain")

    async def test_failure_before_the_send_leaves_the_row_queued_for_a_retry(self):
        row = self.dm()
        self.account.errors["dm_channel"] = [OSError()]
        wait = await self.outbox.drain()
        self.assertEqual(self.state(row)[0], "queued")
        self.assertGreater(wait, 0)
        self.now += wait
        await self.outbox.drain()
        self.assertEqual(self.state(row)[0], "done")
        self.assertEqual(self.names().count("send"), 1)

    async def test_repeatable_actions_retry_with_a_limit(self):
        row = self.add("advert_edit", {"channel_id": ADVERTS, "message_id": "9", "content": "c"})
        later = self.dm()
        self.account.errors["edit"] = [
            refused(discord.DiscordServerError, 503) for _ in range(20)
        ]
        for _ in range(20):
            wait = await self.outbox.drain()
            if wait is None:
                break
            self.assertEqual(self.state(later)[0], "queued")
            self.now += wait
        self.assertEqual(self.state(row), ("failed", "unavailable"))
        self.assertEqual(self.state(later)[0], "done")
        self.assertLess(self.names().count("edit"), 10)

    async def test_a_rate_limit_is_a_rejection_that_waits(self):
        row = self.dm()
        self.account.errors["send"] = [refused(discord.HTTPException, 429)]
        wait = await self.outbox.drain()
        self.assertEqual(self.state(row)[0], "queued")
        self.now += wait
        await self.outbox.drain()
        self.assertEqual(self.state(row)[0], "done")

    async def test_an_unreadable_history_gives_up_as_unconfirmed(self):
        gone = self.dm(status="sending")
        self.account.errors["history"] = [refused(discord.Forbidden, 403)]
        self.outbox.recover()
        await self.outbox.drain()
        self.assertEqual(self.state(gone), ("failed", "unconfirmed"))
        stuck = self.advert(status="sending")
        self.account.errors["history"] = [OSError() for _ in range(20)]
        self.outbox.recover()
        for _ in range(20):
            wait = await self.outbox.drain()
            if wait is None:
                break
            self.assertEqual(self.state(stuck)[0], "uncertain")
            self.now += wait
        self.assertEqual(self.state(stuck), ("failed", "unconfirmed"))
        self.assertNotIn("send", self.names())

    async def test_closed_dms_fail_the_send(self):
        for name in ("send", "dm_channel"):
            with self.subTest(refused_at=name):
                row = self.dm()
                self.account.errors[name] = [refused(discord.Forbidden, 403, "Cannot send")]
                self.assertIsNone(await self.outbox.drain())
                self.assertEqual(self.state(row), ("failed", "dm_closed"))
        self.assertEqual(self.link.topics, ["outbox", "outbox"])

    async def test_other_refusals_are_final(self):
        cases = (
            ("advert_post", "send", refused(discord.Forbidden, 403), ("failed", "forbidden")),
            ("advert_edit", "edit", refused(discord.NotFound, 404), ("failed", "not_found")),
            ("advert_delete", "delete", refused(discord.NotFound, 404), ("done", None)),
            ("dm_send", "send", refused(discord.HTTPException, 400), ("failed", "http_400")),
        )
        for kind, name, error, expected in cases:
            with self.subTest(kind=kind, expected=expected):
                row = self.add(kind, {"channel_id": ADVERTS, "message_id": "9", "content": "c",
                                      "nonce": "n", "user_id": USER})
                self.account.errors[name] = [error]
                self.assertIsNone(await self.outbox.drain())
                self.assertEqual(self.state(row), expected)

    async def test_a_captcha_stops_all_sending(self):
        first, second, advert = self.dm(), self.dm("later", "n2"), self.advert()
        self.account.errors["send"] = [captcha()]
        self.assertIsNone(await self.outbox.drain())
        self.assertEqual(self.state(first), ("failed", "captcha_required"))
        calls = len(self.account.calls)
        self.assertIsNone(await self.outbox.drain())
        self.assertEqual(len(self.account.calls), calls)
        self.assertEqual([self.state(row) for row in (second, advert)], [("queued", None)] * 2)
        self.assertEqual(self.link.topics, ["outbox"])

    async def test_a_captcha_on_a_message_request_stops_all_sending(self):
        first, second = self.dm(), self.dm("later", "n2")
        self.account.errors["dm_channel"] = [captcha()]
        await self.outbox.drain()
        self.assertEqual(self.state(first), ("failed", "captcha_required"))
        self.assertEqual(self.state(second), ("queued", None))
        self.assertEqual(self.names(), ["dm_channel"])

    async def test_a_captcha_while_checking_a_send_stops_all_sending(self):
        first, second = self.dm(status="uncertain"), self.dm("later", "n2")
        self.account.errors["history"] = [captcha()]
        await self.outbox.drain()
        # The checked send may have arrived, so the next waiting row tells the app instead.
        self.assertEqual(self.state(first), ("failed", "unconfirmed"))
        self.assertEqual(self.state(second), ("failed", "captcha_required"))
        self.assertEqual(self.names(), ["dm_channel", "history"])

    async def test_a_captcha_seen_elsewhere_is_told_to_the_app_on_one_row(self):
        gate = SendGate()
        self.outbox = self.make(gate=gate)
        first, second = self.dm(), self.dm("later", "n2")
        gate.pause()
        await self.outbox.drain()
        await self.outbox.drain()
        self.assertEqual(self.state(first), ("failed", "captcha_required"))
        self.assertEqual(self.state(second), ("queued", None))
        self.assertEqual((self.account.calls, self.link.topics), ([], ["outbox"]))

    async def test_adverts_go_only_to_the_configured_channel(self):
        rows = [
            self.add("advert_post", {"channel_id": "423456789012345678", "content": "c", "nonce": "1"}),
            self.add("advert_delete", {"channel_id": "423456789012345678", "message_id": "9"}),
        ]
        await self.outbox.drain()
        self.outbox = self.make(advert_channel=None)
        rows.append(self.advert())
        await self.outbox.drain()
        self.assertEqual(self.account.calls, [])
        self.assertEqual([self.state(row) for row in rows],
                         [("failed", "channel_not_allowed")] * 3)

    async def test_a_malformed_row_fails_without_blocking_the_queue(self):
        bad = [
            self.add("dm_send", {"content": "no user", "nonce": "1"}),
            self.add("dm_send", {"user_id": "../users", "content": "c", "nonce": "1"}),
            self.add("dm_send", {"user_id": USER, "content": 5, "nonce": "1"}),
            self.add("dm_send", ["not", "an", "object"]),
            self.add("react", {"channel_id": "1", "message_id": "2"}),
        ]
        good = self.dm()
        await self.outbox.drain()
        self.assertEqual([self.state(row) for row in bad], [("failed", "invalid_payload")] * 5)
        self.assertEqual(self.state(good)[0], "done")

    async def test_attachments_are_uploaded_and_oversized_ones_linked(self):
        small, big = CDN + "a.png", CDN + "big.mp4"
        self.account.files = {small: b"png", big: None}
        row = self.dm("see this", attachments=[
            {"url": small, "filename": "a.png"}, {"url": big, "filename": "big.mp4"},
        ])
        await self.outbox.drain()
        self.assertEqual(self.account.calls[-1],
                         ("send", 555, f"see this\n{big}", "n1", [("a.png", b"png")]))
        self.assertEqual(self.state(row)[0], "done")

    async def test_attachments_beyond_ten_are_linked(self):
        files = [{"url": f"{CDN}{n}", "filename": f"{n}.txt"} for n in range(11)]
        self.account.files = {item["url"]: b"x" for item in files}
        self.dm("", attachments=files)
        await self.outbox.drain()
        _, _, content, _, uploaded = self.account.calls[-1]
        self.assertEqual((content, len(uploaded)), (CDN + "10", 10))

    async def test_a_refused_attachment_fails_the_row_without_sending(self):
        row = self.dm(attachments=[{"url": "https://example.invalid/x", "filename": "x"}])
        self.account.errors["download"] = [AttachmentError()]
        await self.outbox.drain()
        self.assertEqual(self.state(row), ("failed", "attachment_failed"))
        self.assertNotIn("send", self.names())

    async def test_a_row_the_app_withdraws_before_the_claim_is_not_sent(self):
        url = CDN + "a"
        self.account.files = {url: b"x"}
        row = self.dm(attachments=[{"url": url, "filename": "a"}])
        self.account.during_download = lambda: self.db.execute(
            "DELETE FROM sidecar_outbox WHERE id = ?", (row,)
        )
        self.assertIsNone(await self.outbox.drain())
        self.assertNotIn("send", self.names())

    async def test_the_row_is_claimed_before_the_send(self):
        row = self.dm()
        seen = []
        original = self.account.send

        async def send(*args, **kwargs):
            seen.append(self.state(row)[0])
            return await original(*args, **kwargs)

        self.account.send = send
        await self.outbox.drain()
        self.assertEqual(seen, ["sending"])

    async def test_run_recovers_then_sends_whenever_woken(self):
        stuck = self.dm("old", "0", status="sending")
        ready, wake = asyncio.Event(), asyncio.Event()
        task = asyncio.create_task(self.outbox.run(ready.wait, wake))
        try:
            await asyncio.sleep(0.01)
            self.assertEqual(self.state(stuck)[0], "uncertain")
            self.assertEqual(self.account.calls, [])
            ready.set()
            await self.until(lambda: self.state(stuck)[0] == "failed")
            row = self.dm()
            wake.set()
            await self.until(lambda: self.state(row)[0] == "done")
            # A row whose result could not be recorded is checked without waiting for a restart.
            lost = self.dm("lost", "9", status="sending")
            wake.set()
            await self.until(lambda: self.state(lost)[0] == "failed")
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    async def until(self, condition):
        async with asyncio.timeout(2):
            while not condition():
                await asyncio.sleep(0.01)


if __name__ == "__main__":
    unittest.main()
