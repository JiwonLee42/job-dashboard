"""무료 분석: AI를 연결하지 않은 사람의 공고를 하루 몇 번 중계 서버가 대신 읽어 준다.

서버 주소(URL)가 비어 있으면 꺼져 있고 화면에도 나오지 않는다. 보내는 것은 공고 본문과
이 설치를 구분하는 임의 번호뿐이다. 실패하면 규칙으로 읽은 값을 그대로 쓴다.
"""
import json
import os
import urllib.error
import urllib.request
import uuid

import edit
import intake
import plain
import settings

URL = "https://careerboard-relay.careerboard-app.workers.dev"  # 무료 분석 중계 서버


def url() -> str:
    return os.environ.get("CAREERBOARD_RELAY", URL).rstrip("/")


def enabled() -> bool:
    return bool(url())


def _install_id() -> str:
    f = edit.DATA_DIR / "relay_id"
    if f.is_file():
        return f.read_text(encoding="utf-8").strip()
    new = str(uuid.uuid4())
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(new, encoding="utf-8")
    return new


def _post(path: str, payload: dict, timeout: int) -> dict:
    req = urllib.request.Request(url() + path, method="POST",
                                 data=json.dumps({"id": _install_id(), **payload}).encode(),
                                 headers={"Content-Type": "application/json", "User-Agent": "CareerBoard"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.load(res)
    except urllib.error.HTTPError as exc:  # 한도를 넘으면 안내 문장이 함께 온다
        try:
            return json.load(exc)
        except ValueError:
            return {}
    except (OSError, ValueError):
        return {}


def _free_user() -> bool:
    """기본 제공을 골랐거나, 고른 AI가 연결되지 않은 사람. AI 없이를 고르면 서버에 보내지 않는다."""
    return enabled() and (settings.load()["provider"] == "free" or not intake.provider()["connected"])


def left() -> dict:
    """설정 화면의 남은 횟수."""
    return {"left": _post("/left", {}, 5).get("left") if enabled() else None}


def state() -> dict:
    """화면의 안내용. 남은 횟수는 서버가 센 값이고, 물어보지 못하면 비워 둔다."""
    if not _free_user():
        return {"free": False}
    return {"free": True, **left()}


LISTS = ("duties", "qualifications", "preferred", "questions", "expected_questions")  # 규칙으로는 못 읽는 항목


def parse(text: str) -> dict:
    out = plain.parse(text)
    if not _free_user():
        return out
    body = plain._text(plain.fetch(out["url"])) if out["url"] else text.strip()
    if len(body) < 30:
        return out
    got = _post("/extract", {"text": body[:14000]}, 75)  # 분석 서버가 읽는 길이까지만 보낸다
    if not got.get("ok"):
        out["notice"] = got.get("error") or "무료 분석에 연결하지 못했어요. 읽은 값을 확인해 주세요"
        return out
    out.update({k: v for k, v in got.get("fields", {}).items() if (k in out or k in LISTS) and v not in (None, "", [])})
    out["found"] = {k: bool(out[k]) for k in ("company", "role", "deadline_date")}
    out["left"] = got.get("left")
    return out
