import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import update


class Update(unittest.TestCase):
    def check(self, tag):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "r.json"
            if tag is not None:
                f.write_text(json.dumps({"tag_name": tag}))
            os.environ["JOB_DASHBOARD_RELEASES"] = f.as_uri()
            update._found = None
            try:
                return update.check()
            finally:
                del os.environ["JOB_DASHBOARD_RELEASES"]
                update._found = None

    def test_only_newer_versions(self):
        self.assertEqual(self.check("v99.0.0")["version"], "99.0.0")
        self.assertEqual(self.check("v" + update.VERSION), {})
        self.assertEqual(self.check("v0.9.9"), {})

    def test_offline_is_silent(self):
        self.assertEqual(self.check(None), {})


if __name__ == "__main__":
    unittest.main()
