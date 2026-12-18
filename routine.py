"""루틴(매일 반복하는 습관)을 읽고 쓴다.

    루틴/루틴.md
      ## 목록          체크할 습관 이름을 한 줄에 하나(불릿)
      ## 완료 기록      | 날짜 | 루틴 | 표 — 그 날 그 루틴을 했다는 표시. 행 하나 = 완료 하나(대시보드가 체크할 때 붙이고, 취소하면 지운다)

요일 구분 없이 매일 반복하는 습관만 다룬다.
"""
import re
import threading
from datetime import date, timedelta
from pathlib import Path

import edit
import vault

ROUTINE_DIR = vault.default_dir("루틴")
ROUTINE_FILE = (ROUTINE_DIR / "루틴.md") if ROUTINE_DIR else None
LOCK = threading.Lock()

TEMPLATE = """# 루틴

매일 체크하는 습관입니다. `목록`에 이름을 적고, `완료 기록`에는 그 날 한 루틴 이름을 한 줄씩 남깁니다(대시보드의 체크 버튼이 자동으로 씁니다. 표를 직접 고쳐도 됩니다).

## 목록

-

## 완료 기록

| 날짜 | 루틴 |
| --- | --- |
"""


class RoutineError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _clean(s, limit=40) -> str:
    return re.sub(r"\s+", " ", str(s)).strip()[:limit]


def _section(lines, title):
    """`## title` 다음 줄부터 다음 `##` 전까지의 (시작줄, 끝줄) 범위. 없으면 None."""
    start = None
    for i, line in enumerate(lines):
        if re.match(r"^##\s+.+", line):
            if start is not None:
                return start, i
            if re.match(rf"^##\s+{re.escape(title)}\s*$", line):
                start = i + 1
    return (start, len(lines)) if start is not None else None


def _names(lines):
    sec = _section(lines, "목록")
    if not sec:
        return []
    names, seen = [], set()
    for line in lines[sec[0]:sec[1]]:
        m = re.match(r"^\s*[-*]\s+(.+?)\s*$", line)
        if m and m.group(1) not in seen:
            seen.add(m.group(1))
            names.append(m.group(1))
    return names


def _log_rows(lines):
    sec = _section(lines, "완료 기록")
    if not sec:
        return []
    rows, in_table = [], False
    for i in range(*sec):
        line = lines[i]
        if not line.strip().startswith("|"):
            in_table = False
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if re.match(r"^:?-{2,}:?$", cells[0]):
            in_table = True
            continue
        if not in_table or len(cells) < 2:
            continue
        rows.append((i, cells[0], cells[1]))  # (줄 번호, 날짜, 루틴 이름)
    return rows


def _streak(dates: set) -> int:
    """오늘까지 이어진 연속 일수. 오늘 아직 안 했으면 어제까지로 센다(공부 연속일수와 같은 규칙)."""
    d = date.today()
    if d.isoformat() not in dates:
        d -= timedelta(days=1)
    n = 0
    while d.isoformat() in dates:
        n += 1
        d -= timedelta(days=1)
    return n


def ok() -> bool:
    return bool(ROUTINE_FILE)


def scan() -> dict:
    if not ROUTINE_FILE or not ROUTINE_FILE.is_file():
        return {"exists": False, "dir": str(ROUTINE_DIR) if ROUTINE_DIR else None}

    text = ROUTINE_FILE.read_text(encoding="utf-8")
    lines = text.splitlines()
    names = _names(lines)
    by_name = {}
    for _, d, name in _log_rows(lines):
        by_name.setdefault(name, set()).add(d)

    today = date.today().isoformat()
    routines = [{"name": n, "done": today in by_name.get(n, ()), "streak": _streak(by_name.get(n, set()))} for n in names]

    days = [(date.today() - timedelta(days=i)).isoformat() for i in range(7)]
    total = len(names) * len(days)
    done = sum(1 for n in names for d in days if d in by_name.get(n, ()))
    week_rate = round(done / total * 100) if total else 0

    return {
        "exists": True, "dir": str(ROUTINE_DIR), "today": today, "weekRate": week_rate,
        "routines": routines, "path": ROUTINE_FILE.relative_to(ROUTINE_DIR).as_posix(), "ref": vault.note_ref(ROUTINE_FILE),
    }


