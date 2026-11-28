"""Check staged/current history for private state and known credentials without printing them."""

import re
import subprocess
from collections import defaultdict
from io import BytesIO
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
PATTERNS = tuple(map(re.compile, (
    rb"gh[pousr]_[A-Za-z0-9]{30,}",
    rb"mfa\.[A-Za-z0-9_-]{40,}",
    rb"[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{25,}",
    rb"discord(?:app)?\.com/api/(?:v\d+/)?webhooks/\d+/[A-Za-z0-9_-]{20,}",
)))


def git(*args, input=None):
    return subprocess.run(
        ["rtk", "proxy", "git", *args], cwd=ROOT, input=input, capture_output=True, check=True,
    ).stdout


def known_credentials():
    env_files = (
        ROOT / ".env", ROOT / "scrim_collector" / ".env", ROOT / "sidecar" / "sidecar.env",
        *(ROOT / "app").glob("*.env"),
    )
    sensitive_keys = ("TOKEN", "SECRET", "KEY", "WEBHOOK")
    return {
        value.encode()
        for env in env_files if env.exists()
        for key, value in dotenv_values(env, interpolate=False).items()
        if value and len(value) > 20 and any(name in key.upper() for name in sensitive_keys)
    }


def indexed_and_historical_blobs():
    blobs = defaultdict(set)
    for entry in git("ls-files", "--stage", "-z").split(b"\0"):
        if entry:
            metadata, name = entry.split(b"\t", 1)
            mode, oid, _ = metadata.split()
            if mode != b"160000":
                blobs[oid].add(name)
    for commit in git("rev-list", "--all").decode().splitlines():
        for entry in git("ls-tree", "-rz", commit).split(b"\0"):
            if entry:
                metadata, name = entry.split(b"\t", 1)
                _, kind, oid = metadata.split()
                if kind == b"blob":
                    blobs[oid].add(name)
    return blobs


def private_path(name):
    path = Path(name.decode(errors="replace"))
    return (
        path.name.endswith(".env")
        or path.suffix in {".sqlite3", ".sqlite3-shm", ".sqlite3-wal", ".db", ".log", ".pem"}
        or name.startswith((b"data/", b"logs/", b"permission_backups/", b"data_backups/", b"app/.runtime/"))
    )


def main():
    values = known_credentials()

    def contains_secret(data):
        return any(value in data for value in values) or any(pattern.search(data) for pattern in PATTERNS)

    blobs = indexed_and_historical_blobs()
    failures = set()
    batch = BytesIO(git("cat-file", "--batch", input=b"".join(oid + b"\n" for oid in blobs)))
    for oid, names in blobs.items():
        header_oid, kind, size = batch.readline().split()
        if header_oid != oid or kind != b"blob":
            raise RuntimeError("Unexpected response while reading public-source audit blobs.")
        data = batch.read(int(size))
        if batch.read(1) != b"\n":
            raise RuntimeError("Truncated blob in public-source audit.")
        if contains_secret(data):
            failures.update(names)
        failures.update(name for name in names if private_path(name) or contains_secret(name))
    if failures:
        descriptions = ("[redacted path]" if contains_secret(name) else repr(name.decode(errors="replace"))
                        for name in sorted(failures))
        raise SystemExit("Private material found in: " + ", ".join(descriptions))
    print("Public-source audit passed: no known credentials or private runtime files in index/history.")


if __name__ == "__main__":
    main()
