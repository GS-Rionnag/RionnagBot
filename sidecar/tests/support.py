import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def migrate(path):
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA journal_mode = WAL")
        initial = ROOT / "app/src/lib/server/db/001-initial.ts"
        db.executescript(initial.read_text(encoding="utf-8").split("`")[1])
        db.execute("PRAGMA user_version = 1")
    db.close()
