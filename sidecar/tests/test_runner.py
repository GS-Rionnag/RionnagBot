"""The whole runner with the Discord connection replaced: loopback only."""

import asyncio
import logging
import tempfile
import unittest
from contextlib import suppress
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import aiohttp
from aiohttp.test_utils import unused_port

from sidecar.__main__ import run
from sidecar.config import load_settings
from sidecar.outbox import Outbox
from sidecar.store import open_store
from sidecar.tests.support import migrate

SECRET = "cd" * 32


class RunnerTest(unittest.IsolatedAsyncioTestCase):
    async def test_wires_the_account_features_and_stops_cleanly(self):
        quiet = logging.NullHandler()
        logging.getLogger("sidecar").addHandler(quiet)
        self.addCleanup(logging.getLogger("sidecar").removeHandler, quiet)
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        database, env = folder / "temp.sqlite3", folder / "test.env"
        migrate(database)
        env.write_text(
            "DISCORD_USER_SESSION_ENABLED=true\nDISCORD_USER_TOKEN=fixture-token\n"
            "SCRIM_SOURCE_CHANNEL_IDS=123456789012345678\nADVERT_CHANNEL_ID=223456789012345678\n"
            "SCRIM_LLM_ENABLED=false\n",
            encoding="utf-8",
        )
        node_port, port = unused_port(), unused_port()
        settings = load_settings(
            env, environ={"LINK_SECRET": SECRET, "NODE_LINK_PORT": str(node_port)}
        )
        store = open_store(database)
        self.addCleanup(store.db.close)
        store.db.execute(
            "INSERT INTO advert_post (id, channel_id) VALUES (1, '223456789012345678')"
        )
        connected = asyncio.get_running_loop().create_future()

        async def connect(gateway, token):
            connected.set_result((gateway, token))
            await asyncio.Future()

        with patch("sidecar.__main__.connect", connect),                 patch("sidecar.__main__.Outbox", wraps=Outbox) as outbox:
            task = asyncio.create_task(run(SimpleNamespace(database=database, port=port), settings))
            try:
                async with asyncio.timeout(10):
                    gateway, token = await asyncio.wait_for(asyncio.shield(connected), 10)
                    self.assertEqual(token, "fixture-token")
                    async with aiohttp.ClientSession() as http, http.post(
                        f"http://127.0.0.1:{port}/wake", json={"topic": "outbox"},
                        headers={"Authorization": f"Bearer {SECRET}"},
                    ) as response:
                        self.assertEqual(response.status, 204)
                    gateway._connection.user = SimpleNamespace(id=1)
                    await gateway.on_message(SimpleNamespace(
                        channel=SimpleNamespace(id=223456789012345678, type=None, guild_id=5),
                        author=SimpleNamespace(id=2), guild=SimpleNamespace(id=5),
                    ))
                    self.assertFalse(task.done())
                    # A captcha on a sender check closes the same gate the queue sends through.
                    gate = outbox.call_args.kwargs["gate"]
                    self.assertEqual(gateway.listeners[2].on_captcha, gate.pause)
            finally:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        count = store.db.execute("SELECT others_since_post FROM advert_post").fetchone()[0]
        self.assertEqual(count, 1)


if __name__ == "__main__":
    unittest.main()
