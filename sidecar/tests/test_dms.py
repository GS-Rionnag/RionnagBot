import asyncio
import json
import logging
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import discord

from sidecar.__main__ import Gateway
from sidecar.collector import AdvertActivity
from sidecar.dms import DirectMessages
from sidecar.store import open_store
from sidecar.tests.support import migrate
from sidecar.tests.test_account import Response, Session

NOW = 1_800_000_000
POST_GUILD = 1238065957885448303
ME = 99
PERSON = 323456789012345678
ADVERTS = 223456789012345678


def refused(kind, status):
    return kind(SimpleNamespace(status=status, reason="refused"), "")


def person(user_id=PERSON, mutual=(POST_GUILD,), **flags):
    author = SimpleNamespace(
        id=user_id, bot=False, system=False, display_name="Rival One",
        display_avatar=SimpleNamespace(url="https://cdn.discordapp.com/avatars/1/a.png"),
        **flags,
    )
    author.profile = AsyncMock(return_value=SimpleNamespace(
        mutual_guilds=[SimpleNamespace(id=guild) for guild in mutual]
    ))
    return author


def message(mid=100, author=None, content="2", *, kind=discord.ChannelType.private,
            type=discord.MessageType.default, guild=None, guild_id=None, attachments=(), channel=555):
    return SimpleNamespace(
        id=mid, author=author or person(), content=content, type=type, guild=guild,
        channel=SimpleNamespace(id=channel, type=kind, guild_id=guild_id),
        attachments=list(attachments), created_at=datetime.fromtimestamp(NOW - 5, UTC),
    )


class Link:
    def __init__(self):
        self.topics = []

    async def wake_node(self, topic):
        self.topics.append(topic)


class StoreTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        logger, quiet = logging.getLogger("sidecar.dms"), logging.NullHandler()
        logger.addHandler(quiet)
        self.addCleanup(logger.removeHandler, quiet)
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        self.store = open_store(path)
        self.db = self.store.db
        self.addCleanup(self.db.close)
        self.link = Link()
        self.client = SimpleNamespace(user=SimpleNamespace(id=ME))
        self.now = NOW


