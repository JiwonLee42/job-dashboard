"""같은 날 다시 낸 맞춤 정도, 기본본 고르기, 상시모집으로 바꾸기."""
import base64
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import edit  # noqa: E402
import parse  # noqa: E402
import store  # noqa: E402
import versions  # noqa: E402


class VersionsFix(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "vault"
        self.root.mkdir()
        for target, name, value in ((parse, "ROOT", self.root), (edit, "DATA_DIR", Path(tmp.name) / "data")):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def upload(self, name, text):
        return versions.upload("resume", name, base64.b64encode(text.encode()).decode())

    def test_resubmitting_the_same_day_keeps_the_last_tailoring(self):
        folder = self.root / "02_applications/공고별_지원/하늘"
        folder.mkdir(parents=True)
        (folder / "이력서.md").write_text("# 이력서\n내용", encoding="utf-8")
        rel = "02_applications/공고별_지원/하늘"
        for tailor in ("범용", "완전"):
            versions.snapshot(rel, {"resume": [f"{rel}/이력서.md"]}, tailor, "2026-12-24")
        text = (folder / "제출본/2026-12-24/제출정보.md").read_text(encoding="utf-8")
        self.assertEqual(text.count("맞춤 정도"), 1)
        self.assertEqual({s["tailor"] for s in versions._snapshots()}, {"완전"})

    def test_a_touched_old_file_does_not_become_the_base(self):
        self.upload("a.txt", "old")
        self.upload("b.pdf", "new")
        old = self.root / "01_portfolio/마스터_이력서.txt"
        os.utime(old, (4e9, 4e9))
        self.assertEqual([p.suffix for p in versions._base_paths()], [".pdf"])

    def test_restoring_another_format_makes_it_the_base(self):
        self.upload("a.txt", "old")
        self.upload("b.pdf", "new")
        file = next(i["file"] for i in versions._hist_index(self.root / "01_portfolio/마스터_이력서.pdf") if i["file"].endswith(".txt"))
        versions.restore("01_portfolio/마스터_이력서.pdf", file)
        self.assertEqual([p.suffix for p in versions._base_paths()], [".txt"])

    def test_missing_pick_falls_back_to_the_latest_file(self):
        self.upload("a.txt", "old")
        self.upload("b.pdf", "new")
        (self.root / "01_portfolio/마스터_이력서.pdf").unlink()
        self.assertEqual([p.suffix for p in versions._base_paths()], [".txt"])

    def test_switching_to_rolling_clears_the_deadline(self):
        p = store.add({"company": "하늘", "role": "백엔드", "deadline_date": "2026-12-30", "deadline_time": "18:00"})
        store.update(p["id"], {"rolling": True})
        self.assertEqual(store.as_posting(store.load()[0])["deadline"]["kind"], "rolling")


if __name__ == "__main__":
    unittest.main()
