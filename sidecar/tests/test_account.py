"""The account adapter against the real Discord library, with a fake HTTP session. No network."""

import asyncio
import json
import unittest
from types import SimpleNamespace

import discord
from curl_cffi.requests import RequestsError

from sidecar.account import Account, AttachmentError, Unconfirmed

TICK = "\u2705"
AUTHOR = {"id": "1", "username": "assistant", "discriminator": "0", "avatar": None}


def message(mid="900", content="hi", author=AUTHOR, nonce=None, attachments=()):
    body = {
        "id": mid, "channel_id": "555", "type": 0, "content": content, "author": author,
        "timestamp": "2027-01-01T00:00:00+00:00", "edited_timestamp": None, "tts": False,
        "mention_everyone": False, "mentions": [], "mention_roles": [], "embeds": [],
        "pinned": False, "attachments": list(attachments),
    }
    return body | ({"nonce": nonce} if nonce else {})


class Response:
    def __init__(self, status, body=None):
        self.status_code = status
        self.headers = {"content-type": "application/json", "Via": "1.1 test"}
        self.body = body

    async def atext(self):
        return json.dumps(self.body if self.body is not None else {})


class Session:
    """Answers requests from a queue and records what the library asked for."""

    def __init__(self):
        self.calls = []
        self.replies = []

    async def request(self, method, url, **kwargs):
        data = kwargs.get("data")
        self.calls.append((method, url.split("/api/v9")[1], json.loads(data) if data else None))
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


class AccountTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = discord.Client()
        http = self.client.http
        http.loop = asyncio.get_running_loop()
        http.token = "fixture-token"
        http.headers = SimpleNamespace(
            client_hints={}, user_agent="test", encoded_super_properties="test"
        )
        http._global_over = asyncio.Event()
        http._global_over.set()
        http._started = True
        self.session = Session()
        http._HTTPClient__session = self.session
        self.client._connection.user = SimpleNamespace(id=1)
        self.account = Account(self.client, None)

    def reply(self, *replies):
        self.session.replies.extend(replies)

    async def test_send_posts_once_with_the_nonce_and_no_mentions(self):
        self.reply(Response(200, message()))
        self.assertEqual(await self.account.send(555, "hi @everyone", nonce="77"), "900")
        [(method, path, body)] = self.session.calls
        self.assertEqual((method, path), ("POST", "/channels/555/messages"))
        self.assertEqual(body["nonce"], "77")
        self.assertEqual(body["content"], "hi @everyone")
        self.assertEqual(body["allowed_mentions"], {"parse": []})

    async def test_an_ambiguous_message_create_is_never_retried(self):
        for failure in (
            Response(500), Response(502), Response(504), Response(522), Response(0), Response(202),
            RequestsError("timed out", 28), ConnectionResetError(10054, "reset"),
        ):
            with self.subTest(failure=getattr(failure, "status_code", failure)):
                self.session.calls.clear()
                self.session.replies = [failure, Response(200, message())]
                with self.assertRaises(Unconfirmed):
                    await self.account.send(555, "hi", nonce="77")
                self.assertEqual(len(self.session.calls), 1)

    async def test_a_file_send_is_not_retried_either(self):
        self.reply(Response(502), Response(200, message()))
        with self.assertRaises(Unconfirmed):
            await self.account.send(555, "", nonce="77", files=[("a.txt", b"abc")])
        self.assertEqual([call[:2] for call in self.session.calls],
                         [("POST", "/channels/555/messages")])

    async def test_a_file_send_succeeds(self):
        self.reply(Response(200, message()))
        self.assertEqual(
            await self.account.send(555, "", nonce="77", files=[("a.txt", b"abc")]), "900"
        )

    async def test_refusals_keep_the_library_errors(self):
        self.reply(Response(403, {"code": 50007, "message": "Cannot send messages to this user"}))
        with self.assertRaises(discord.Forbidden):
            await self.account.send(555, "hi", nonce="77")

    async def test_a_rate_limited_create_is_still_retried_by_the_library(self):
        self.reply(Response(429, {"retry_after": 0.01, "global": False}), Response(200, message()))
        self.assertEqual(await self.account.send(555, "hi", nonce="77"), "900")
        self.assertEqual(len(self.session.calls), 2)

    async def test_other_requests_keep_the_library_retries(self):
        self.reply(Response(502), Response(204))
        await self.account.react(555, 900, TICK)
        self.assertEqual(
            [call[:2] for call in self.session.calls],
            [("PUT", "/channels/555/messages/900/reactions/%E2%9C%85/@me")] * 2,
        )

    async def test_the_guard_survives_a_new_library_session(self):
        self.reply(Response(200, message()))
        await self.account.send(555, "hi", nonce="1")
        self.session = Session()
        self.client.http._HTTPClient__session = self.session
        self.reply(Response(502), Response(200, message()))
        with self.assertRaises(Unconfirmed):
            await self.account.send(555, "hi", nonce="2")
        self.assertEqual(len(self.session.calls), 1)

    async def test_nothing_is_sent_if_the_library_session_cannot_be_guarded(self):
        del self.client.http._HTTPClient__session
        with self.assertRaises(AttributeError):
            await self.account.send(555, "hi", nonce="1")
        self.assertEqual(self.session.calls, [])

    async def test_edit_and_delete(self):
        self.reply(Response(200, message()), Response(204))
        await self.account.edit(555, 900, "new <@5>")
        await self.account.delete(555, 900)
        edit, delete = self.session.calls
        self.assertEqual(edit[:2], ("PATCH", "/channels/555/messages/900"))
        self.assertEqual(edit[2]["content"], "new <@5>")
        self.assertEqual(edit[2]["allowed_mentions"], {"parse": []})
        self.assertEqual(delete[:2], ("DELETE", "/channels/555/messages/900"))

    def dm(self, **flags):
        return Response(200, {"id": "555", "type": 1, "recipients": [
            {"id": "42", "username": "person", "discriminator": "0", "avatar": None}], **flags})

    async def test_opening_a_dm_accepts_a_waiting_message_request_only_when_asked(self):
        self.reply(self.dm(is_message_request=True))
        self.assertEqual(await self.account.dm_channel(42), 555)
        self.assertEqual([call[:2] for call in self.session.calls],
                         [("POST", "/users/@me/channels")])
        self.reply(self.dm(is_message_request=False))
        self.assertEqual(await self.account.dm_channel(42, accept=True), 555)
        self.assertEqual(self.session.calls[-1][:2], ("PUT", "/channels/555/recipients/@me"))
        await self.account.dm_channel(42, accept=True)
        self.assertEqual(len(self.session.calls), 2)

    async def test_an_ordinary_dm_needs_no_accept(self):
        self.reply(self.dm())
        await self.account.dm_channel(42, accept=True)
        self.assertEqual(len(self.session.calls), 1)

    async def test_history_reports_who_wrote_what(self):
        other = {"id": "42", "username": "person", "discriminator": "0", "avatar": None}
        attachment = {"id": "3", "filename": "a", "size": 1, "url": "u", "proxy_url": "u"}
        self.reply(Response(200, [
            message("2000000000000000000", "theirs", other),
            message("1999999999999999999", "mine", nonce="7", attachments=[attachment]),
        ]))
        found = await self.account.history(555, 1_700_000_000, 1_900_000_000)
        self.assertEqual(
            sorted((m.message_id, m.own, m.content, m.nonce, m.attachments) for m in found),
            [("1999999999999999999", True, "mine", "7", 1),
             ("2000000000000000000", False, "theirs", None, 0)],
        )
        self.assertEqual(self.session.calls[0][:2], ("GET", "/channels/555/messages"))