class DirectMessageTest(StoreTest):
    def setUp(self):
        super().setUp()
        self.slept = []
        self.captchas = []

        async def sleep(seconds):
            self.slept.append(seconds)

        self.dms = DirectMessages(
            self.store, self.link, source_guild=POST_GUILD, cache_seconds=600,
            clock=lambda: self.now, sleep=sleep,
            on_captcha=lambda: self.captchas.append(True),
        )

    def inbox(self):
        return [dict(row) for row in self.db.execute("SELECT * FROM dm_inbox ORDER BY message_id")]

    async def receive(self, *args, **kwargs):
        item = message(*args, **kwargs)
        await self.dms.on_message(self.client, item)
        return item

    async def test_a_member_of_the_post_server_is_stored_and_the_app_woken(self):
        attachment = SimpleNamespace(
            url="https://cdn.discordapp.com/attachments/1/2/a.png", filename="a.png", size=3,
            content_type="image/png",
        )
        sender = person(mutual=(5, POST_GUILD))
        await self.receive(author=sender, content="number 2", attachments=[attachment])
        [row] = self.inbox()
        self.assertEqual(
            {**row, "attachments": json.loads(row["attachments"])},
            {
                "message_id": "100", "channel_id": "555", "author_id": str(PERSON),
                "author_name": "Rival One",
                "author_avatar_url": "https://cdn.discordapp.com/avatars/1/a.png",
                "content": "number 2", "created_at": NOW - 5, "processed_at": None,
                "attachments": [{"url": attachment.url, "filename": "a.png", "size": 3,
                                 "content_type": "image/png"}],
            },
        )
        self.assertEqual(self.link.topics, ["dm"])
        sender.profile.assert_awaited_once_with(with_mutual_guilds=True, with_mutual_friends=False)

    async def test_a_stranger_is_ignored(self):
        await self.receive(author=person(mutual=(5,)))
        no_mutuals = person(user_id=PERSON + 1, mutual=())
        no_mutuals.profile.side_effect = refused(discord.NotFound, 404)
        await self.receive(101, author=no_mutuals)
        self.assertEqual((self.inbox(), self.link.topics, self.slept), ([], [], []))

    async def test_an_allowed_person_is_accepted_until_the_allowance_ends(self):
        self.db.execute("INSERT INTO dm_allow VALUES (?, ?)", (str(PERSON), NOW + 1))
        sender = person(mutual=())
        await self.receive(author=sender)
        sender.profile.assert_not_awaited()
        self.assertEqual(len(self.inbox()), 1)
        self.now = NOW + 1
        await self.receive(101, author=sender)
        sender.profile.assert_awaited_once()
        self.assertEqual(len(self.inbox()), 1)

    async def test_the_member_check_is_remembered_for_ten_minutes(self):
        sender, other = person(), person(user_id=PERSON + 1, mutual=())
        await self.receive(100, author=sender)
        await self.receive(101, author=other)
        self.now = NOW + 599
        await self.receive(102, author=sender)
        await self.receive(103, author=other)
        self.assertEqual((sender.profile.await_count, other.profile.await_count), (1, 1))
        sender.profile.return_value = SimpleNamespace(mutual_guilds=None)
        self.now = NOW + 600
        await self.receive(104, author=sender)
        self.assertEqual(sender.profile.await_count, 2)
        self.assertEqual([row["message_id"] for row in self.inbox()], ["100", "102"])

    async def test_a_new_allowance_beats_a_remembered_refusal(self):
        sender = person(mutual=())
        await self.receive(100, author=sender)
        self.db.execute("INSERT INTO dm_allow VALUES (?, ?)", (str(PERSON), NOW + 60))
        await self.receive(101, author=sender)
        self.assertEqual([row["message_id"] for row in self.inbox()], ["101"])

    async def test_two_messages_at_once_check_once_and_keep_their_order(self):
        sender = person()
        release = asyncio.Event()

        async def slow(**_):
            await release.wait()
            return SimpleNamespace(mutual_guilds=[SimpleNamespace(id=POST_GUILD)])

        sender.profile.side_effect = slow
        first = asyncio.create_task(self.receive(100, author=sender))
        second = asyncio.create_task(self.receive(101, author=sender))
        await asyncio.sleep(0)
        release.set()
        await asyncio.gather(first, second)
        self.assertEqual(sender.profile.await_count, 1)
        self.assertEqual(len(self.inbox()), 2)

    async def test_a_failed_check_is_tried_again(self):
        sender = person()
        sender.profile.side_effect = [
            refused(discord.DiscordServerError, 503), OSError(),
            SimpleNamespace(mutual_guilds=[SimpleNamespace(id=POST_GUILD)]),
        ]
        await self.receive(author=sender)
        self.assertEqual(self.slept, [5, 30])
        self.assertEqual(len(self.inbox()), 1)

    async def test_a_check_that_keeps_failing_drops_the_message_but_is_not_remembered(self):
        sender = person()
        sender.profile.side_effect = OSError("private detail")
        with self.assertLogs("sidecar.dms", level="WARNING") as logged:
            await self.receive(author=sender)
        self.assertNotIn("private", str(logged.output))
        self.assertEqual((self.inbox(), sender.profile.await_count), ([], 3))
        sender.profile.side_effect = None
        await self.receive(101, author=sender)
        self.assertEqual(len(self.inbox()), 1)

    async def test_a_captcha_is_not_retried(self):
        sender = person()
        sender.profile.side_effect = discord.CaptchaRequired(
            SimpleNamespace(status=400, reason="refused"), {"captcha_key": ["captcha-required"]}
        )
        await self.receive(author=sender)
        self.assertEqual((self.inbox(), sender.profile.await_count, self.slept), ([], 1, []))
        self.assertEqual(self.captchas, [True])

    async def test_a_repeated_event_is_stored_and_announced_once(self):
        sender = person()
        await self.receive(100, author=sender)
        await self.receive(100, author=sender)
        self.assertEqual((len(self.inbox()), self.link.topics), (1, ["dm"]))

    async def test_only_other_peoples_direct_messages_are_read(self):
        mine, bot = person(user_id=ME), person(user_id=PERSON + 1)
        bot.bot = True
        for item in (
            message(101, author=mine),
            message(102, author=bot),
            message(103, kind=discord.ChannelType.group),
            message(104, guild=SimpleNamespace(id=POST_GUILD), kind=discord.ChannelType.text),
            message(105, guild_id=POST_GUILD, kind=None),
            message(106, type=discord.MessageType.pins_add),
        ):
            await self.dms.on_message(self.client, item)
            item.author.profile.assert_not_awaited()
        await self.dms.on_message(SimpleNamespace(user=None), message(107))
        self.assertEqual((self.inbox(), self.link.topics), ([], []))

    async def test_replies_and_channels_the_library_has_not_cached_are_read(self):
        await self.receive(101, type=discord.MessageType.reply)
        await self.receive(102, kind=None)
        self.assertEqual(len(self.inbox()), 2)


