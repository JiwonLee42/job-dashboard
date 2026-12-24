import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import intake  # noqa: E402
import parse  # noqa: E402
import plain  # noqa: E402
import serve  # noqa: E402
import settings  # noqa: E402


class Safety(unittest.TestCase):
    def test_internal_addresses_are_refused(self):
        for url in ("http://127.0.0.1:1/", "http://100.64.0.1/", "file:///etc/passwd"):
            with self.assertRaises(plain.PlainError, msg=url):
                plain.fetch(url)

    def test_key_goes_only_where_the_address_says(self):
        for url in ("http://localhost.evil.example", "http://localhost@evil.example", "http://127.0.0.1.evil.example", "https://a@evil.example"):
            self.assertFalse(settings._valid_url(url), url)
        self.assertTrue(settings._valid_url("http://localhost:11434/v1"))

    def test_failed_is_not_passed(self):
        self.assertEqual(parse.submit_state("불합격"), "rejected")
        self.assertEqual(parse.submit_state("서류 합격 후 면접 탈락"), "rejected")
        self.assertEqual(parse.submit_state("합격자 발표 전 (제출 완료)"), "submitted")
        self.assertEqual(parse.submit_state("서류합격 (제출 완료)"), "passed")

    def test_only_real_dates(self):
        self.assertIsNone(parse.parse_deadline("13-40 25:99", 2026, 12))
        self.assertEqual(parse.parse_deadline("2026-12-23", 2026, 12)["date"], "2026-12-23")
        self.assertEqual(parse.parse_deadline("09-20 23:59", 2026, 9)["time"], "23:59")

    def test_analysis_opens_only_pasted_sites(self):
        self.assertEqual(intake._allowed_tools("공고 본문만"), ["WebSearch", "Skill"])
        self.assertIn("WebFetch(domain:jobs.example.com)", intake._allowed_tools("https://jobs.example.com/1 마감"))
        for tool in ("Read", "Write", "Edit", "WebFetch"):
            self.assertNotIn(tool, intake.ALLOWED_TOOLS)

    def test_analysis_skill_is_installed_but_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(parse, "ROOT", Path(tmp)):
            target = Path(tmp) / ".claude" / intake.SKILL
            intake.install_skill()
            self.assertIn("name: job-application-intake", target.read_text(encoding="utf-8"))
            target.write_text("내 스킬", encoding="utf-8")
            intake.install_skill()
            self.assertEqual(target.read_text(encoding="utf-8"), "내 스킬")

    def test_only_the_app_window_can_call_the_server(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        serve.TOKEN = "secret-token"

        def status(url, cookie="", data=None):
            headers = {"Cookie": cookie, "X-Dashboard": "1", "Content-Type": "application/json"}
            try:
                with urllib.request.urlopen(urllib.request.Request(base + url, data=data, headers=headers)) as r:
                    return r.status
            except urllib.error.HTTPError as e:
                return e.code

        try:
            self.assertEqual(status("/api/settings"), 403)
            self.assertEqual(status("/api/settings/save", data=b"{}"), 403)
            self.assertEqual(status("/doc?p=x"), 403)
            self.assertEqual(status("/api/settings", "cb_token=wrong"), 403)
            self.assertEqual(status("/api/settings", "cb_token=secret-token"), 200)
            jar = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
            with jar.open(base + "/?t=secret-token") as r:
                self.assertEqual(r.geturl(), base + "/")
            with jar.open(base + "/api/settings") as r:
                self.assertEqual(r.status, 200)
        finally:
            serve.TOKEN = ""
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
