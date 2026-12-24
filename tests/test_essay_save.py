"""자소서 저장은 넘치는 글을 조용히 자르지 않는다: 그대로 저장하거나, 이유를 말하고 저장하지 않는다."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import essay  # noqa: E402


class SaveNeverCuts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.object(essay.edit, "DATA_DIR", Path(tmp.name))
        patch.start()
        self.addCleanup(patch.stop)

    def saved(self):
        return essay.get({"key": "q:a"})

    def test_many_and_long_questions_are_kept_whole(self):
        questions = [f"{i} " + "가" * 900 for i in range(20)]
        essay.save({"key": "q:a", "questions": questions})
        self.assertEqual(self.saved()["questions"], questions)

    def test_over_the_limit_is_refused_and_keeps_the_old_save(self):
        essay.save({"key": "q:a", "questions": ["지원 동기"]})
        for body in ({"questions": ["문항"] * (essay.MAX_QUESTIONS + 1)},
                     {"questions": ["가" * (essay.MAX_QUESTION + 1)]},
                     {"ids": ["a"], "texts": {"a": "가" * (essay.MAX_TEXT + 1)}},
                     {"ids": ["a"] * (essay.MAX_PICKED + 1)}):
            with self.assertRaises(essay.EssayError) as caught:
                essay.save({"key": "q:a", **body})
            self.assertEqual(caught.exception.status, 400)
        self.assertEqual(self.saved()["questions"], ["지원 동기"])
        self.assertIsNone(self.saved()["ids"])


if __name__ == "__main__":
    unittest.main()
