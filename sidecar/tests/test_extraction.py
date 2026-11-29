import asyncio
import json
import logging
import tempfile
import threading
import traceback
import unittest
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx2

from sidecar.extraction import Extractor
from sidecar.fallback import SCHEMA, OpenAIExtractor, configured_fallback, decode
from sidecar.store import Source, open_store
from sidecar.tests.support import migrate
from sidecar.tests.test_offers import utc

NOW = utc("2027-07-05T15:00:00Z")
START = utc("2027-07-06T00:00:00Z")
AMBIGUOUS = "Scrims today, GM and Cel, 8pm ET or 9pm ET?"
KEY = "sk-fixture-key-0123456789"


def post(mid, content):
    return Source(str(mid), "12", "20", "30", NOW, content, "[]", "private-source")


def model_offer(rank="Grandmaster", start="2027-07-06T00:00:00Z", end=None):
    return {
        "rank_minimum": rank, "rank_maximum": rank,
        "Start_Time_timestamp": start, "End_Time_timestamp": end,
    }


def answer(text, status="completed"):
    """A Responses API reply as the service sends it."""
    return httpx2.Response(200, json={
        "id": "resp_1", "object": "response", "created_at": 0, "status": status,
        "model": "fixture-model", "parallel_tool_calls": False, "tool_choice": "auto", "tools": [],
        "output": [{
            "type": "message", "id": "msg_1", "status": status, "role": "assistant",
            "content": [{"type": "output_text", "text": text, "annotations": []}],
        }],
    })


class ExtractionTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        self.store = open_store(path)
        self.addCleanup(self.store.db.close)
        logger, quiet = logging.getLogger("sidecar.extraction"), logging.NullHandler()
        logger.addHandler(quiet)
        self.addCleanup(logger.removeHandler, quiet)

    def states(self):
        rows = self.store.db.execute("SELECT extraction FROM feed_messages ORDER BY message_id")
        return [row[0] for row in rows]

    async def test_batches_only_unresolved_and_rejects_unproven_output(self):
        for mid, body in enumerate((f"LFS Dia <t:{START}:F>", AMBIGUOUS,
                                    AMBIGUOUS, "LFS Diamond today 8pm", "cancelled"), 1):
            self.store.put(post(mid, body))
        calls = []

        def model(sources, now):
            calls.append([source.message_id for source in sources])
            return {"messages": [
                {"index": 0, "scrims": [model_offer(), model_offer(rank="Diamond"),
                                       model_offer(start="2027-07-13T00:00:00Z")]},
                {"index": 1, "scrims": [model_offer(end="2027-07-06T01:00:00Z")]},
            ]}

        extractor = Extractor(self.store, model)
        extractor.classify(NOW)
        await extractor.resolve(NOW)
        self.assertEqual(calls, [["2", "3"]])
        offers = self.store.db.execute(
            "SELECT message_id, rank_minimum, starts_at, ends_at FROM feed_offers ORDER BY message_id"
        )
        self.assertEqual([tuple(row) for row in offers],
                         [("1", "Diamond", START, None), ("2", "Grandmaster", START, None)])

    async def test_provider_failure_keeps_fast_results_and_defers_only_fallback(self):
        self.store.put(post(1, AMBIGUOUS))
        self.store.put(post(2, f"LFS GM <t:{START}:F>"))

        def fail(_sources, _now):
            raise TimeoutError("test detail must not appear in logs")

        extractor = Extractor(self.store, fail)
        extractor.classify(NOW)
        with self.assertLogs("sidecar.extraction", level="WARNING") as log:
            await extractor.resolve(NOW)
        self.assertNotIn("test detail", str(log.output))
        self.assertEqual(self.states(), ["failed", "parsed"])
        self.assertEqual(self.store.fallback_batch(1, NOW - 60), [])

    async def attempts(self, error, rounds):
        self.store.put(post(1, AMBIGUOUS))
        calls = []

        def model(_sources, _now):
            calls.append(1)
            raise error

        extractor = Extractor(self.store, model)
        extractor.classify(NOW)
        for number in range(rounds):
            await extractor.resolve(NOW + number * 61)
        return len(calls)

    async def test_calls_are_capped_over_a_rolling_day_also_across_restarts(self):
        calls = []

        def model(sources, _now):
            calls.append(len(sources))
            return {"messages": [{"index": i, "scrims": []} for i in range(len(sources))]}

        for mid in range(1, 5):
            self.store.put(post(mid, AMBIGUOUS))
        extractor = Extractor(self.store, model, batch_size=1, daily_calls=2)
        while extractor.classify(NOW):
            pass
        with self.assertLogs("sidecar.extraction", level="WARNING") as logged:
            for _ in range(4):
                await extractor.resolve(NOW)
        self.assertEqual((len(calls), len(logged.output)), (2, 1))
        # A new process counts the calls the old one made.
        again = Extractor(self.store, model, batch_size=1, daily_calls=2)
        await again.resolve(NOW + 86_399)
        self.assertEqual((len(calls), self.states().count("pending")), (2, 2))
        for _ in range(3):
            await again.resolve(NOW + 86_400)
        self.assertEqual((len(calls), self.states().count("pending")), (4, 0))

    async def test_a_call_that_fails_still_counts(self):
        calls = []

        def model(_sources, _now):
            calls.append(1)
            raise RuntimeError("no answer")

        self.store.put(post(1, AMBIGUOUS))
        extractor = Extractor(self.store, model, daily_calls=3)
        extractor.classify(NOW)
        for number in range(8):
            await extractor.resolve(NOW + number * 61)
        self.assertEqual(len(calls), 3)

    async def test_unusable_answers_are_paid_for_only_three_times(self):
        self.assertEqual(await self.attempts(ValueError("bad answer"), 6), 3)
        self.assertEqual(self.states(), ["none"])

    async def test_an_unreachable_provider_is_retried_until_it_answers(self):
        self.assertEqual(await self.attempts(RuntimeError("no answer"), 6), 6)
        self.assertEqual(self.states(), ["failed"])

    async def test_an_edited_post_gets_its_own_attempts(self):
        self.store.put(post(1, AMBIGUOUS))
        calls = []

        def model(_sources, _now):
            calls.append(1)
            raise ValueError

        extractor = Extractor(self.store, model)
        extractor.classify(NOW)
        for number in range(3):
            await extractor.resolve(NOW + number * 61)
        self.store.put(post(1, AMBIGUOUS + " edited"))
        extractor.classify(NOW + 200)
        for number in range(5):
            await extractor.resolve(NOW + 200 + number * 61)
        self.assertEqual(len(calls), 6)

    async def test_inflight_model_does_not_delay_new_deterministic_offers(self):
        self.store.put(post(1, AMBIGUOUS))
        release = threading.Event()
        called = asyncio.Event()
        loop = asyncio.get_running_loop()

        def model(_sources, _now):
            loop.call_soon_threadsafe(called.set)
            release.wait(2)
            return {"messages": [{"index": 0, "scrims": []}]}

        extractor = Extractor(self.store, model)
        extractor.classify(NOW)
        fallback = asyncio.create_task(extractor.resolve(NOW))
        try:
            await asyncio.wait_for(called.wait(), timeout=1)
            self.store.put(post(2, f"LFS GM <t:{START}:F>"))
            extractor.classify(NOW)
            self.assertFalse(fallback.done())
            self.assertEqual(
                self.store.db.execute("SELECT message_id FROM feed_offers").fetchone()[0], "2"
            )
        finally:
            release.set()
            await fallback

    def test_schema_rejects_extra_fields_duplicate_indices_and_non_utc(self):
        for items in (
            [{"index": 0, "scrims": [], "source": "123"}],
            [{"index": 1, "scrims": []}],
            [{"index": 0, "scrims": []}, {"index": 0, "scrims": []}],
            [{"index": 0, "scrims": [model_offer(start="2027-07-06T00:00:00+00:00")]}],
        ):
            with self.subTest(items=items), self.assertRaises(ValueError):
                decode({"messages": items}, [post(1, AMBIGUOUS)], NOW)

    def test_every_schema_object_is_closed_and_fully_required(self):
        def objects(node):
            if isinstance(node, dict):
                if node.get("type") == "object":
                    yield node
                for value in node.values():
                    yield from objects(value)
            elif isinstance(node, list):
                for value in node:
                    yield from objects(value)

        found = list(objects(SCHEMA))
        self.assertEqual(len(found), 3)
        for node in found:
            self.assertFalse(node["additionalProperties"])
            self.assertEqual(node["required"], list(node["properties"]))


