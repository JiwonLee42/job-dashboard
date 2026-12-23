"""링크와 본문에서 회사, 직무, 마감일 읽기. 사이트 모양을 흉내 낸 예시라 인터넷이 필요 없다."""
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import plain  # noqa: E402

URL = "https://example.com/jobs/1"


def read(html):
    with mock.patch.object(plain, "fetch", return_value=html):
        return plain.parse(URL)


class Links(unittest.TestCase):
    def test_structured_data(self):  # 잡코리아
        r = read('<script type="application/ld+json">{"@type":"JobPosting","title":"백엔드 개발자","hiringOrganization":{"name":"가나소프트"},"validThrough":"2027-02-19T23:59"}</script>')
        self.assertEqual((r["company"], r["role"], r["deadline_date"], r["deadline_time"]), ("가나소프트", "백엔드 개발자", "2027-02-19", "23:59"))

    def test_midnight_means_no_time(self):  # 원티드
        r = read('<script type="application/ld+json">{"@type":"JobPosting","title":"개발자","hiringOrganization":{"name":"가나"},"validThrough":"2027-01-08T00:00:00"}</script>')
        self.assertEqual((r["deadline_date"], r["deadline_time"]), ("2027-01-08", None))

    def test_saramin_description_beats_guessing(self):
        r = read('<meta property="og:title" content="[(주)가나] 부문별 채용(D-8) - 사람인">'
                 '<meta name="description" content="(주)가나, 부문별 채용, 마감일:2026-12-31, 홈페이지:x">'
                 '<body>~ 2027.12.31 까지 보관</body>')
        self.assertEqual((r["company"], r["role"], r["deadline_date"]), ("(주)가나", "부문별 채용", "2026-12-31"))

    def test_jumpit_embedded_data(self):
        r = read('<meta property="og:title" content="점핏 | JAVA개발자">'
                 '<script>self.__next_f.push([1,"{\\"companyName\\":\\"인젠트\\",\\"closedAt\\":\\"2027-01-21 23:59:59\\"}"])</script> 채용 시 마감')
        self.assertEqual((r["company"], r["role"], r["deadline_date"], r["deadline_time"], r["rolling"]),
                         ("인젠트", "JAVA개발자", "2027-01-21", "23:59", False))


class Text(unittest.TestCase):
    def test_pasted_posting(self):
        r = plain.parse("[노을소프트] 백엔드 개발자(신입) 채용\n접수 마감: 2099년 12월 31일 18:00")
        self.assertEqual((r["company"], r["deadline_date"], r["deadline_time"]), ("노을소프트", "2099-12-31", "18:00"))

    def test_always_open(self):
        r = plain.parse("[가나] 개발자\n상시채용")
        self.assertIsNone(r["deadline_date"])
        self.assertTrue(r["rolling"])

    def test_internal_address_is_refused(self):
        for u in ("http://127.0.0.1/", "http://192.168.0.1/", "file:///etc/passwd"):
            with self.assertRaises(plain.PlainError):
                plain.page(u)


if __name__ == "__main__":
    unittest.main()
