"""새 버전 확인: GitHub 의 최신 릴리스 번호만 읽는다. 내 자료는 보내지 않고, 실패하면 조용히 넘어간다."""
import json
import os
import re
import sys
import urllib.request

from version import VERSION

LATEST = "https://api.github.com/repos/JiwonLee42/job-dashboard/releases/latest"
PAGE = "https://github.com/JiwonLee42/job-dashboard/releases/latest"

_found = None  # 한 번 확인하면 앱을 끌 때까지 다시 묻지 않는다


def _number(v: str) -> tuple:
    return tuple(int(n) for n in re.findall(r"\d+", v)[:3])


def from_store() -> bool:
    """Microsoft Store 에서 설치한 앱. 업데이트는 Store 가 하므로 앱은 따로 받으라고 하지 않는다."""
    return "windowsapps" in sys.executable.lower()


def check_now() -> dict:
    """설정의 업데이트 확인 버튼. 전에 확인했어도 다시 묻는다."""
    global _found
    _found = None
    found = check()
    return {"current": VERSION, "latest": found.get("version"), "url": found.get("url"), "failed": _found is None}


def check() -> dict:
    global _found
    if from_store():
        return {}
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
