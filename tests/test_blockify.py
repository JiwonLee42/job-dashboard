import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import blockify  # noqa: E402
import blocks  # noqa: E402


class BlockifyTest(unittest.TestCase):
    def test_원문에_없는_문장은_버린다(self):
        source = "# 프로젝트\n- 캐시를 적용해 응답 시간을 줄였습니다"
        reply = json.dumps({"blocks": [{"kind": "경험", "project": "식단", "title": "캐시", "text": "캐시를 적용해 응답 시간을 줄였습니다\n매출을 두 배로 늘렸습니다"}]}, ensure_ascii=False)
        self.assertEqual(blockify.parse(reply, source), [(["경험", "식단", "캐시"], "캐시를 적용해 응답 시간을 줄였습니다")])

    def test_만든_문서를_블록으로_읽는다(self):
        items = [(["경험", "식단", "캐시"], "캐시를 적용했습니다"), (["문단", "", "소개"], "서버 개발자입니다")]
        text = blockify.render("이력서", items)
        _, found = blocks._blocks_in_section("이력서 블록", text.split("## 이력서 블록", 1)[1])
        self.assertEqual([(list(m), t) for m, t in found], [(m, t) for m, t in items])

    def test_JSON_이_아니면_빈_목록(self):
        self.assertEqual(blockify.parse("죄송해요"), [])


if __name__ == "__main__":
    unittest.main()
