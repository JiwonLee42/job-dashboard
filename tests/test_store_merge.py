"""이름이 비슷한 공고는 합치지 않고, Store 앱은 새 버전을 따로 알리지 않는다."""
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import edit  # noqa: E402
import parse  # noqa: E402
import store  # noqa: E402
import update  # noqa: E402


class Merge(unittest.TestCase):
    def test_companies_sharing_a_prefix_are_both_listed(self):
        with tempfile.TemporaryDirectory() as tmp:
            md = Path(tmp) / "대시보드.md"
            md.write_text("# 지원 현황\n", encoding="utf-8")
            with mock.patch.object(edit, "DATA_DIR", Path(tmp)), mock.patch.object(parse, "ROOT", Path(tmp)), mock.patch.object(parse, "DASHBOARD", md):
                for company in ("카카오", "카카오뱅크", "회사1", "회사10"):
                    store.add({"company": company, "role": "백엔드"})
                names = {p["company"] for p in parse.build()["postings"]}
        self.assertEqual(names, {"카카오", "카카오뱅크", "회사1", "회사10"})

    def test_store_install_does_not_offer_a_download(self):
        with mock.patch.object(update.sys, "executable", r"C:\Program Files\WindowsApps\App\job-dashboard.exe"):
            self.assertEqual(update.check(), {})


class WebView2(unittest.TestCase):
    def test_missing_runtime_is_noticed(self):
        try:
            import app
        except ImportError:
            self.skipTest("pywebview 가 없는 환경")

        def missing(*a):
            raise OSError

        fake = types.SimpleNamespace(HKEY_LOCAL_MACHINE=1, HKEY_CURRENT_USER=2, OpenKey=missing, QueryValueEx=missing)
        with mock.patch.dict(sys.modules, {"winreg": fake}):
            self.assertFalse(app._has_webview2())


if __name__ == "__main__":
    unittest.main()
