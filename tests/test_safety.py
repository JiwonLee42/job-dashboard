import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import parse  # noqa: E402
import plain  # noqa: E402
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


if __name__ == "__main__":
    unittest.main()