class Download:
    def __init__(self, status=200, chunks=(b"abc",), length=None):
        self.status = status
        self.content_length = length
        self.chunks = chunks
        self.content = self
        self.requests = []

    def get(self, url, **kwargs):
        self.requests.append((url, kwargs))
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def iter_chunked(self, _size):
        for chunk in self.chunks:
            yield chunk


class DownloadTest(unittest.IsolatedAsyncioTestCase):
    URL = "https://cdn.discordapp.com/attachments/1/2/a.txt?ex=1"

    async def test_reads_a_discord_attachment_without_credentials(self):
        http = Download(chunks=(b"ab", b"c"))
        self.assertEqual(await Account(None, http).download(self.URL, 3), b"abc")
        [(url, kwargs)] = http.requests
        self.assertEqual((url, kwargs.get("headers"), kwargs["allow_redirects"]),
                         (self.URL, None, False))

    async def test_too_large_is_reported_not_truncated(self):
        for http in (Download(chunks=(b"ab", b"cd")), Download(length=4)):
            self.assertIsNone(await Account(None, http).download(self.URL, 3))

    async def test_fetches_only_from_discords_file_hosts(self):
        http = Download()
        for url in (
            "http://cdn.discordapp.com/a", "https://example.invalid/a",
            "https://cdn.discordapp.com.example.invalid/a", "https://127.0.0.1/a",
            "https://user@cdn.discordapp.com/a", "https://cdn.discordapp.com:8443/a",
            "https://example.invalid\\@cdn.discordapp.com/a", "file:///c:/secret", "not a url", 5,
        ):
            with self.subTest(url=url), self.assertRaises(AttachmentError):
                await Account(None, http).download(url, 10)
        self.assertEqual(http.requests, [])

    async def test_a_missing_file_is_refused(self):
        for status in (302, 403, 404):
            with self.subTest(status=status), self.assertRaises(AttachmentError):
                await Account(None, Download(status=status)).download(self.URL, 10)

    async def test_a_server_failure_can_be_retried(self):
        with self.assertRaises(OSError):
            await Account(None, Download(status=503)).download(self.URL, 10)


if __name__ == "__main__":
    unittest.main()
