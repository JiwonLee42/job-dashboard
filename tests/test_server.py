"""화면이 부르는 주소들과 MCP 서버. 데모 자료의 임시 복사본에서만 돈다."""
import json
import subprocess
import sys
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import ROOT, demo_server  # noqa: E402

sys.path.insert(0, str(ROOT))


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ctx = demo_server()
        cls.url, cls.ws, cls.data = cls.ctx.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.ctx.__exit__(None, None, None)

    def call(self, path, body=None, headers=None):
        req = urllib.request.Request(self.url + path, data=None if body is None else json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json", "X-Dashboard": "1", **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def jobs(self):
        status, raw = self.call("/api/job")
        self.assertEqual(status, 200)
        return json.loads(raw)["postings"]

    def test_every_screen_loads(self):
        for p in ("/", "/api/job", "/api/settings", "/api/alerts", "/api/intake", "/api/plan", "/api/versions", "/api/bank", "/style.css", "/desk.css", "/js/job.js"):
            self.assertEqual(self.call(p)[0], 200, p)

    def test_add_then_remove_posting(self):
        before = len(self.jobs())
        status, raw = self.call("/api/posting/add", {"company": "테스트상사", "role": "개발", "deadline_date": "2099-01-31"})
        self.assertEqual(status, 200, raw)
        new = [p for p in self.jobs() if p["company"] == "테스트상사"]
        self.assertEqual(len(new), 1)
        self.assertEqual(new[0]["deadline"]["date"], "2099-01-31")
        self.assertNotEqual(self.call("/api/posting/add", {"company": "테스트상사", "role": "개발"})[0], 200, "같은 공고가 두 번 등록됨")
        self.assertEqual(self.call("/api/posting/remove", {"id": new[0]["id"]})[0], 200)
        self.assertEqual(len(self.jobs()), before)

    def test_bad_input_is_refused_not_crashed(self):
        for body in ({"company": "", "role": ""}, {"company": "가", "role": "나", "deadline_date": "내일"}):
            status, _ = self.call("/api/posting/add", body)
            self.assertTrue(400 <= status < 500, (body, status))

    def test_other_sites_cannot_call(self):
        self.assertEqual(self.call("/api/posting/add", {"company": "x", "role": "y"}, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.call("/api/posting/add", {"company": "x", "role": "y"}, {"X-Dashboard": ""})[0], 403)
        self.assertEqual(self.call("/api/job", headers={"Host": "evil.example"})[0], 421)

    def test_files_outside_workspace_are_blocked(self):
        for p in ("/doc?path=../../../../etc/passwd", "/api/docs/file?path=/etc/passwd", "/../serve.py", "/%2e%2e/serve.py"):
            status, raw = self.call(p)
            self.assertNotEqual(status, 200, p)
            self.assertNotIn(b"root:", raw)

    def test_state_changes(self):
        self.call("/api/posting/add", {"company": "상태상사", "role": "개발", "deadline_date": "2099-01-31"})
        pid = next(p["id"] for p in self.jobs() if p["company"] == "상태상사")
        import store
        for state in ("submitted", "passed", "rejected", "undo"):
            status, raw = self.call("/api/status", {"id": pid, "action": state})
            self.assertEqual(status, 200, (state, raw))
        self.assertEqual(self.call("/api/posting/remove", {"id": pid})[0], 200)

    def test_document_version_save_and_restore(self):
        doc = next(f for f in sorted(self.ws.rglob("*.md")) if "이력서" in f.name)
        rel, original = doc.relative_to(self.ws).as_posix(), doc.read_text(encoding="utf-8")
        self.assertEqual(self.call("/api/versions/save", {"doc": rel, "note": "처음"})[0], 200)
        hist = json.loads(self.call("/api/versions/history?doc=" + urllib.parse.quote(rel))[1])
        first = hist["items"][0]["file"]
        doc.write_text(original + "\n고친 줄\n", encoding="utf-8")
        status, raw = self.call("/api/versions/restore", {"doc": rel, "file": first})
        self.assertEqual(status, 200, raw)
        self.assertEqual(doc.read_text(encoding="utf-8"), original)

    def test_api_key_never_comes_back(self):
        secret = "test-key-not-real-1234567890"
        status, raw = self.call("/api/settings/save", {"provider": "api", "api": {"preset": "openai", "key": secret}})
        self.assertEqual(status, 200, raw)
        self.assertNotIn(secret.encode(), raw)
        self.assertNotIn(secret.encode(), self.call("/api/settings")[1])
        if sys.platform != "win32":
            self.assertEqual((self.data / "settings.json").stat().st_mode & 0o777, 0o600)

    def test_huge_or_broken_body_is_refused(self):
        req = urllib.request.Request(self.url + "/api/posting/add", data=b"{not json", headers={"Content-Type": "application/json", "X-Dashboard": "1"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(cm.exception.code, 400)
        cm.exception.close()

    def test_broken_save_file_is_kept(self):
        self.call("/api/posting/add", {"company": "보존상사", "role": "개발"})
        f = self.data / "postings.json"
        good = f.read_bytes()
        broken = good[:-5]
        f.write_bytes(broken)
        try:
            status, raw = self.call("/api/posting/add", {"company": "새상사", "role": "개발"})
            self.assertEqual(status, 500)
            self.assertIn("저장을 멈췄어요", raw.decode())
            self.assertEqual(f.read_bytes(), broken, "깨진 파일을 덮어씀")
            self.assertEqual(f.with_suffix(".broken").read_bytes(), broken)
            data = json.loads(self.call("/api/job")[1])
            self.assertIn("저장을 멈췄어요", data["notice"])
            self.assertTrue(data["postings"], "md 공고까지 안 보임")
        finally:
            f.write_bytes(good)
        self.assertEqual(json.loads(self.call("/api/job")[1])["notice"], "")


class Mcp(unittest.TestCase):
    def test_tools_work_over_stdio(self):
        with demo_server() as (_, ws, data):
            msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
                    {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
                    {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "add_posting", "arguments": {"company": "엠씨피", "role": "개발"}}},
                    {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "list_postings", "arguments": {}}}]
            out = subprocess.run(
                [sys.executable, str(ROOT / "mcp_server.py"), "--md", str(ws / "00_마스터_현황" / "대시보드.md"), "--root", str(ws), "--data-dir", str(data)],
                input="".join(json.dumps(m, ensure_ascii=False) + "\n" for m in msgs), capture_output=True, text=True, encoding="utf-8", timeout=30)
            res = {r["id"]: r["result"] for r in map(json.loads, out.stdout.splitlines())}
            self.assertIn("add_posting", [t["name"] for t in res[2]["tools"]])
            self.assertFalse(res[3].get("isError"), res[3])
            self.assertIn("엠씨피", res[4]["content"][0]["text"])

    def test_installed_app_registers_itself(self):
        import settings
        with mock.patch.object(sys, "frozen", True, create=True), mock.patch.object(sys, "executable", "/Applications/job-dashboard.app/Contents/MacOS/job-dashboard"):
            cmd = settings.mcp_command()
        self.assertIn("job-dashboard --mcp --md", cmd)
        self.assertNotIn("mcp_server.py", cmd)


if __name__ == "__main__":
    unittest.main()
