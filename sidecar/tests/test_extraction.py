import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from sidecar.extraction import Extractor
from sidecar.fallback import Codex, decode
from sidecar.store import Source, open_store
from sidecar.tests.support import migrate
from sidecar.tests.test_offers import utc

NOW = utc("2027-07-05T15:00:00Z")
START = utc("2027-07-06T00:00:00Z")
AMBIGUOUS = "Scrims today, GM and Cel, 8pm ET or 9pm ET?"


def post(mid, content):
    return Source(str(mid), "12", "20", "30", NOW, content, "[]", "private-source")


def model_offer(rank="Grandmaster", start="2027-07-06T00:00:00Z", end=None):
    return {
        "rank_minimum": rank, "rank_maximum": rank,
        "Start_Time_timestamp": start, "End_Time_timestamp": end,
    }


class ExtractionTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(tmp) / "temp.sqlite3"
        migrate(path)
        self.store = open_store(path)
        self.addCleanup(self.store.db.close)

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

        await Extractor(self.store, model).process(NOW)
        self.assertEqual(calls, [["2", "3"]])
        offers = self.store.db.execute(
            "SELECT message_id, rank_minimum, starts_at, ends_at FROM feed_offers ORDER BY message_id"
        )
        self.assertEqual([tuple(row) for row in offers],
                         [("1", "Diamond", START, None), ("2", "Grandmaster", START, None)])

    async def test_cli_failure_keeps_fast_results_and_defers_only_fallback(self):
        self.store.put(post(1, AMBIGUOUS))
        self.store.put(post(2, f"LFS GM <t:{START}:F>"))

        def fail(_sources, _now):
            raise TimeoutError("test detail must not appear in logs")

        with self.assertLogs("sidecar.extraction", level="WARNING") as log:
            await Extractor(self.store, fail).process(NOW)
        self.assertNotIn("test detail", str(log.output))
        states = self.store.db.execute("SELECT extraction FROM feed_messages ORDER BY message_id")
        self.assertEqual([row[0] for row in states], ["failed", "parsed"])
        self.assertEqual(self.store.pending(1, retry_before=NOW - 60), [])

    def test_schema_rejects_extra_fields_duplicate_indices_and_non_utc(self):
        for items in (
            [{"index": 0, "scrims": [], "source": "123"}],
            [{"index": 1, "scrims": []}],
            [{"index": 0, "scrims": []}, {"index": 0, "scrims": []}],
            [{"index": 0, "scrims": [model_offer(start="2027-07-06T00:00:00+00:00")]}],
        ):
            with self.subTest(items=items), self.assertRaises(ValueError):
                decode({"messages": items}, [post(1, AMBIGUOUS)], NOW)

    def test_cli_receives_one_redacted_batch_and_schema_in_temporary_cwd(self):
        sources = [post(1, AMBIGUOUS + " https://example.invalid/private <@1554260744327929987>"),
                   post(2, AMBIGUOUS)]
        output = {"messages": [{"index": 0, "scrims": []}, {"index": 1, "scrims": []}]}

        def run(args, **kwargs):
            self.assertIn("--ignore-user-config", args)
            self.assertIn("shell_tool", args)
            self.assertIn("read-only", args)
            self.assertNotIn("DISCORD_USER_TOKEN", kwargs["env"])
            self.assertNotIn("private", kwargs["input"].split("INPUT:\n")[1])
            self.assertNotIn("1554260744327929987", kwargs["input"])
            schema = Path(args[args.index("--output-schema") + 1])
            self.assertTrue(schema.is_relative_to(kwargs["cwd"]))
            target = Path(args[args.index("--output-last-message") + 1])
            target.write_text(json.dumps(output), encoding="utf-8")
            return SimpleNamespace(returncode=0)

        with patch("sidecar.fallback.command", return_value=["fake-codex"]), \
             patch("sidecar.fallback.subprocess.run", side_effect=run) as runner:
            self.assertEqual(Codex()(sources, NOW), output)
        self.assertEqual(runner.call_count, 1)
