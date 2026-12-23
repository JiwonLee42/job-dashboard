"""새 버전 확인: GitHub 의 최신 릴리스 번호만 읽는다. 내 자료는 보내지 않고, 실패하면 조용히 넘어간다."""
import json
import os
import re
import urllib.request

from version import VERSION

LATEST = "https://api.github.com/repos/JiwonLee42/job-dashboard/releases/latest"
PAGE = "https://github.com/JiwonLee42/job-dashboard/releases/latest"

_found = None  # 한 번 확인하면 앱을 끌 때까지 다시 묻지 않는다


def _number(v: str) -> tuple:
    return tuple(int(n) for n in re.findall(r"\d+", v)[:3])


def check() -> dict:
    global _found
    if _found is None:
        url = os.environ.get("JOB_DASHBOARD_RELEASES", LATEST)  # 테스트에서 바꾼다
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "job-dashboard"})
            with urllib.request.urlopen(req, timeout=5) as r:
                tag = str(json.load(r)["tag_name"])
        except (OSError, ValueError, KeyError, TypeError):
            return {}
        _found = {"version": tag.lstrip("v"), "url": PAGE} if _number(tag) > _number(VERSION) else {}
    return _found
