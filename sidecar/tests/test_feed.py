import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

from sidecar.collector import Collector
from sidecar.offers import Offer
from sidecar.store import Source, open_store
from sidecar.tests.support import migrate


def message(mid, channel=12, guild=20, author=30, content="LFS GM"):
    return SimpleNamespace(
        id=mid, channel=SimpleNamespace(id=channel), guild=SimpleNamespace(id=guild) if guild else None,
        author=SimpleNamespace(id=author), created_at=datetime.now(UTC), content=content,
        embeds=[], jump_url=f"https://discord.com/channels/{guild}/{channel}/{mid}",
    )


class Channel:
    fail = False

    def __init__(self):
        self.messages = []
        self.guild = SimpleNamespace(id=20)

    async def history(self, *, after, oldest_first, limit):
        assert oldest_first and limit is None
        for item in self.messages:
            if isinstance(after, datetime) or item.id > after.id:
                yield item
                if self.fail:
                    raise OSError


class FeedTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(tmp) / "test.sqlite3"

    def store(self):
        migrate(self.path)
        store = open_store(self.path)
        self.addCleanup(store.db.close)
        return store

    def test_only_opens_migrated_database(self):
        self.assertIsNone(open_store(self.path))
        self.assertFalse(self.path.exists())
        self.path.touch()
        self.assertIsNone(open_store(self.path))
        store = self.store()
        self.assertEqual(store.db.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        self.assertEqual(store.db.execute("PRAGMA busy_timeout").fetchone()[0], 5000)
        self.assertEqual(store.db.execute("PRAGMA journal_mode").fetchone()[0], "wal")

    def test_edit_and_delete_revoke_stale_results(self):
        store = self.store()
        source = Source("101", "12", "20", "30", 1000, "first", "[]", "source")
        store.put(source)
        [original] = store.pending(1)
        offer = Offer("Diamond", "Grandmaster", 2000)
        self.assertTrue(store.complete(original, [offer], "parsed"))
        store.put(source)
        self.assertEqual(store.pending(1), [])
        store.put(Source("101", "12", "20", "30", 1000, "edited", "[]", "source"))
        self.assertFalse(store.complete(original, [offer], "llm"))
        self.assertEqual(store.db.execute("SELECT count(*) FROM feed_offers").fetchone()[0], 0)
        [edited] = store.pending(1)
        store.delete("12", ["101"])
        self.assertFalse(store.complete(edited, [offer], "llm"))

    def test_start_only_offer_lasts_until_its_rounded_session_ends(self):
        store = self.store()
        store.put(Source("101", "12", "20", "30", 1000, "LFS GM", "[]", "source"))
        [source] = store.pending(1)
        store.complete(source, [Offer("Diamond", "Grandmaster", 2000)], "parsed")
        store.prune(10_799, 0)
        self.assertEqual(store.db.execute("SELECT count(*) FROM feed_offers").fetchone()[0], 1)
        store.prune(10_800, 0)
        self.assertEqual(store.db.execute("SELECT count(*) FROM feed_offers").fetchone()[0], 0)

    async def test_catch_up_recovers_from_partial_history_without_missing_edits(self):
        store = self.store()
        channel = Channel()
        collector = Collector(store, {12}, {90, 91})
        client = SimpleNamespace(user=SimpleNamespace(id=99), get_channel=lambda _: channel)
        channel.messages = [message(101), message(102)]
        channel.fail = True
        with self.assertRaises(OSError):
            await collector.catch_up(client, 12)
        self.assertEqual(store.cursor("12"), 101)
        channel.messages = [message(101, content="edited"), message(102), message(103)]
        channel.fail = False
        await collector.catch_up(client, 12)
        self.assertEqual(store.cursor("12"), 103)
        self.assertEqual({row.message_id: row.content for row in store.pending(8)},
                         {"101": "edited", "102": "LFS GM", "103": "LFS GM"})
        channel.messages = channel.messages[1:]
        await collector.catch_up(client, 12)
        self.assertEqual({row.message_id for row in store.pending(8)}, {"102", "103"})

    async def test_collects_only_external_watched_channels_and_skips_own_posts(self):
        store = self.store()
        collector = Collector(store, {12}, {90, 91})
        client = SimpleNamespace(user=SimpleNamespace(id=99))
        for item in (message(101, channel=13), message(102, guild=90), message(103, guild=91),
                     message(104, guild=None), message(105, author=99), message(106)):
            await collector.on_message(client, item)
        self.assertEqual([row.message_id for row in store.pending(8)], ["106"])