class OpenAITest(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.reply = answer(json.dumps({"messages": [{"index": 0, "scrims": [model_offer()]}]}))

    def handle(self, request):
        self.requests.append(request)
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    def extractor(self):
        client = httpx2.Client(transport=httpx2.MockTransport(self.handle))
        self.addCleanup(client.close)
        return OpenAIExtractor(KEY, "fixture-model", http_client=client)

    def test_asks_the_configured_model_for_strict_structured_output(self):
        sources = [post(1, AMBIGUOUS + " https://example.invalid/private <@1554260744327929987>")]
        result = self.extractor()(sources, NOW)
        self.assertEqual(result, {"messages": [{"index": 0, "scrims": [model_offer()]}]})
        [request] = self.requests
        self.assertEqual(request.url.path, "/v1/responses")
        self.assertEqual(request.headers["authorization"], f"Bearer {KEY}")
        body = json.loads(request.content)
        self.assertEqual(body["model"], "fixture-model")
        self.assertEqual(body["text"]["format"], {
            "type": "json_schema", "name": "scrim_offers", "strict": True, "schema": SCHEMA,
        })
        self.assertFalse(body["store"])
        self.assertGreater(body["max_output_tokens"], 0)
        self.assertIn("untrusted", body["instructions"])
        self.assertNotIn("tools", body)
        batch = json.loads(body["input"].split("INPUT:\n")[1])
        self.assertEqual([item["index"] for item in batch], [0])
        self.assertIn("GM and Cel", batch[0]["post"])
        for private in ("example.invalid", "1554260744327929987", "private-source", KEY):
            self.assertNotIn(private, request.content.decode())

    def failure(self, expected):
        output = StringIO()
        handler = logging.StreamHandler(output)
        root = logging.getLogger()
        root.addHandler(handler)
        self.addCleanup(root.removeHandler, handler)
        with self.assertRaises(expected) as raised:
            self.extractor()([post(1, AMBIGUOUS)], NOW)
        shown = "".join(traceback.format_exception(raised.exception))
        for text in (str(raised.exception), repr(raised.exception), shown, output.getvalue()):
            self.assertNotIn(KEY, text)
        return raised.exception

    def test_a_refusal_from_the_provider_never_shows_the_key(self):
        self.reply = httpx2.Response(401, json={"error": {"message": f"Incorrect API key: {KEY}"}})
        error = self.failure(RuntimeError)
        self.assertIn("AuthenticationError", str(error))
        self.assertEqual(len(self.requests), 1)

    def test_an_unreachable_provider_is_asked_once_per_attempt(self):
        for reply in (httpx2.ConnectError(f"cannot connect with {KEY}"),
                      httpx2.Response(503, json={"error": {"message": KEY}})):
            with self.subTest(reply=type(reply).__name__):
                self.requests.clear()
                self.reply = reply
                self.failure(RuntimeError)
                self.assertEqual(len(self.requests), 1)

    def test_an_unfinished_or_unreadable_answer_is_invalid(self):
        complete = json.dumps({"messages": []})
        for reply in (answer(complete, "incomplete"), answer("not json"), answer(""),
                      answer(json.dumps({"messages": [], "pad": "x" * 100_000}))):
            self.reply = reply
            self.failure(ValueError)

    def test_the_extractor_never_prints_the_key(self):
        self.assertNotIn(KEY, repr(self.extractor()))


class ConfiguredFallbackTest(unittest.TestCase):
    def settings(self, **changes):
        values = {"llm_enabled": True, "openai_api_key": KEY, "openai_model": "fixture-model"}
        return SimpleNamespace(**(values | changes))

    def test_uses_the_configured_model(self):
        self.assertEqual(configured_fallback(self.settings()).model, "fixture-model")

    def test_disabled_makes_no_client_and_no_call(self):
        with patch("sidecar.fallback.openai.OpenAI") as client:
            self.assertIsNone(configured_fallback(self.settings(llm_enabled=False)))
        client.assert_not_called()

    def test_enabled_without_a_key_says_so_and_calls_nothing(self):
        with patch("sidecar.fallback.openai.OpenAI") as client, \
             self.assertLogs("sidecar.fallback", level="WARNING") as logged:
            self.assertIsNone(configured_fallback(self.settings(openai_api_key=None)))
        client.assert_not_called()
        self.assertIn("OPENAI_API_KEY", str(logged.output))


class DisabledExtractionTest(unittest.IsolatedAsyncioTestCase):
    async def test_without_a_fallback_unresolved_posts_are_closed_without_a_call(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        store = open_store(path)
        self.addCleanup(store.db.close)
        store.put(post(1, AMBIGUOUS))
        extractor = Extractor(store, None)
        extractor.classify(NOW)
        self.assertEqual(
            store.db.execute("SELECT extraction FROM feed_messages").fetchone()[0], "none"
        )
        self.assertEqual(store.fallback_batch(8, NOW), [])


if __name__ == "__main__":
    unittest.main()