def _ensure_file():
    if not ROUTINE_DIR:
        raise RoutineError(404, "루틴 폴더를 찾지 못했습니다(옵시디언 볼트를 찾을 수 없습니다)")
    if not ROUTINE_FILE.is_file():
        ROUTINE_DIR.mkdir(parents=True, exist_ok=True)
        ROUTINE_FILE.write_text(TEMPLATE, encoding="utf-8")


def add_routine(name: str) -> dict:
    name = _clean(name)
    if not name:
        raise RoutineError(400, "루틴 이름을 입력해주세요")
    with LOCK:
        _ensure_file()
        original = ROUTINE_FILE.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        eol = "\r\n" if "\r\n" in original else "\n"
        if name in _names([l.rstrip("\r\n") for l in lines]):
            raise RoutineError(409, "이미 있는 루틴입니다")
        sec = _section([l.rstrip("\r\n") for l in lines], "목록")
        if sec is None:
            raise RoutineError(404, "‘목록’ 구역을 찾지 못했습니다")
        start, end = sec
        blank = next((i for i in range(start, end) if re.match(r"^\s*[-*]\s*$", lines[i].rstrip("\r\n"))), None)
        if blank is not None:
            lines[blank] = f"- {name}{eol}"
        else:
            at = start
            for i in range(start, end):
                if lines[i].strip():
                    at = i + 1
            lines.insert(at, f"- {name}{eol}")
        edit._write(original, lines, target=ROUTINE_FILE)
    return {"path": ROUTINE_FILE.relative_to(ROUTINE_DIR).as_posix(), "ref": vault.note_ref(ROUTINE_FILE)}


def remove_routine(name: str) -> str:
    name = _clean(name)
    with LOCK:
        if not ROUTINE_FILE or not ROUTINE_FILE.is_file():
            raise RoutineError(404, "루틴 파일을 찾지 못했습니다")
        original = ROUTINE_FILE.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        sec = _section([l.rstrip("\r\n") for l in lines], "목록")
        if sec is None:
            raise RoutineError(404, "‘목록’ 구역을 찾지 못했습니다")
        at = next((i for i in range(*sec) if re.match(r"^\s*[-*]\s+(.+?)\s*$", lines[i]) and re.match(r"^\s*[-*]\s+(.+?)\s*$", lines[i]).group(1) == name), None)
        if at is None:
            raise RoutineError(404, "그 루틴을 찾지 못했습니다(이미 지워졌을 수 있어요)")
        del lines[at]
        edit._write(original, lines, target=ROUTINE_FILE)
    return f"‘{name}’ 루틴을 지웠습니다"


def toggle(name: str, day: str, done: bool) -> str:
    name = _clean(name)
    with LOCK:
        if not ROUTINE_FILE or not ROUTINE_FILE.is_file():
            raise RoutineError(404, "루틴 파일을 찾지 못했습니다")
        original = ROUTINE_FILE.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        eol = "\r\n" if "\r\n" in original else "\n"
        rows = _log_rows([l.rstrip("\r\n") for l in lines])
        existing = next((r for r in rows if r[1] == day and r[2] == name), None)
        if done:
            if existing:
                return "이미 체크돼 있습니다"
            sec = _section([l.rstrip("\r\n") for l in lines], "완료 기록")
            if sec is None:
                raise RoutineError(404, "‘완료 기록’ 표를 찾지 못했습니다")
            lines.insert(sec[1], f"| {day} | {name} |{eol}")
        else:
            if not existing:
                return "이미 체크가 안 돼 있습니다"
            del lines[existing[0]]
        edit._write(original, lines, target=ROUTINE_FILE)
    return "완료로 표시했습니다" if done else "체크를 지웠습니다"
