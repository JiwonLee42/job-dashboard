import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import alerts  # noqa: E402
import edit  # noqa: E402
import parse  # noqa: E402


class Process(unittest.TestCase):
    def test_next_stage_goes_into_the_table(self):
        old = parse.DASHBOARD, edit.DATA_DIR
        with tempfile.TemporaryDirectory() as d:
            md = Path(d) / "대시보드.md"
            md.write_text("## 전형 일정\n\n| 일시 | 회사 / 직무 | 전형 | 비고 |\n| --- | --- | --- | --- |\n\n## 제출·결과 기록\n", encoding="utf-8")
            parse.DASHBOARD, edit.DATA_DIR = md, Path(d) / "data"
            try:
                edit.add_process("db:1", "가나 / 백엔드", "1차 면접", "2027-01-05", "14:00", "온라인 | 링크")
                edit.add_process("db:1", "가나 / 백엔드", "2차 면접", "2027-01-12")
                rows = parse.table(parse.section(md.read_text(encoding="utf-8"), "전형 일정"))
                self.assertEqual([r[2] for r in rows], ["1차 면접", "2차 면접"])
                self.assertEqual(rows[0][3], "온라인 / 링크")
                for bad in (("", "2027-01-05"), ("면접", "2027-13-40")):
                    with self.assertRaises(edit.EditError):
                        edit.add_process("db:1", "가나 / 백엔드", *bad)
            finally:
                parse.DASHBOARD, edit.DATA_DIR = old


class Undated(unittest.TestCase):
    def test_year_end_placeholder_does_not_alert(self):
        post = {"company": "a", "submit": "", "deadline": {"kind": "fixed", "date": "2026-12-31", "long": True}}
        self.assertEqual(alerts.due([post], date(2026, 12, 29), 3), [])


if __name__ == "__main__":
    unittest.main()
