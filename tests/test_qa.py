"""QA 에서 나온 것: 링크 검사, 중복 수정, 오후 마감, 지난 알림, 제출본 덮어쓰기, 긴 문항 키."""
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import alerts  # noqa: E402
import edit  # noqa: E402
import essay  # noqa: E402
import intake  # noqa: E402
import parse  # noqa: E402
import plain  # noqa: E402
import store  # noqa: E402
import versions  # noqa: E402


class Qa(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "vault"
        self.root.mkdir()
        for target, name, value in ((parse, "ROOT", self.root), (parse, "DASHBOARD", self.root / "없음.md"), (edit, "DATA_DIR", Path(tmp.name) / "data")):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def test_a_script_link_is_not_saved(self):
        with self.assertRaises(store.StoreError):
            store.add({"company": "가", "role": "백엔드", "url": "javascript:alert(1)"})
        self.assertEqual(store.add({"company": "나", "role": "백엔드", "url": "example.com/a"})["url"], "https://example.com/a")

    def test_an_edit_cannot_turn_into_a_duplicate(self):
        store.add({"company": "하늘", "role": "백엔드"})
        other = store.add({"company": "바다", "role": "백엔드"})
        with self.assertRaises(store.StoreError):
            store.update(other["id"], {"company": "하늘"})

    def test_afternoon_deadlines(self):
        for text, want in (("마감 2027년 1월 15일 오후 6시", "18:00"), ("접수 마감 2027.01.15 오전 12:00", "00:00"),
                           ("마감 2027-01-15 오후 11시 59분", "23:59"), ("~ 2027-01-15 18:00", "18:00")):
            self.assertEqual(plain._deadline(text)[1], want, text)

    def test_no_alert_after_todays_deadline_time(self):
        post = {"id": "a", "company": "가", "submitState": "none", "deadline": {"kind": "fixed", "date": "2026-12-24", "time": "17:00"}}
        self.assertEqual(alerts.due([post], date(2026, 12, 24), 3, "18:00"), [])
        self.assertEqual(len(alerts.due([post], date(2026, 12, 24), 3, "16:00")), 1)

    def test_submitted_copies_are_not_overwritten_or_repeated(self):
        rel = "02_applications/공고별_지원/하늘"
        for sub, text in (("a", "맞춤"), ("b", "기본")):
            (self.root / rel / sub).mkdir(parents=True)
            (self.root / rel / sub / "이력서.md").write_text(text, encoding="utf-8")
        files = {"resume": [f"{rel}/a/이력서.md", f"{rel}/b/이력서.md"]}
        for _ in range(2):
            versions.snapshot(rel, files, "부분", "2026-12-24")
        out = self.root / rel / "제출본/2026-12-24"
        self.assertEqual((out / "이력서.md").read_text(encoding="utf-8"), "맞춤")
        self.assertEqual((out / "이력서 (2).md").read_text(encoding="utf-8"), "기본")
        self.assertEqual((out / "제출정보.md").read_text(encoding="utf-8").count("| 이력서 |"), 2)

    def test_a_posting_without_a_folder_can_submit_base_files(self):
        base = self.root / "01_portfolio" / "마스터_이력서.md"
        base.parent.mkdir(parents=True)
        base.write_text("# 이력서\n내용", encoding="utf-8")
        got = versions.candidates("")
        self.assertEqual([b["name"] for b in got["bases"]], ["마스터_이력서.md"])
        out = versions.snapshot("", {"resume": [got["bases"][0]["path"]]}, "범용", "2026-12-24", name="하늘 ../백엔드")
        self.assertEqual(out["dir"], "02_applications/공고별_지원/하늘 백엔드/제출본/2026-12-24")

    def test_a_long_posting_says_how_long(self):
        with self.assertRaisesRegex(intake.IntakeError, "100,000자"):
            intake.fits("가" * 100_001)

    def test_a_link_must_look_like_an_address(self):
        for bad in ("그냥 글", "https://abc", "https://a b.com", "http://"):
            with self.assertRaises(store.StoreError, msg=bad):
                store.add({"company": "다", "role": "백엔드", "url": bad})
        self.assertTrue(store.add({"company": "라", "role": "백엔드", "url": "https://jobs.example.co.kr/a?b=1"}))

    def test_hwpx_can_be_uploaded(self):
        self.assertTrue(versions.upload("resume", "이력서.hwpx", "aGk="))

    def test_long_questions_do_not_share_a_key(self):
        head = "q" * 500
        self.assertNotEqual(essay._key({"key": head + "하나"}), essay._key({"key": head + "둘"}))


if __name__ == "__main__":
    unittest.main()
