"""Access the app-owned database without creating or migrating it."""

import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from time import time

EXTRACTOR_VERSION = "1"
# Match the website's half-hour grid and two-hour sessions for start-only offers.
SLOT_SECONDS = 1800
SESSION_SECONDS = 7200
DAY_SECONDS = 86_400


@dataclass(frozen=True)
class Source:
    message_id: str
    channel_id: str
    guild_id: str
    author_id: str
    created_at: int
    content: str
    embeds: str
    url: str
    revision: int = 1


def open_store(path: Path, *, minimum_version=5) -> "Store | None":
    try:
        db = sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, isolation_level=None)
    except sqlite3.OperationalError as error:
        if error.sqlite_errorcode == sqlite3.SQLITE_CANTOPEN and not path.exists():
            return None
        raise
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA busy_timeout = 5000")
        db.execute("PRAGMA foreign_keys = ON")
        if db.execute("PRAGMA user_version").fetchone()[0] >= minimum_version:
            if db.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
                raise RuntimeError("The app database must be in WAL mode")
            return Store(db)
    except BaseException:
        db.close()
        raise
    db.close()
    return None


class Store:
    def __init__(self, db: sqlite3.Connection):
        self.db = db

    @contextmanager
    def write(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            yield

    def put(self, source: Source, *, history=False):
        with self.write():
            changed = self.db.execute(
                """INSERT INTO feed_messages
                   (message_id, channel_id, guild_id, author_id, created_at, content, embeds, url, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(message_id) DO UPDATE SET
                      content = excluded.content, embeds = excluded.embeds, url = excluded.url,
                      revision = feed_messages.revision + 1, updated_at = excluded.updated_at,
                      extraction = 'pending', extractor_version = NULL
                   WHERE feed_messages.channel_id = excluded.channel_id
                     AND (feed_messages.content, feed_messages.embeds, feed_messages.url)
                         IS NOT (excluded.content, excluded.embeds, excluded.url)""",
                (source.message_id, source.channel_id, source.guild_id, source.author_id,
                 source.created_at, source.content, source.embeds, source.url, int(time())),
            ).rowcount
            if changed:
                self.db.execute("DELETE FROM feed_offers WHERE message_id = ?", (source.message_id,))
            if history:
                self.advance(source.channel_id, source.message_id)
        return bool(changed)

    def cursor(self, channel_id):
        row = self.db.execute(
            "SELECT last_message_id FROM feed_history WHERE channel_id = ?", (channel_id,)
        ).fetchone()
        return int(row[0]) if row else None

    def advance(self, channel_id, message_id):
        # Snowflakes are stored as text to avoid loss of precision in Node.
        cursor = self.cursor(channel_id)
        if cursor is None or int(message_id) > cursor:
            self.db.execute(
                """INSERT INTO feed_history VALUES (?, ?)
                   ON CONFLICT(channel_id) DO UPDATE SET last_message_id = excluded.last_message_id""",
                (channel_id, message_id),
            )

    def known_messages(self, channel_id):
        return {
            row["message_id"]: row["created_at"]
            for row in self.db.execute(
                "SELECT message_id, created_at FROM feed_messages WHERE channel_id = ?", (channel_id,)
            )
        }

    def delete(self, channel_id, message_ids):
        with self.write():
            self.db.executemany(
                "DELETE FROM feed_messages WHERE channel_id = ? AND message_id = ?",
                ((channel_id, message_id) for message_id in message_ids),
            )

    def pending(self, limit):
        return self._sources(
            "extraction = 'pending' AND extractor_version IS NULL", (), limit
        )

    def fallback_batch(self, limit, retry_before):
        return self._sources(
            "(extraction = 'pending' AND extractor_version IS NOT NULL) OR "
            "(extraction = 'failed' AND updated_at <= ?)",
            (retry_before,),
            limit,
        )

    def _sources(self, predicate, parameters, limit):
        rows = self.db.execute(
            """SELECT message_id, channel_id, guild_id, author_id, created_at, content, embeds, url, revision
               FROM feed_messages WHERE """ + predicate +
            " ORDER BY extraction = 'failed', created_at, message_id LIMIT ?",
            (*parameters, limit),
        )
        return [Source(**row) for row in rows]

    def defer(self, source):
        self.db.execute(
            """UPDATE feed_messages SET extractor_version = ? WHERE message_id = ?
               AND revision = ? AND extraction = 'pending'""",
            (EXTRACTOR_VERSION, source.message_id, source.revision),
        )

    def claim_extraction_call(self, now, limit):
        """Count one more model call, or return False: `limit` were made in the day before."""
        with self.write():
            self.db.execute("DELETE FROM extraction_calls WHERE at <= ?", (now - DAY_SECONDS,))
            made = self.db.execute("SELECT COUNT(*) FROM extraction_calls").fetchone()[0]
            if made >= limit:
                return False
            self.db.execute("INSERT INTO extraction_calls VALUES (?)", (now,))
        return True

    def complete(self, source, offers, state, *, now=None):
        with self.write():
            changed = self.db.execute(
                """UPDATE feed_messages SET extraction = ?, extractor_version = ?, updated_at = ?
                   WHERE message_id = ? AND revision = ? AND extraction IN ('pending', 'failed')
                     AND content = ? AND embeds = ?""",
                (state, EXTRACTOR_VERSION, int(time()) if now is None else now,
                 source.message_id, source.revision, source.content, source.embeds),
            ).rowcount
            if changed:
                self.db.executemany(
                    "INSERT INTO feed_offers VALUES (?, ?, ?, ?, ?, ?)",
                    ((source.message_id, position, offer.rank_minimum, offer.rank_maximum,
                      offer.starts_at, offer.ends_at) for position, offer in enumerate(offers)),
                )
        return bool(changed)

    def prune(self, now, cutoff):
        with self.write():
            self.db.execute(
                """DELETE FROM feed_offers
                   WHERE coalesce(ends_at, ((starts_at + ? - 1) / ?) * ? + ?) <= ?""",
                (SLOT_SECONDS, SLOT_SECONDS, SLOT_SECONDS, SESSION_SECONDS, now),
            )
            self.db.execute(
                """DELETE FROM feed_messages WHERE created_at < ? AND message_id NOT IN
                   (SELECT message_id FROM feed_offers) AND extraction != 'pending'""",
                (cutoff,),
            )
