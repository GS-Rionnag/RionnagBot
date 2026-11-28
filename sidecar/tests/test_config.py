import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sidecar.config import load_settings


class ConfigTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "test.env"

    def write(self, text):
        self.path.write_text(text, encoding="utf-8")

    def test_no_account_or_advert_without_private_opt_in(self):
        with patch.dict("os.environ", {"DISCORD_USER_TOKEN": "ambient-token"}):
            self.assertIsNone(load_settings(self.path).user_token)
        self.write("DISCORD_USER_TOKEN=fixture-token\nSCRIM_SOURCE_CHANNEL_IDS=123456789012345678\n")
        settings = load_settings(self.path)
        self.assertIsNone(settings.user_token)
        self.assertIsNone(settings.destination)
        self.assertNotIn("fixture-token", repr(settings))

    def test_advert_sender_requires_login_and_a_destination(self):
        self.write("ADVERT_SEND_ENABLED=true\n")
        with self.assertRaisesRegex(ValueError, "ADVERT_SEND_ENABLED"):
            load_settings(self.path)
        self.write("ADVERT_SEND_ENABLED=true\nDISCORD_USER_SESSION_ENABLED=true\n"
                   "DISCORD_USER_TOKEN=fixture-token\n")
        with self.assertRaisesRegex(ValueError, "SCRIM_ADVERT_CHANNEL_ID"):
            load_settings(self.path)
        self.write("ADVERT_SEND_ENABLED=true\nDISCORD_USER_SESSION_ENABLED=true\n"
                   "DISCORD_USER_TOKEN=fixture-token\nSCRIM_ADVERT_CHANNEL_ID=123456789012345678\n")
        self.assertEqual(load_settings(self.path).destination, 123456789012345678)
