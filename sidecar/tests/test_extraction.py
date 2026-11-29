import asyncio
import json
import logging
import os
import subprocess
import tempfile
import threading
import traceback
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from sidecar.extraction import Extractor
from sidecar.fallback import SCHEMA, CodexExtractor, command, configured_fallback, decode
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


class FakeCodex:
    """Stands in for `subprocess.run`: records the call and writes the answer file as the CLI does."""

    def __init__(self, answer, returncode=0, error=None):
        self.answer, self.returncode, self.error = answer, returncode, error
        self.calls = []

    def __call__(self, args, **options):
        schema = Path(args[args.index("--output-schema") + 1])
        output = Path(args[args.index("--output-last-message") + 1])
        self.calls.append(SimpleNamespace(
            args=args, options=options, directory=output.parent,
            schema=json.loads(schema.read_text(encoding="utf-8")),
        ))
        if self.error:
            raise self.error
        if self.answer is not None:
            output.write_text(self.answer, encoding="utf-8")
        return subprocess.CompletedProcess(args, self.returncode)


class CodexTest(unittest.TestCase):
    def setUp(self):
        self.codex = FakeCodex(json.dumps({"messages": [{"index": 0, "scrims": [model_offer()]}]}))
        self.patch("sidecar.fallback.subprocess.run", lambda *a, **k: self.codex(*a, **k))
        self.patch("sidecar.fallback.command", lambda executable: ["node", f"{executable}.js"])

    def patch(self, target, replacement):
        patched = patch(target, replacement)
        patched.start()
        self.addCleanup(patched.stop)

    def extractor(self):
        return CodexExtractor("fixture-codex", "fixture-model", "high", timeout=45)

    def test_runs_the_configured_model_locked_down_with_strict_output(self):
        sources = [post(1, AMBIGUOUS + " https://example.invalid/private <@1554260744327929987>")]
        result = self.extractor()(sources, NOW)
        self.assertEqual(result, {"messages": [{"index": 0, "scrims": [model_offer()]}]})
        [call] = self.codex.calls
        args = call.args
        self.assertEqual(args[:3], ["node", "fixture-codex.js", "exec"])
        self.assertEqual(args[-1], "-")
        for flag in ("--ignore-user-config", "--skip-git-repo-check", "--ephemeral"):
            self.assertIn(flag, args)
        pairs = list(zip(args, args[1:]))
        for pair in (
            ("--sandbox", "read-only"), ("--model", "fixture-model"),
            ("-c", 'model_reasoning_effort="high"'), ("-c", 'web_search="disabled"'),
            ("-c", "agents.enabled=false"), ("--disable", "shell_tool"), ("--disable", "apps"),
            ("--disable", "plugins"), ("--disable", "hooks"), ("--disable", "code_mode_host"),
        ):
            self.assertIn(pair, pairs)
        self.assertEqual(call.schema, SCHEMA)
        self.assertEqual(call.options["timeout"], 45)
        self.assertEqual(call.options["cwd"], call.directory)
        self.assertEqual(
            (call.options["stdout"], call.options["stderr"]),
            (subprocess.DEVNULL, subprocess.DEVNULL),
        )
        self.assertFalse(call.options.get("shell", False))
        self.assertFalse(call.directory.exists())
        prompt = call.options["input"]
        self.assertIn("untrusted", prompt)
        batch = json.loads(prompt.split("INPUT:" + chr(10))[1])
        self.assertEqual([item["index"] for item in batch], [0])
        self.assertIn("GM and Cel", batch[0]["post"])
        for private in ("example.invalid", "1554260744327929987", "private-source"):
            self.assertNotIn(private, prompt + " ".join(args))

    def test_the_cli_gets_only_the_environment_it_needs(self):
        ambient = {
            "PATH": "fixture-path", "CODEX_HOME": "fixture-home", "DISCORD_USER_TOKEN": "secret-1",
            "LINK_SECRET": "secret-2", "CODEX_API_KEY": "secret-3", "OTHER_API_KEY": "secret-4",
        }
        with patch.dict("os.environ", ambient):
            self.extractor()([post(1, AMBIGUOUS)], NOW)
        env = {key.upper(): value for key, value in self.codex.calls[0].options["env"].items()}
        self.assertEqual((env["PATH"], env["CODEX_HOME"]), ("fixture-path", "fixture-home"))
        self.assertFalse([value for value in env.values() if value.startswith("secret-")])

    def failure(self, expected):
        with self.assertRaises(expected) as raised:
            self.extractor()([post(1, AMBIGUOUS)], NOW)
        return raised.exception

    def test_a_run_without_an_answer_is_a_provider_failure(self):
        self.codex = FakeCodex(None, returncode=1)
        self.failure(RuntimeError)
        self.codex = FakeCodex(None, error=subprocess.TimeoutExpired(["codex"], 45))
        error = self.failure(RuntimeError)
        self.assertNotIn("GM and Cel", "".join(traceback.format_exception(error)))
        self.assertEqual(len(self.codex.calls), 1)
        self.assertFalse(self.codex.calls[0].directory.exists())

    def test_an_unreadable_answer_is_invalid(self):
        huge = json.dumps({"messages": [], "pad": "x" * 100_000})
        for answer in (None, "", "not json", huge):
            with self.subTest(answer=str(answer)[:20]):
                self.codex = FakeCodex(answer)
                self.failure(ValueError)


