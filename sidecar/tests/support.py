import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def migrate(path):
    """Apply the app's own migrations, so these tests see the real schema."""
    files = sorted((ROOT / "app/src/lib/server/db").glob("[0-9][0-9][0-9]-*.ts"))
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA journal_mode = WAL")
        for version, file in enumerate(files, 1):
            db.executescript(file.read_text(encoding="utf-8").split("`")[1])
            db.execute(f"PRAGMA user_version = {version}")
    db.close()
