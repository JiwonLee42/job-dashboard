"""마감 알림: 마감이 가까운데 아직 안 낸 공고를 macOS 알림으로 알려 준다. 실행 프로그램이 켜져 있는 동안 돈다.

알림은 앱 이름과 아이콘으로 뜨도록 macOS 의 UserNotifications 를 직접 부른다(추가 설치 없음).
같은 공고는 하루에 한 번만 알린다. 브라우저에서 서버만 띄우면 알림은 보내지 않는다.
"""
import json
import threading
from datetime import date, datetime

import edit
import parse

DAYS_CHOICES = (0, 1, 3, 7)
DONE_WORDS = ("제출 완료", "서류 합격", "서류합격", "탈락", "보류", "제외")
CHECK_EVERY = 30 * 60

_send = None  # 실행 프로그램(app.py)이 시작할 때 넣는다
_wake = threading.Event()


class AlertError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _read(name: str) -> dict:
    try:
        return json.loads((edit.DATA_DIR / name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write(name: str, data: dict):
    edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
    (edit.DATA_DIR / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def options() -> dict:
    d = _read("alerts.json")
    days = d.get("days") if d.get("days") in DAYS_CHOICES else 3
    return {"on": d.get("on", True) is not False, "days": days, "available": _send is not None}


def save(body: dict) -> dict:
    cur = options()
    on = bool(body.get("on", cur["on"]))
    days = body.get("days", cur["days"])
    if days not in DAYS_CHOICES:
        raise AlertError(400, "알 수 없는 알림 시점이에요")
    _write("alerts.json", {"on": on, "days": days})
    _wake.set()
    return options()


def due(postings: list, today: date, days: int, now: str = "") -> list:
    """[(남은 날, 회사, 시각, id)] 마감이 가까운 순."""
    out = []
    for p in postings:
        d = p.get("deadline") or {}
        if d.get("kind") != "fixed" or not d.get("date") or d.get("long"):  # 날짜 없는 공고의 12/31 은 알리지 않는다
            continue
        if p.get("submitState") == "submitted" or any(w in (p.get("submit") or "") for w in DONE_WORDS):
            continue
        try:
            left = (date.fromisoformat(d["date"]) - today).days
        except ValueError:
            continue
        if left == 0 and now and d.get("time") and d["time"] < now:  # 오늘 마감 시각이 이미 지났다
            continue
        if 0 <= left <= days:
            out.append((left, p.get("company") or "", d.get("time") or "", p.get("id") or p.get("company")))
    return sorted(out, key=lambda x: (x[0], x[2] or "99:99"))


def message(items: list) -> tuple:
    def line(x):
        left, company, at, _ = x
        return f"{company} {'오늘' if left == 0 else f'D-{left}'}{' ' + at if at else ''}"
    body = ", ".join(line(x) for x in items[:3]) + (f" 외 {len(items) - 3}건" if len(items) > 3 else "")
    return f"마감이 가까운 공고 {len(items)}건", body


def check():
    opt = options()
    if not opt["on"] or _send is None:
        return
    today = date.today()
    items = due(parse.build()["postings"], today, opt["days"], datetime.now().strftime("%H:%M"))
    sent = _read("alerts-sent.json")
    seen = set(sent.get("keys", [])) if sent.get("day") == today.isoformat() else set()
    fresh = [x for x in items if f"{x[3]}|{x[0]}" not in seen]
    if fresh and _send(*message(fresh)):
        _write("alerts-sent.json", {"day": today.isoformat(), "keys": sorted(seen | {f"{x[3]}|{x[0]}" for x in fresh})})


def test(_body: dict) -> dict:
    if _send is None:
        raise AlertError(409, "알림은 실행 프로그램에서만 보낼 수 있어요")
    if not _send("마감 알림 테스트", "이 알림이 보이면 설정이 끝난 거예요"):
        raise AlertError(409, "알림을 보내지 못했어요. 시스템 설정 → 알림에서 이 앱을 허용해 주세요")
    return {"ok": True}


def start(send):
    global _send
    _send = send

    def loop():
        while True:
            _wake.wait(5)  # 서버가 문서 경로를 잡을 때까지 잠깐 기다린다
            _wake.clear()
            try:
                check()
            except Exception as exc:  # 알림 때문에 앱이 멈추면 안 된다
                print(f"마감 알림 확인 실패: {exc}")
            _wake.wait(CHECK_EVERY)

    threading.Thread(target=loop, daemon=True).start()
