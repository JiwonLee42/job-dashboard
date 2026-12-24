import tempfile
import unittest
from pathlib import Path
from unittest import mock

import harness  # noqa: F401  (저장소 루트를 import 경로에 넣는다)
import intake
import parse


class Report(unittest.TestCase):
    def test_questions_split_and_document_names_hidden(self):
        job = {"result": "Fit은 87점이에요\n- `직무분석.md`\n```questions\n[{\"q\": \"취득일이 애매해요\", \"options\": [\"2025.07\"]}]\n```"}
        intake._finish_report(job)
        self.assertEqual(job["result"], "Fit은 87점이에요")
        self.assertEqual(job["questions"], [{"q": "취득일이 애매해요", "type": "text", "options": ["2025.07"]}])

    def test_broken_block_is_dropped(self):
        job = {"result": "끝\n```questions\nnot json\n```"}
        intake._finish_report(job)
        self.assertEqual((job["result"], job["questions"]), ("끝", []))

    def test_edge_blocks(self):
        items = '[{"q": "언제", "type": "month"}, {"q": "언제"}, {"q": "보기 없음", "type": "choice"}, {"q": 3}, "x", {"q": "이상", "type": "file"}]'
        job = {"result": f"```questions\n{items}\n```\n```questions\n[{{\"q\": \"잘린"}
        intake._finish_report(job)
        self.assertEqual([(q["q"], q["type"]) for q in job["questions"]], [("언제", "month"), ("보기 없음", "text"), ("이상", "text")])
        self.assertEqual(job["result"], "분석을 마쳤어요")

    def test_unanswered_questions_stay_until_saved(self):
        job = {"id": "p", "status": "done", "questions": [{"q": "a"}], "log": []}
        with mock.patch.dict(intake._jobs, {"p": job}, clear=True):
            self.assertEqual(intake.state()["pending"]["id"], "p")
            job["answered"] = True
            self.assertIsNone(intake.state()["pending"])

    def test_answers_saved_in_the_written_folder(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(parse, "ROOT", Path(tmp)):
            job = {"questions": [{"q": "근무지가 애매해요", "options": []}, {"q": "글자 수", "options": []}]}
            intake._note_folder(job, {"name": "Write", "input": {"file_path": f"{tmp}/02_applications/공고별_지원/회사_개발/직무분석.md"}})
            (Path(tmp) / "02_applications/공고별_지원/회사_개발").mkdir(parents=True)
            with mock.patch.dict(intake._jobs, {"a": job}):
                self.assertEqual(intake.answers({"id": "a", "answers": ["서울\n종로", ""]}), {"saved": 1})
                with self.assertRaises(intake.IntakeError):
                    intake.answers({"id": "a", "answers": ["", ""]})
            saved = (Path(tmp) / "02_applications/공고별_지원/회사_개발/확인한_정보.md").read_text(encoding="utf-8")
            self.assertIn("- 근무지가 애매해요\n  - 서울 종로", saved)
            self.assertNotIn("글자 수", saved)


class Revise(unittest.TestCase):
    def test_only_a_posting_folder_can_be_revised(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(parse, "ROOT", Path(tmp)):
            (Path(tmp) / "02_applications/공고별_지원/회사_개발").mkdir(parents=True)
            for bad in ("..", "02_applications/공고별_지원/..", "02_applications/공고별_지원/없음", "01_portfolio"):
                with self.assertRaises(intake.IntakeError) as e:
                    intake.start({"revise": bad, "text": "고쳐 주세요"})
                self.assertEqual(e.exception.status, 404, bad)


if __name__ == "__main__":
    unittest.main()
