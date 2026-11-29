import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sidecar.config import load_settings

TOKEN = "fixture-token"
SESSION = f"DISCORD_USER_SESSION_ENABLED=true\nDISCORD_USER_TOKEN={TOKEN}\n"


class ConfigTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "test.env"

    def load(self, text="", environ=None):
        self.path.write_text(text, encoding="utf-8")
        return load_settings(self.path, environ=environ or {})

    def test_no_account_or_send_without_private_opt_in(self):
        with patch.dict("os.environ", {"DISCORD_USER_TOKEN": "ambient-token"}):
            self.assertIsNone(load_settings(self.path, environ={}).user_token)
        settings = self.load(f"DISCORD_USER_TOKEN={TOKEN}\nSCRIM_SOURCE_CHANNEL_IDS=123456789012345678\n")
        self.assertIsNone(settings.user_token)
        self.assertFalse(settings.send_enabled)
        self.assertIsNone(settings.advert_channel)
        self.assertNotIn(TOKEN, repr(settings))

    def test_defaults(self):
        settings = self.load()
        self.assertEqual(settings.dm_source_guild, 1238065957885448303)
        self.assertEqual(settings.dm_mutual_cache_seconds, 600)
        self.assertFalse(settings.send_enabled)
        self.assertTrue(settings.llm_enabled)
        self.assertEqual(settings.codex_executable, "codex")
        self.assertEqual(settings.codex_model, "gpt-6.2-sol")
        self.assertEqual(settings.codex_effort, "medium")
        self.assertEqual(settings.llm_daily_calls, 200)
        self.assertEqual(settings.sources, frozenset())

    def test_reads_the_assistant_settings_and_hides_secrets(self):
        settings = self.load(
            SESSION + "ASSISTANT_SEND_ENABLED=true\nADVERT_CHANNEL_ID=223456789012345678\n"
            "DM_SOURCE_GUILD_ID=323456789012345678\nDM_MUTUAL_CACHE_SECONDS=30\n"
            "CODEX_EXECUTABLE=C:/tools/codex.exe\nCODEX_MODEL=fixture-model\nCODEX_EFFORT=High\n"
            "SCRIM_LLM_ENABLED=false\n"
            "SCRIM_LLM_DAILY_CALLS=25\n"
        )
        self.assertEqual(settings.user_token, TOKEN)
        self.assertTrue(settings.send_enabled)
        self.assertEqual(settings.advert_channel, 223456789012345678)
        self.assertEqual(settings.dm_source_guild, 323456789012345678)
        self.assertEqual(settings.dm_mutual_cache_seconds, 30)
        self.assertEqual(settings.codex_executable, "C:/tools/codex.exe")
        self.assertEqual(settings.codex_model, "fixture-model")
        self.assertEqual(settings.codex_effort, "high")
        self.assertFalse(settings.llm_enabled)
        self.assertEqual(settings.llm_daily_calls, 25)
        self.assertNotIn(TOKEN, repr(settings))

    def test_sending_requires_the_account_session(self):
        with self.assertRaisesRegex(ValueError, "ASSISTANT_SEND_ENABLED"):
            self.load("ASSISTANT_SEND_ENABLED=true\n")
        with self.assertRaisesRegex(ValueError, "DISCORD_USER_TOKEN"):
            self.load("DISCORD_USER_SESSION_ENABLED=true\n")

    def test_rejects_bad_values_by_key_name_only(self):
        for line, key in (
            ("ADVERT_CHANNEL_ID=private-text", "ADVERT_CHANNEL_ID"),
            ("DM_SOURCE_GUILD_ID=private-text", "DM_SOURCE_GUILD_ID"),
            ("SCRIM_SOURCE_CHANNEL_IDS=private-text", "SCRIM_SOURCE_CHANNEL_IDS"),
            ("DM_MUTUAL_CACHE_SECONDS=private-text", "DM_MUTUAL_CACHE_SECONDS"),
            ("ASSISTANT_SEND_ENABLED=private-text", "ASSISTANT_SEND_ENABLED"),
            ("SCRIM_LLM_DAILY_CALLS=private-text", "SCRIM_LLM_DAILY_CALLS"),
            ("CODEX_EFFORT=private-text", "CODEX_EFFORT"),
        ):
            with self.subTest(key=key):
                with self.assertRaisesRegex(ValueError, key) as raised:
                    self.load(line + "\n")
                self.assertNotIn("private-text", str(raised.exception))

    def test_link_settings_come_only_from_the_environment(self):
        settings = self.load("LINK_SECRET=file-secret\nNODE_LINK_PORT=9999\n")
        self.assertIsNone(settings.link_secret)
        self.assertEqual(settings.node_link_port, 8102)
        settings = self.load(environ={"LINK_SECRET": "env-secret", "NODE_LINK_PORT": "8202"})
        self.assertEqual(settings.link_secret, "env-secret")
        self.assertEqual(settings.node_link_port, 8202)
        self.assertNotIn("env-secret", repr(settings))
        for port in ("0", "65536", "wide", "-1"):
            with self.subTest(port=port), self.assertRaisesRegex(ValueError, "NODE_LINK_PORT"):
                self.load(environ={"NODE_LINK_PORT": port})

    def test_the_process_environment_is_the_default_link_source(self):
        with patch.dict("os.environ", {"LINK_SECRET": "ambient-secret", "NODE_LINK_PORT": "8302"}):
            settings = load_settings(self.path)
        self.assertEqual((settings.link_secret, settings.node_link_port), ("ambient-secret", 8302))


if __name__ == "__main__":
    unittest.main()