class RealLibraryTest(StoreTest):
    """A stranger's first DM as the gateway delivers it, with a fake HTTP session. No network."""

    async def asyncSetUp(self):
        client = discord.Client()
        http = client.http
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
        client._connection.user = SimpleNamespace(id=ME)
        self.client = client
        self.received = []
        client._connection.dispatch = lambda event, *args: self.received.append((event, args))

    async def test_a_strangers_first_message_is_checked_through_their_profile(self):
        user = {"id": str(PERSON), "username": "rival", "global_name": "Rival",
                "discriminator": "0", "avatar": None}
        self.client._connection.parse_message_create({
            "id": "500", "channel_id": "555", "type": 0, "content": "2", "author": user,
            "timestamp": "2027-01-01T00:00:00+00:00", "edited_timestamp": None, "tts": False,
            "mention_everyone": False, "mentions": [], "mention_roles": [], "attachments": [],
            "embeds": [], "pinned": False,
        })
        [(event, (incoming,))] = self.received
        self.assertEqual(event, "message")
        self.session.replies.append(Response(200, {
            "user": {**user, "bio": ""}, "user_profile": {}, "connected_accounts": [],
            "mutual_guilds": [{"id": str(POST_GUILD), "nick": None}],
        }))
        dms = DirectMessages(self.store, self.link, source_guild=POST_GUILD, cache_seconds=600)
        await dms.on_message(self.client, incoming)
        row = self.db.execute("SELECT * FROM dm_inbox").fetchone()
        self.assertEqual((row["author_id"], row["author_name"], row["channel_id"]),
                         (str(PERSON), "Rival", "555"))
        self.assertTrue(row["author_avatar_url"].startswith("https://cdn.discordapp.com/"))
        self.assertEqual(self.session.calls[0][:2], ("GET", f"/users/{PERSON}/profile"))


class AdvertActivityTest(StoreTest):
    def post(self, channel=ADVERTS):
        self.db.execute("INSERT INTO advert_post (id, channel_id) VALUES (1, ?)", (str(channel),))

    def count(self):
        row = self.db.execute("SELECT others_since_post FROM advert_post").fetchone()
        return row and row[0]

    def seen(self, author=PERSON, channel=ADVERTS, watched=ADVERTS):
        activity = AdvertActivity(self.store, self.link, watched)
        item = message(author=person(user_id=author), channel=channel, guild=SimpleNamespace(id=1))
        return activity.on_message(self.client, item)

    async def test_another_persons_message_is_counted_and_announced(self):
        self.post()
        await self.seen()
        await self.seen(author=PERSON + 1)
        self.assertEqual((self.count(), self.link.topics), (2, ["advert", "advert"]))

    async def test_own_messages_and_other_channels_do_not_count(self):
        self.post()
        await self.seen(author=ME)
        await self.seen(channel=ADVERTS + 1)
        await self.seen(watched=None)
        self.assertEqual((self.count(), self.link.topics), (0, []))

    async def test_only_an_existing_row_for_this_channel_is_touched(self):
        await self.seen()
        self.assertEqual((self.count(), self.link.topics), (None, []))
        self.post(ADVERTS + 1)
        await self.seen()
        self.assertEqual((self.count(), self.link.topics), (0, []))


class GatewayTest(unittest.IsolatedAsyncioTestCase):
    async def test_every_listener_hears_a_message_even_if_one_fails(self):
        first = SimpleNamespace(on_message=AsyncMock(side_effect=RuntimeError))
        second = SimpleNamespace(on_message=AsyncMock())
        gateway = Gateway(first, second)
        item = message()
        with self.assertRaises(RuntimeError):
            await gateway.on_message(item)
        second.on_message.assert_awaited_once_with(gateway, item)
        self.assertIs(gateway.collector, first)


if __name__ == "__main__":
    unittest.main()
