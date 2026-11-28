import asyncio
import unittest

import aiohttp
from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase, TestServer, unused_port

from sidecar.link import Link
from sidecar.search import create_app

SECRET = "ab" * 32


class WakeEndpointTest(AioHTTPTestCase):
    async def get_application(self):
        self.wake = asyncio.Event()
        return create_app(lambda _: [], secret=SECRET, wake=self.wake)

    async def post(self, headers=None, body=None):
        return await self.client.post("/wake", json=body or {"topic": "outbox"}, headers=headers or {})

    async def test_missing_or_wrong_secret_is_refused(self):
        for headers in (
            {},
            {"Authorization": "Bearer wrong"},
            {"Authorization": SECRET},
            {"Authorization": f"Basic {SECRET}"},
            {"Authorization": f"Bearer {SECRET}x"},
            {"Authorization": "Bearer é"},
        ):
            with self.subTest(headers=headers):
                response = await self.post(headers)
                self.assertEqual(response.status, 401)
        self.assertFalse(self.wake.is_set())

    async def test_the_secret_wakes_the_outbox(self):
        response = await self.post({"Authorization": f"Bearer {SECRET}"})
        self.assertEqual(response.status, 204)
        self.assertTrue(self.wake.is_set())

    async def test_only_the_outbox_topic_is_understood(self):
        headers = {"Authorization": f"Bearer {SECRET}"}
        for body in ({"topic": "dm"}, {"topic": "outbox", "extra": 1}, ["outbox"]):
            with self.subTest(body=body):
                self.assertEqual((await self.post(headers, body)).status, 400)
        response = await self.client.post("/wake", data="not json", headers=headers)
        self.assertEqual(response.status, 400)
        self.assertFalse(self.wake.is_set())

    async def test_browsers_and_other_hosts_stay_refused(self):
        for extra in ({"Origin": "https://example.invalid"}, {"Host": "example.invalid"}):
            response = await self.post({"Authorization": f"Bearer {SECRET}", **extra})
            self.assertEqual(response.status, 403)
        self.assertFalse(self.wake.is_set())


class NoSecretTest(AioHTTPTestCase):
    async def get_application(self):
        self.wake = asyncio.Event()
        return create_app(lambda _: [], wake=self.wake)

    async def test_without_a_secret_nothing_wakes(self):
        for value in ("Bearer ", "Bearer None"):
            response = await self.client.post(
                "/wake", json={"topic": "outbox"}, headers={"Authorization": value}
            )
            self.assertEqual(response.status, 401)
        self.assertFalse(self.wake.is_set())


class WakeNodeTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.requests = []
        self.status = 204

        async def wake(request):
            self.requests.append((request.headers.get("Authorization"), await request.json(), request.host))
            return web.Response(status=self.status)

        app = web.Application()
        app.router.add_post("/wake", wake)
        self.server = TestServer(app, host="127.0.0.1")
        await self.server.start_server()
        self.addAsyncCleanup(self.server.close)
        self.session = aiohttp.ClientSession()
        self.addAsyncCleanup(self.session.close)

    async def test_posts_the_secret_and_topic_to_loopback(self):
        link = Link(SECRET, self.server.port, self.session)
        self.assertTrue(await link.wake_node("dm"))
        self.assertEqual(
            self.requests,
            [(f"Bearer {SECRET}", {"topic": "dm"}, f"127.0.0.1:{self.server.port}")],
        )

    async def test_rejects_a_topic_node_does_not_know(self):
        link = Link(SECRET, self.server.port, self.session)
        with self.assertRaises(ValueError):
            await link.wake_node("anything")
        self.assertEqual(self.requests, [])

    async def test_without_a_secret_sends_nothing(self):
        self.assertFalse(await Link(None, self.server.port, self.session).wake_node("dm"))
        self.assertEqual(self.requests, [])

    async def test_a_refusal_or_absent_app_is_logged_without_the_secret(self):
        self.status = 401
        for port in (self.server.port, unused_port()):
            with self.assertLogs("sidecar.link", level="WARNING") as logged:
                self.assertFalse(await Link(SECRET, port, self.session).wake_node("outbox"))
            self.assertNotIn(SECRET, str(logged.output))


if __name__ == "__main__":
    unittest.main()
