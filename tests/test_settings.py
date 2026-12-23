import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import edit  # noqa: E402
import settings  # noqa: E402


class KeyStorage(unittest.TestCase):
    """윈도우 DPAPI 는 가짜로 바꿔, 파일에 평문 키가 남지 않는지만 본다."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for patch in (mock.patch.object(edit, "DATA_DIR", self.dir),
                      mock.patch.object(settings.sys, "platform", "win32"),
                      mock.patch.object(settings, "_dpapi", lambda data, seal: data[::-1]),
                      mock.patch.object(settings.shutil, "which", lambda name: None),
                      mock.patch.object(settings, "mcp_command", lambda: "claude mcp add")):
            patch.start()
            self.addCleanup(patch.stop)

    def raw(self):
        return (self.dir / "settings.json").read_text(encoding="utf-8")

    def test_saved_key_is_sealed(self):
        settings.save({"provider": "api", "api": {"preset": "deepseek", "key": "sk-test-1234"}})
        self.assertNotIn("sk-test-1234", self.raw())
        self.assertEqual(settings.key_for(settings.load()), "sk-test-1234")

    def test_old_plain_key_is_sealed_on_first_read(self):
        (self.dir / "settings.json").write_text(json.dumps({"api": {"preset": "deepseek", "key": "sk-old-9999"}}))
        self.assertEqual(settings.key_for(settings.load()), "sk-old-9999")
        self.assertNotIn("sk-old-9999", self.raw())


if __name__ == "__main__":
    unittest.main()
