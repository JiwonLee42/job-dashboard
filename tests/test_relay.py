"""무료 분석 중계: 가짜 서버를 띄워 확인한다. 인터넷에 나가지 않는다."""
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import edit  # noqa: E402
import intake  # noqa: E402
import relay  # noqa: E402
import settings  # noqa: E402

TEXT = "[테스트랩스] 서버 개발자 채용\n주요 업무는 주문 서버를 만드는 일입니다. 접수 마감: 2099년 12월 31일 18:00"


class Fake(BaseHTTPRequestHandler):
    reply = (200, {})
    seen = []

    def do_POST(self):
        Fake.seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        status, body = Fake.reply
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class RelayTest(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.tmp = tempfile.TemporaryDirectory()
        Fake.seen = []
        self.patches = [
            mock.patch.object(edit, "DATA_DIR", Path(self.tmp.name)),
            mock.patch.object(settings, "load", lambda: {"provider": "free"}),
            mock.patch.dict(os.environ, {"CAREERBOARD_RELAY": f"http://127.0.0.1:{self.server.server_port}"}),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def test_uses_relay_fields_and_count(self):
        Fake.reply = (200, {"ok": True, "left": 2, "fields": {"company": "바다랩", "role": "백엔드", "deadline_date": None}})
        out = relay.parse(TEXT)
        self.assertEqual((out["company"], out["role"], out["left"]), ("바다랩", "백엔드", 2))
        self.assertEqual(out["deadline_date"], "2099-12-31")  # 서버가 비워 보내면 규칙으로 읽은 값을 둔다
        self.assertEqual(sorted(Fake.seen[0]), ["id", "text"])

    def test_limit_message_keeps_rule_result(self):
        Fake.reply = (429, {"ok": False, "error": "오늘 무료 분석 3번을 다 썼어요"})
        out = relay.parse(TEXT)
        self.assertIn("3번", out["notice"])
        self.assertEqual(out["company"], "테스트랩스")

    def test_no_ai_choice_sends_nothing(self):
        with mock.patch.object(settings, "load", lambda: {"provider": "none"}):
            relay.parse(TEXT)
            self.assertEqual(relay.state(), {"free": False})
        self.assertEqual(Fake.seen, [])

    def test_off_without_address(self):
        with mock.patch.dict(os.environ, {"CAREERBOARD_RELAY": ""}):
            self.assertNotIn("left", relay.parse(TEXT))
        self.assertEqual(Fake.seen, [])


if __name__ == "__main__":
    unittest.main()
