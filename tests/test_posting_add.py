"""분석한 업무·자격·문항은 공고를 등록할 때 함께 저장된다."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import essay  # noqa: E402
import serve  # noqa: E402
import store  # noqa: E402


class AddKeepsAnalysis(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.object(essay.edit, "DATA_DIR", Path(tmp.name))
        patch.start()
        self.addCleanup(patch.stop)

    def test_lists_and_questions_are_saved(self):
        p = serve._add_posting({"company": "하늘", "role": "백엔드", "duties": ["서버 개발"], "qualifications": ["Java"],
                                "questions": ["지원 동기"], "expected_questions": "목록이 아니면 버린다"})
        shown = store.as_posting(store.load()[0])
        self.assertEqual((shown["duties"], shown["qualifications"], shown["expected_questions"]), (["서버 개발"], ["Java"], []))
        self.assertEqual(essay.get({"key": f"q:{p['id']}"})["questions"], ["지원 동기"])


if __name__ == "__main__":
    unittest.main()
