"""OS file lock prevents two bot instances from creating duplicate tickets."""

import os
import socket
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import gettempdir

GATEWAY_LOCK = "rionnag-discord-gateway"


@contextmanager
def gateway_lock(name=GATEWAY_LOCK):
    """Use the same OS endpoint as the Node bot, independent of app ID or checkout."""
    if os.name == "nt":
        import _winapi

        try:
            handle = _winapi.CreateNamedPipe(
                rf"\\.\pipe\{name}",
                _winapi.PIPE_ACCESS_DUPLEX | _winapi.FILE_FLAG_FIRST_PIPE_INSTANCE,
                _winapi.PIPE_WAIT, _winapi.PIPE_UNLIMITED_INSTANCES, 0, 0, 0, 0,
            )
        except PermissionError as exc:
            raise RuntimeError("A Rionnag gateway is already running or the lock is unavailable.") from exc
        try:
            yield
        finally:
            _winapi.CloseHandle(handle)
        return

    path = None if sys.platform == "linux" else Path(gettempdir()) / f"{name}.sock"
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(f"\0{name}" if path is None else str(path))
        except OSError as exc:
            raise RuntimeError("A Rionnag gateway is already running or the lock is unavailable.") from exc
        try:
            yield
        finally:
            if path is not None:
                path.unlink(missing_ok=True)


class SingleInstance:
    def __init__(self, path):
        self.path = path

    def __enter__(self):
        self.file = self.path.open("a+b")
        self.file.seek(0)
        self.file.write(b"0")
        self.file.flush()
        self.file.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(self.file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            self.file.close()
            raise RuntimeError("RionnagBot is already running.") from exc
        return self

    def __exit__(self, *_):
        self.file.close()
