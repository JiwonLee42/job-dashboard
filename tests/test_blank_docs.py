"""제목만 있는 빈 양식은 서류로 치지 않는다."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import versions  # noqa: E402


class BlankDocTest(unittest.TestCase):
    def test_headings_only_is_blank(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "a.md"
            p.write_text("# 포트폴리오\n\n## 프로젝트\n\n### 문제\n", encoding="utf-8")
            self.assertTrue(versions._blank(p))
            p.write_text("# 포트폴리오\n\n## 주문 서버\n\ngithub.com/example/order\n", encoding="utf-8")
            self.assertFalse(versions._blank(p))


if __name__ == "__main__":
    unittest.main()
