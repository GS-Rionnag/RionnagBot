import tempfile
import unittest
from pathlib import Path

from sidecar.instance import SingleInstance


class SingleInstanceTest(unittest.TestCase):
    def test_second_holder_of_the_same_lock_is_refused(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(directory) / "sidecar.lock"

        with SingleInstance(path):
            with self.assertRaisesRegex(RuntimeError, "already running"):
                with SingleInstance(path):
                    pass
