import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from aiohttp.test_utils import AioHTTPTestCase

from sidecar.search import create_app, lookup_rivals


class SearchTest(AioHTTPTestCase):
    async def get_application(self):
        self.calls = []

        def lookup(username):
            self.calls.append(username)
            if username == "provider down":
                raise RuntimeError("private provider detail")
            return [
                SimpleNamespace(uid=1234567, name="Example", rank="must not be serialized"),
                SimpleNamespace(uid=8912345, name=None),
            ]

        return create_app(lookup)

    async def test_search_exposes_username_and_uid_only(self):
        response = await self.client.post("/search", json={"username": "  Example "})
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.json(), {"players": [
            {"uid": "1234567", "name": "Example"}, {"uid": "8912345", "name": "8912345"},
        ]})
        self.assertEqual(self.calls, ["Example"])

    async def test_ignores_browser_requests_and_non_loopback_authority(self):
        for headers in ({"Origin": "https://example.invalid"}, {"Host": "example.invalid:8101"}):
            response = await self.client.post("/search", json={"username": "Example"}, headers=headers)
            self.assertEqual(response.status, 403)
        self.assertEqual(self.calls, [])

    async def test_invalid_input_or_provider_failure(self):
        for body in ({"username": ""}, {"username": "x" * 65}, {"username": 42},
                     {"username": "two", "stats": True}, ["Example"]):
            response = await self.client.post("/search", json=body)
            self.assertEqual(response.status, 400)
        response = await self.client.post("/search", data="username=Example")
        self.assertEqual(response.status, 415)
        with self.assertLogs("sidecar.search", level="WARNING") as logged:
            response = await self.client.post("/search", json={"username": "provider down"})
        self.assertEqual(response.status, 503)
        self.assertNotIn("private provider detail", await response.text())
        self.assertNotIn("private provider detail", str(logged.output))
        self.assertEqual(self.calls, ["provider down"])


class RivalsTest(unittest.TestCase):
    def test_uses_only_search_players(self):
        with patch("sidecar.search.RivalsClient") as constructor:
            client = constructor.return_value.__enter__.return_value
            client.search_players = MagicMock(return_value=[])
            self.assertEqual(lookup_rivals("Example"), [])
            client.search_players.assert_called_once_with("Example")
            self.assertFalse(constructor.call_args.kwargs["persist_cache"])
            self.assertFalse(constructor.call_args.kwargs["enrich"])
