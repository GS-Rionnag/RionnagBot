"""The Node server's loopback endpoint: Rivals username lookup and the outbox wake."""

import asyncio
import hmac
import logging
import re
from functools import partial

from aiohttp import web
from rivals_api import RivalsClient

HOST = "127.0.0.1"
AUTHORITY = re.compile(r"127\.0\.0\.1(?::[0-9]{1,5})?")
log = logging.getLogger(__name__)


def lookup_rivals(username, *, browser_fallback=True):
    with RivalsClient(
        timeout=8, use_browser_fallback=browser_fallback, persist_cache=False, enrich=False,
        rate_limit_cooldown=60,
    ) as client:
        return client.search_players(username)


def create_app(lookup, *, secret=None, wake=None):
    """`secret` guards /wake, which sets the `wake` event; without one every wake is refused."""
    lock = asyncio.Lock()
    expected = f"Bearer {secret}".encode()

    async def wake_outbox(request):
        given = request.headers.get("Authorization", "").encode(errors="surrogateescape")
        if not secret or not hmac.compare_digest(given, expected):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            data = await request.json()
        except (ValueError, LookupError):
            data = None
        if data != {"topic": "outbox"}:
            return web.json_response({"error": "unknown_topic"}, status=400)
        if wake is not None:
            wake.set()
        return web.Response(status=204)

    @web.middleware
    async def local_only(request, handler):
        if "Origin" in request.headers or not AUTHORITY.fullmatch(request.host):
            return web.json_response({"error": "forbidden"}, status=403)
        return await handler(request)

    async def search(request):
        if request.content_type != "application/json":
            return web.json_response({"error": "expected_json"}, status=415)
        try:
            data = await request.json()
        except (ValueError, LookupError):
            return web.json_response({"error": "invalid_username"}, status=400)
        username = data.get("username") if isinstance(data, dict) and data.keys() == {"username"} else None
        username = username.strip() if isinstance(username, str) else ""
        if not 1 <= len(username) <= 64 or any(not char.isprintable() for char in username):
            return web.json_response({"error": "invalid_username"}, status=400)
        if lock.locked():
            return web.json_response({"error": "search_busy"}, status=503)
        async with lock:
            try:
                hits = await asyncio.to_thread(lookup, username)
                players = [{"uid": str(row.uid), "name": str(row.name or row.uid)} for row in hits[:10]]
            except Exception:
                log.warning("Rivals username search failed")
                return web.json_response({"error": "search_unavailable"}, status=503)
        return web.json_response({"players": players})

    async def health(_request):
        return web.json_response({"ok": True})

    app = web.Application(middlewares=[local_only], client_max_size=4096)
    app.router.add_get("/healthz", health)
    app.router.add_post("/search", search)
    app.router.add_post("/wake", wake_outbox)
    return app


async def start_search(port, browser_fallback, *, secret=None, wake=None):
    app = create_app(
        partial(lookup_rivals, browser_fallback=browser_fallback), secret=secret, wake=wake
    )
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=5)
    await runner.setup()
    try:
        await web.TCPSite(runner, HOST, port).start()
    except BaseException:
        await runner.cleanup()
        raise
    return runner