@unittest.skipUnless(os.name == "nt", "the npm shim is a Windows thing")
class CommandTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.shim = self.folder / "codex.CMD"
        self.shim.write_text("@echo off", encoding="utf-8")
        self.entry = self.folder / "node_modules" / "@openai" / "codex" / "bin" / "codex.js"

    def which(self, **found):
        return patch("sidecar.fallback.shutil.which", found.get)

    def test_the_npm_shim_runs_through_node_without_a_shell(self):
        self.entry.parent.mkdir(parents=True)
        self.entry.write_text("", encoding="utf-8")
        with self.which(codex=str(self.shim), node="C:/node/node.exe"):
            self.assertEqual(command("codex"), ["C:/node/node.exe", str(self.entry)])

    def test_a_shim_without_its_entry_point_is_unavailable(self):
        with self.which(codex=str(self.shim), node="C:/node/node.exe"), \
             self.assertRaises(RuntimeError):
            command("codex")

    def test_a_missing_program_is_unavailable(self):
        with self.which(), self.assertRaises(RuntimeError):
            command("codex")

    def test_a_native_program_runs_as_it_is(self):
        with self.which(codex="C:/tools/codex.exe"):
            self.assertEqual(command("codex"), ["C:/tools/codex.exe"])


class ConfiguredFallbackTest(unittest.TestCase):
    def settings(self, **changes):
        values = {
            "llm_enabled": True, "codex_executable": "fixture-codex",
            "codex_model": "fixture-model", "codex_effort": "low",
        }
        return SimpleNamespace(**(values | changes))

    def test_uses_the_configured_cli_model_and_effort(self):
        with patch("sidecar.fallback.command", return_value=["codex"]):
            extractor = configured_fallback(self.settings())
        self.assertEqual(
            (extractor.executable, extractor.model, extractor.effort),
            ("fixture-codex", "fixture-model", "low"),
        )

    def test_disabled_looks_for_nothing_and_runs_nothing(self):
        with patch("sidecar.fallback.command") as found:
            self.assertIsNone(configured_fallback(self.settings(llm_enabled=False)))
        found.assert_not_called()

    def test_enabled_without_the_cli_says_so_and_runs_only_the_parser(self):
        with patch("sidecar.fallback.command", side_effect=RuntimeError("unavailable")), \
             self.assertLogs("sidecar.fallback", level="WARNING") as logged:
            self.assertIsNone(configured_fallback(self.settings()))
        self.assertIn("CODEX_EXECUTABLE", str(logged.output))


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
