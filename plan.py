"""위클리·먼슬리 계획 폴더(위클리먼슬리계획)를 읽고, 할 일 추가·삭제·체크와 새 계획 만들기를 처리한다.

폴더 구조
  위클리먼슬리계획/README.md            형식 안내
  위클리먼슬리계획/_templates/          손으로 복사해 쓰는 빈 양식
  위클리먼슬리계획/weekly/2026-W39.md   주간 계획 (ISO 주차, 월요일 시작)
  위클리먼슬리계획/monthly/2026-09.md   월간 계획
  위클리먼슬리계획/기한없음.md          날짜가 없는 할 일 (분류 · 할 일 · 완료 · 비고)

표는 헤더 이름으로 열을 찾으므로 열 순서를 바꾸거나 열을 더해도 된다.
  주간 `할 일` 표  : 요일(월~일 또는 09-22) · 분류 · 할 일 · 완료(✓).  요일이 빈 줄은 ‘기한 없음’으로 본다.
  월간 `주차별` 표 : 주차 · 기간 · 목표 · 완료      월간 `주요 일정` : 날짜 · 일정 · 분류
`- [ ]` 목표 체크리스트, `## 회고` 목록도 읽는다.

쓰기는 모두 edit._write 를 거친다(쓰기 전 백업, 임시 파일 후 통째로 교체). 화면이 본 상태와 파일이 다르면 쓰지 않는다.
"""
import json
import re
from datetime import date, timedelta
from pathlib import Path

import edit
import parse
import vault

PLAN_DIR = vault.find_dir(("계획", "위클리먼슬리계획"), ("위클리먼슬리계획",))
BACKLOG = "기한없음.md"

WEEKDAYS = {"월": 0, "화": 1, "수": 2, "목": 3, "금": 4, "토": 5, "일": 6,
            "mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
DONE_MARKS = {"✓", "✔", "✅", "☑", "x", "o", "v", "완료", "done", "ㅇ", "true"}
WEEK_RE = re.compile(r"^(\d{4})-[Ww](\d{1,2})$")  # W 필수: 2026-09 는 월간 파일이다
MONTH_RE = re.compile(r"^(\d{4})-(\d{2})$")

WEEKLY_TEMPLATE = """# {key} 주간 계획

> 기간: {start} ~ {end}
> 요일 칸에는 월~일(또는 `09-22`), 분류에는 공부·취준·운동·생활 등을 적고, 끝내면 완료 칸에 ✓ 를 넣으세요. 줄이 모자라면 복사해서 늘리면 됩니다.

## 이번 주 목표
- [ ]
- [ ]

## 할 일
| 요일 | 분류 | 할 일 | 완료 |
| --- | --- | --- | --- |
{rows}
## 회고
- 잘한 점:
- 아쉬운 점:
- 다음 주에 할 것:
"""

MONTHLY_TEMPLATE = """# {key} 월간 계획

> 목표는 체크리스트로, 주차별 계획은 표에 한 줄씩 적으세요. 주요 일정 표의 날짜는 캘린더에도 나옵니다.

## 이번 달 목표
- [ ]
- [ ]

## 주차별 계획
| 주차 | 기간 | 목표 | 완료 |
| --- | --- | --- | --- |
{rows}
## 주요 일정
| 날짜 | 일정 | 분류 |
| --- | --- | --- |
|  |  |  |

## 회고
-
"""

BACKLOG_TEMPLATE = """# 기한 없음

> 날짜를 정하지 않은 할 일입니다. 날짜가 정해지면 주간 계획으로 옮기거나 대시보드에서 다시 추가하세요.

## 할 일
| 분류 | 할 일 | 완료 | 비고 |
| --- | --- | --- | --- |
"""


class PlanError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# ---------- 표·체크리스트 읽기 ----------

def _tables(text: str):
    """문서의 표 목록. 각 표: {heading, header, header_line, sep_line, rows:[(줄 번호, 셀 목록)]}. 셀은 앞뒤 공백을 뗀 원문."""
    out, heading, cur = [], "", None
    for i, line in enumerate(text.splitlines()):
        m = re.match(r"^#{1,6}\s+(.*\S)\s*$", line)
        if m:
            heading, cur = m.group(1), None
            continue
        body = line.strip()
        if not body.startswith("|"):
            cur = None
            continue
        cells = [c.strip() for c in edit._split(body)[1:-1]]
        if cur is None:
            cur = {"heading": heading, "header": cells, "header_line": i, "sep_line": None, "rows": []}
            out.append(cur)
        elif cur["sep_line"] is None:
            if all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
                cur["sep_line"] = i
        else:
            cur["rows"].append((i, cells))
    return [t for t in out if t["sep_line"] is not None]


def _col(header, *names):
    for i, h in enumerate(header):
        hc = parse.clean(h)
        if any(n in hc for n in names):
            return i
    return None


def _cell(cells, i):
    return parse.clean(cells[i]) if i is not None and i < len(cells) else ""


def is_done(cell: str) -> bool:
    c = parse.clean(cell).lower().strip()
    return c in DONE_MARKS or c.startswith(("✓", "✔", "✅"))


DOING_MARKS = {"진행", "진행중", "진행 중", "doing", "wip", "▶", "△"}
STATUS_CELL = {"todo": "", "doing": "진행", "done": "✓"}


def status_of(cell: str) -> str:
    """완료 칸 하나를 할 일(todo) · 진행 중(doing) · 완료(done) 셋 중 하나로 읽는다."""
    if is_done(cell):
        return "done"
    return "doing" if parse.clean(cell).lower().strip() in DOING_MARKS else "todo"


def _task_table(text: str):
    for t in _tables(text):
        ti = _col(t["header"], "할 일", "할일", "내용")
        if ti is not None:
            cols = {
                "day": _col(t["header"], "요일", "날짜"), "cat": _col(t["header"], "분류", "카테고리"), "task": ti,
                "done": _col(t["header"], "완료", "체크", "상태"), "note": _col(t["header"], "비고", "메모"),
            }
            return t, cols
    return None, None


def _goals(text: str):
    """`- [ ] 목표` / `- [x] 목표` 체크리스트 (`목표` 제목 아래). 비어 있는 줄은 무시."""
    out, in_goal = [], False
    for line in text.splitlines():
        m = re.match(r"^#{1,6}\s+(.*\S)\s*$", line)
        if m:
            in_goal = "목표" in m.group(1)
            continue
        c = re.match(r"^\s*[-*]\s+\[([ xX])\]\s+(.*\S)\s*$", line)
        if in_goal and c:
            out.append({"text": parse.clean(c.group(2)), "done": c.group(1).lower() == "x"})
    return out


def _review(text: str):
    """`## 회고` 아래 목록. `- 잘한 점:` 처럼 라벨만 있고 내용이 없는 줄은 뺀다."""
    out, on = [], False
    for line in text.splitlines():
        m = re.match(r"^#{1,6}\s+(.*\S)\s*$", line)
        if m:
            on = "회고" in m.group(1)
            continue
        b = re.match(r"^\s*[-*]\s+(.*\S)\s*$", line)
        if on and b:
            t = parse.clean(b.group(1))
            if t and not re.fullmatch(r".{0,20}[:：]", t):
                out.append(t)
    return out


# ---------- 날짜 ----------

def week_start(year: int, week: int) -> date:
    return date.fromisocalendar(year, week, 1)


def week_key(d: date) -> str:
    iso = d.isocalendar()
    return f"{iso[0]}-W{iso[1]:02d}"


def _resolve_day(raw: str, start: date):
    """요일(월~일)·`09-22`·`2026-09-22` 를 그 주의 날짜로. 못 읽으면 None."""
    text = parse.clean(raw).lower()
    if not text:
        return None
    m = re.search(r"(?:(\d{4})[-./])?(\d{1,2})[-./](\d{1,2})", text)
    if m:
        y = int(m.group(1)) if m.group(1) else start.year
        try:
            d = date(y, int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
        if not m.group(1) and (d - start).days < -180:  # 12월 주간 파일의 1월 날짜
            d = date(y + 1, d.month, d.day)
        return d
    first = text[:1] if text[:1] in WEEKDAYS else text[:3]
    if first in WEEKDAYS:
        return start + timedelta(days=WEEKDAYS[first])
    return None


def _resolve_month_day(raw: str, year: int, month: int):
    text = parse.clean(raw)
    m = re.search(r"(?:(\d{4})[-./])?(\d{1,2})[-./](\d{1,2})", text)
    if m:
        try:
            return date(int(m.group(1)) if m.group(1) else year, int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.fullmatch(r"(\d{1,2})\s*일?", text)
    if m:
        try:
            return date(year, month, int(m.group(1)))
        except ValueError:
            return None
    return None


# ---------- 파일 읽기 ----------

def _items(text: str, path: Path, start):
    """할 일 표의 항목들. start 가 있으면 요일을 그 주의 날짜로 바꾼다. 요일이 비면 date=None(기한 없음)."""
    t, cols = _task_table(text)
    out = []
    if t is None:
        return out
    rel = path.relative_to(PLAN_DIR).as_posix()
    for _, cells in t["rows"]:
        task = _cell(cells, cols["task"])
        if not task:
            continue
        d = _resolve_day(_cell(cells, cols["day"]), start) if start and cols["day"] is not None else None
        out.append({
            "path": rel, "date": d.isoformat() if d else None, "day": _cell(cells, cols["day"]), "cat": _cell(cells, cols["cat"]),
            "task": task, "note": _cell(cells, cols["note"]), "canToggle": cols["done"] is not None,
            "done": is_done(cells[cols["done"]]) if cols["done"] is not None and cols["done"] < len(cells) else False,
            "status": status_of(cells[cols["done"]]) if cols["done"] is not None and cols["done"] < len(cells) else "todo",
        })
    return out


def parse_week(path: Path, key: str, y: int, w: int, text: str) -> dict:
    start = week_start(y, w)
    return {"kind": "weekly", "key": key, "path": path.relative_to(PLAN_DIR).as_posix(), "ref": vault.note_ref(path),
            "start": start.isoformat(), "end": (start + timedelta(days=6)).isoformat(),
            "goals": _goals(text), "items": _items(text, path, start), "review": _review(text)}


def parse_month(path: Path, key: str, y: int, m: int, text: str) -> dict:
    weeks, events = [], []
    for t in _tables(text):
        header, rows = t["header"], t["rows"]
        wi, ei = _col(header, "주차"), _col(header, "일정")
        if wi is not None:
            gi, ri, xi = _col(header, "목표"), _col(header, "기간"), _col(header, "완료", "체크", "상태")
            for _, cells in rows:
                if _cell(cells, wi):  # 목표가 비어 있는 주차 줄도 돌려준다(화면에서 채울 수 있게)
                    weeks.append({"week": _cell(cells, wi), "range": _cell(cells, ri), "goal": _cell(cells, gi),
                                  "done": is_done(cells[xi]) if xi is not None and xi < len(cells) else False})
        elif ei is not None:
            di, ci = _col(header, "날짜"), _col(header, "분류")
            for _, cells in rows:
                title = _cell(cells, ei)
                d = _resolve_month_day(_cell(cells, di), y, m)
                if title:
                    events.append({"date": d.isoformat() if d else None, "raw": _cell(cells, di), "title": title, "cat": _cell(cells, ci)})
    return {"kind": "monthly", "key": key, "path": path.relative_to(PLAN_DIR).as_posix(), "ref": vault.note_ref(path),
            "goals": _goals(text), "weeks": weeks, "events": events, "review": _review(text)}


def _auto_file() -> Path:
    return edit.DATA_DIR / "plan-auto.json"


def auto_done() -> list:
    """채용공고에서 자동으로 만든 할 일 중 사용자가 완료로 체크한 것의 id 목록."""
    try:
        return [k for k, v in json.loads(_auto_file().read_text(encoding="utf-8")).get("done", {}).items() if v]
    except (OSError, ValueError):
        return []


def set_auto_done(task_id: str, done: bool) -> str:
    if not re.fullmatch(r"auto:[^\s]{1,200}", task_id or ""):
        raise PlanError(400, "자동 할 일 id가 올바르지 않습니다")
    with edit.LOCK:
        f = _auto_file()
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        data.setdefault("done", {})
        if done:
            data["done"][task_id] = True
        else:
            data["done"].pop(task_id, None)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return "완료로 표시했습니다" if done else "완료를 취소했습니다"


def auto_doing() -> list:
    """자동 할 일 중 ‘진행 중’으로 표시한 것의 id 목록."""
    try:
        return list(json.loads(_auto_file().read_text(encoding="utf-8")).get("doing", {}))
    except (OSError, ValueError):
        return []


def set_auto_status(task_id: str, to: str) -> str:
    if not re.fullmatch(r"auto:[^\s]{1,200}", task_id or "") or to not in STATUS_CELL:
        raise PlanError(400, "자동 할 일 id나 상태가 올바르지 않습니다")
    with edit.LOCK:
        f = _auto_file()
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        done, doing = data.setdefault("done", {}), data.setdefault("doing", {})
        done.pop(task_id, None)
        doing.pop(task_id, None)
        if to == "done":
            done[task_id] = True
        elif to == "doing":
            doing[task_id] = True
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"todo": "할 일로 되돌렸습니다", "doing": "진행 중으로 표시했습니다", "done": "완료로 표시했습니다"}[to]


def auto_hidden() -> list:
    """사용자가 지운(숨긴) 자동 할 일의 id 목록."""
    try:
        return list(json.loads(_auto_file().read_text(encoding="utf-8")).get("hidden", {}))
    except (OSError, ValueError):
        return []


def set_auto_hidden(task_id: str, hidden: bool) -> str:
    """자동 할 일은 공고 마감일에서 계산돼 파일에 줄이 없으므로, 지우기 = 숨김 목록에 넣기(되돌리기 = 빼기)."""
    if not re.fullmatch(r"auto:[^\s]{1,200}", task_id or ""):
        raise PlanError(400, "자동 할 일 id가 올바르지 않습니다")
    with edit.LOCK:
        f = _auto_file()
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        data.setdefault("hidden", {})
        if hidden:
            data["hidden"][task_id] = True
        else:
            data["hidden"].pop(task_id, None)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return "자동 할 일을 지웠습니다" if hidden else "자동 할 일을 되돌렸습니다"


def scan() -> dict:
    root = PLAN_DIR
    if not root or not root.is_dir():
        return {"exists": False, "dir": str(root) if root else None}
    weeks, months, backlog = [], [], None
    for p in sorted(root.rglob("*.md")):
        rel = p.relative_to(root)
        if any(part.startswith(("_", ".")) for part in rel.parts) or p.name == "README.md":
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if rel.as_posix() == BACKLOG:
            backlog = {"path": BACKLOG, "ref": vault.note_ref(p), "items": _items(text, p, None)}
            continue
        mw, mm = WEEK_RE.match(p.stem), MONTH_RE.match(p.stem)
        try:
            if mw:
                y, w = int(mw.group(1)), int(mw.group(2))
                weeks.append(parse_week(p, f"{y}-W{w:02d}", y, w, text))
            elif mm and 1 <= int(mm.group(2)) <= 12:
                months.append(parse_month(p, p.stem, int(mm.group(1)), int(mm.group(2)), text))
        except ValueError:  # 존재하지 않는 주차(예: 2026-W60)
            continue
    return {"exists": True, "dir": str(root), "weeks": weeks, "months": months, "backlog": backlog,
            "backlogRef": vault.note_ref(root / BACKLOG), "autoDone": auto_done(), "autoDoing": auto_doing(), "autoHidden": auto_hidden()}


# ---------- 새 계획 만들기 ----------

def _weekly_rows() -> str:
    return "".join(f"| {d} |  |  |  |\n" for d in "월화수목금토일")


def _monthly_rows(year: int, month: int) -> str:
    first = date(year, month, 1)
    last = (date(year + (month == 12), month % 12 + 1, 1)) - timedelta(days=1)
    rows, d = [], first - timedelta(days=first.weekday())
    while d <= last:
        end = d + timedelta(days=6)
        rows.append(f"| W{d.isocalendar()[1]:02d} | {d.strftime('%m-%d')} ~ {end.strftime('%m-%d')} |  |  |\n")
        d += timedelta(days=7)
    return "".join(rows)


def _render(kind: str, key: str) -> str:
    """내장 양식으로 새 계획 노트를 만든다. 주간은 날짜·요일 행이, 월간은 그 달의 주차 행이 자동으로 채워진다."""
    if kind == "weekly":
        y, w = int(key[:4]), int(key.split("W")[1])
        s = week_start(y, w)
        return WEEKLY_TEMPLATE.format(key=key, start=s.isoformat(), end=(s + timedelta(days=6)).isoformat(), rows=_weekly_rows())
    return MONTHLY_TEMPLATE.format(key=key, rows=_monthly_rows(int(key[:4]), int(key[5:7])))


def _need_dir():
    if not PLAN_DIR or not PLAN_DIR.is_dir():
        raise PlanError(404, "계획 폴더를 찾지 못했습니다")


def create_note(kind: str, key: str) -> dict:
    """주간(YYYY-Www)·월간(YYYY-MM) 계획이 없으면 양식으로 만든다. 이미 있으면 건드리지 않는다."""
    _need_dir()
    if kind == "weekly":
        m = WEEK_RE.match(key)
        if not m or not 1 <= int(m.group(2)) <= 53:
            raise PlanError(400, "주차 형식이 올바르지 않습니다 (예: 2026-W39)")
        key = f"{int(m.group(1))}-W{int(m.group(2)):02d}"
        path = PLAN_DIR / "weekly" / f"{key}.md"
    elif kind == "monthly":
        m = MONTH_RE.match(key)
        if not m or not 1 <= int(m.group(2)) <= 12:
            raise PlanError(400, "월 형식이 올바르지 않습니다 (예: 2026-09)")
        path = PLAN_DIR / "monthly" / f"{key}.md"
    else:
        raise PlanError(400, "알 수 없는 종류입니다")
    created = False
    if not path.exists():
        try:
            content = _render(kind, key)
        except ValueError:  # 존재하지 않는 주차 (예: 53주가 없는 해의 W53)
            raise PlanError(400, "존재하지 않는 주차입니다")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        created = True
    return {"created": created, "ref": vault.note_ref(path), "path": path.relative_to(PLAN_DIR).as_posix()}


# ---------- 할 일 추가 · 삭제 · 체크 ----------

def _clean_text(s, limit: int) -> str:
    return re.sub(r"[\r\n|]+", " ", str(s or "")).strip()[:limit]


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", parse.clean(s)).lower()


def _plan_file(rel: str) -> Path:
    _need_dir()
    path = (PLAN_DIR / rel).resolve()
    if path.suffix != ".md" or PLAN_DIR.resolve() not in path.parents or not path.is_file():
        raise PlanError(404, "계획 파일을 찾지 못했습니다")
    return path


def _row_key(cells, cols):
    return (_norm(_cell(cells, cols["day"])), _norm(_cell(cells, cols["cat"])), _norm(_cell(cells, cols["task"])))


def _row_done(cells, cols) -> bool:
    xi = cols["done"]
    return is_done(cells[xi]) if xi is not None and xi < len(cells) else False


def _find_row(t, cols, want, expect_done):
    """같은 (요일, 분류, 할 일)인 줄 중 화면이 본 완료 상태와 같은 것을 우선해서 찾는다."""
    hit = None
    for line, cells in t["rows"]:
        if _row_key(cells, cols) == want:
            hit = (line, cells)
            if _row_done(cells, cols) == expect_done:
                return hit
    return hit


def toggle_item(rel: str, day: str, cat: str, task: str, expect_done: bool) -> str:
    """표의 한 줄에서 완료 칸을 ✓ ↔ 빈칸으로 바꾼다. 화면이 본 완료 상태와 파일이 다르면 쓰지 않는다."""
    path = _plan_file(rel)
    with edit.LOCK:
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines(keepends=True)
        t, cols = _task_table(text)
        if t is None:
            raise PlanError(404, "‘할 일’ 표를 찾지 못했습니다")
        if cols["done"] is None:
            raise PlanError(400, "표에 ‘완료’ 칸이 없어 체크할 수 없습니다")
        hit = _find_row(t, cols, (_norm(day), _norm(cat), _norm(task)), expect_done)
        if hit is None:
            raise PlanError(404, "표에서 이 항목을 찾지 못했습니다. “다시 읽기”를 눌러주세요")
        line_no, cells = hit
        if _row_done(cells, cols) != expect_done:
            raise PlanError(409, "그 사이 계획 파일에서 이 항목이 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")
        lines[line_no] = edit._set_cells(lines[line_no], {cols["done"]: "" if expect_done else "✓"})
        edit._write(text, lines, target=path)
    return "완료를 취소했습니다" if expect_done else "완료로 표시했습니다"


def set_status(rel: str, day: str, cat: str, task: str, expect: str, to: str) -> str:
    """완료 칸을 할 일 → 진행 중 → 완료 순으로 바꾼다. 화면이 본 상태와 파일이 다르면 쓰지 않는다."""
    if expect not in STATUS_CELL or to not in STATUS_CELL:
        raise PlanError(400, "상태 값이 올바르지 않습니다")
    path = _plan_file(rel)
    with edit.LOCK:
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines(keepends=True)
        t, cols = _task_table(text)
        if t is None:
            raise PlanError(404, "‘할 일’ 표를 찾지 못했습니다")
        xi = cols["done"]
        if xi is None:
            raise PlanError(400, "표에 ‘완료’ 칸이 없어 상태를 바꿀 수 없습니다")
        want, hit = (_norm(day), _norm(cat), _norm(task)), None
        for line, cells in t["rows"]:
            if _row_key(cells, cols) == want:
                cur = status_of(cells[xi]) if xi < len(cells) else "todo"
                if cur == expect:
                    hit = (line, cells)
                    break
                hit = hit or (line, cells)
        if hit is None:
            raise PlanError(404, "표에서 이 항목을 찾지 못했습니다. “다시 읽기”를 눌러주세요")
        if (status_of(hit[1][xi]) if xi < len(hit[1]) else "todo") != expect:
            raise PlanError(409, "그 사이 계획 파일에서 이 항목이 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")
        lines[hit[0]] = edit._set_cells(lines[hit[0]], {xi: STATUS_CELL[to]})
        edit._write(text, lines, target=path)
    return {"todo": "할 일로 되돌렸습니다", "doing": "진행 중으로 표시했습니다", "done": "완료로 표시했습니다"}[to]


def remove_item(rel: str, day: str, cat: str, task: str, done: bool) -> str:
    """표에서 한 줄을 지운다(쓰기 전 백업). 되돌리기는 화면이 같은 내용을 add_item 으로 다시 넣는 방식이다."""
    path = _plan_file(rel)
    with edit.LOCK:
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines(keepends=True)
        t, cols = _task_table(text)
        if t is None:
            raise PlanError(404, "‘할 일’ 표를 찾지 못했습니다")
        hit = _find_row(t, cols, (_norm(day), _norm(cat), _norm(task)), done)
        if hit is None or _row_done(hit[1], cols) != done:
            raise PlanError(404, "표에서 이 항목을 찾지 못했거나 그 사이 바뀌었습니다. “다시 읽기”를 눌러주세요")
        del lines[hit[0]]
        edit._write(text, lines, target=path)
    return "할 일을 지웠습니다"


def _fill_cells(t, cols, values: dict):
    """헤더 순서대로 새 줄 셀을 만든다. values: day/cat/task/done/note."""
    cells = [""] * len(t["header"])
    for k, v in values.items():
        if cols.get(k) is not None:
            cells[cols[k]] = v
    return cells


def add_item(day_iso, cat: str, task: str, done: bool = False) -> dict:
    return add_items(day_iso, cat, [task], done)


def add_items(day_iso, cat: str, tasks, done: bool = False, note: str = "") -> dict:
    """할 일을 추가한다(여러 개면 한 번에, 백업은 한 번). 날짜가 있으면 그 주 주간 계획(없으면 만든다)에, 없으면 기한없음.md 에 넣는다.

    주간 표에 그 요일의 빈 줄(요일만 있는 양식 줄)이 있으면 거기를 채우고, 없으면 표 맨 아래에 줄을 더한다.
    """
    _need_dir()
    cat = _clean_text(cat, 20)
    tasks = [t for t in (_clean_text(t, 10_000) for t in tasks) if t]
    if not tasks:
        raise PlanError(400, "할 일을 입력해주세요")
    # 잘라서 넣으면 넣은 개수와 내용이 화면 안내와 달라진다. 넣지 않고 알려 준다
    if len(tasks) > 300:
        raise PlanError(400, "한 번에 300개까지 넣을 수 있어요")
    if any(len(t) > 200 for t in tasks):
        raise PlanError(400, "할 일은 한 줄에 200자까지 적을 수 있어요")
    d = None
    if day_iso:
        try:
            d = date.fromisoformat(str(day_iso))
        except ValueError:
            raise PlanError(400, "날짜 형식이 올바르지 않습니다")
        created = create_note("weekly", week_key(d))
        path = PLAN_DIR / created["path"]
        start = d - timedelta(days=d.weekday())
        day_label = "월화수목금토일"[d.weekday()]
    else:
        path = PLAN_DIR / BACKLOG
        if not path.exists():
            path.write_text(BACKLOG_TEMPLATE, encoding="utf-8")
        start, day_label = None, ""
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        for task in tasks:
            t, cols = _task_table("".join(lines))  # 앞서 넣은 줄이 반영된 표로 매번 다시 찾는다
            if t is None:
                raise PlanError(404, "‘할 일’ 표를 찾지 못했습니다")
            values = {"day": day_label, "cat": cat, "task": task, "done": "✓" if done else "", "note": _clean_text(note, 200)}
            target = None
            for line_no, cells in t["rows"]:  # 그 요일의 빈 양식 줄을 우선 채운다
                if _cell(cells, cols["task"]):
                    continue
                if d is not None:
                    row_day = _resolve_day(_cell(cells, cols["day"]), start) if cols["day"] is not None else None
                    if row_day == d:
                        target = line_no
                        break
                elif not any(_cell(cells, cols[k]) for k in ("cat", "done") if cols[k] is not None):
                    target = line_no
                    break
            if target is not None:
                changes = {cols[k]: v for k, v in values.items() if cols.get(k) is not None and k != "day"}
                lines[target] = edit._set_cells(lines[target], changes)
            else:
                cells = _fill_cells(t, cols, values)
                last = t["rows"][-1][0] if t["rows"] else t["sep_line"]
                body, eol = edit._body_eol(lines[last])
                lines[last] = body + (eol or "\n")
                lines.insert(last + 1, "| " + " | ".join(cells) + " |\n")
        edit._write(original, lines, target=path)
    n = len(tasks)
    return {"path": path.relative_to(PLAN_DIR).as_posix(), "ref": vault.note_ref(path), "count": n,
            "message": "할 일을 추가했습니다" if n == 1 else f"할 일 {n}개를 추가했습니다"}


# ---------- 목표(체크리스트) 추가 · 체크 · 삭제 ----------

GOAL_RE = re.compile(r"^(\s*[-*]\s+)\[([ xX])\]\s*(.*?)\s*$")


def _goal_section(lines):
    """`목표`가 들어간 첫 제목 아래 범위 (제목 줄, 다음 제목 줄). 없으면 None."""
    start = next((i for i, l in enumerate(lines) if (m := re.match(r"^#{1,6}\s+(.*\S)\s*$", l.rstrip("\r\n"))) and "목표" in m.group(1)), None)
    if start is None:
        return None
    end = next((j for j in range(start + 1, len(lines)) if re.match(r"^#{1,6}\s+\S", lines[j])), len(lines))
    return start, end


def _goal_lines(lines, sec):
    out = []
    for i in range(sec[0] + 1, sec[1]):
        m = GOAL_RE.match(lines[i].rstrip("\r\n"))
        if m:
            out.append((i, m.group(1), m.group(2).lower() == "x", m.group(3)))
    return out


def add_goal(kind: str, key: str, text: str, done: bool = False) -> dict:
    """주간(YYYY-Www)·월간(YYYY-MM) 노트의 목표 목록에 항목을 더한다. 노트가 없으면 양식으로 만든다.

    양식에 남아 있는 빈 `- [ ]` 줄이 있으면 거기를 채우고, 없으면 목록 맨 아래에 넣는다.
    """
    _need_dir()
    text = _clean_text(text, 200)
    if not text:
        raise PlanError(400, "목표를 입력해주세요")
    note = create_note(kind, key)
    path = PLAN_DIR / note["path"]
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        sec = _goal_section(lines)
        if sec is None:
            raise PlanError(404, "노트에서 ‘목표’ 제목을 찾지 못했습니다")
        items = _goal_lines(lines, sec)
        new = f"- [{'x' if done else ' '}] {text}\n"
        blank = next((i for i, _, _, t in items if not t), None)
        if blank is not None:
            lines[blank] = new
        elif items:
            last = items[-1][0]
            body, eol = edit._body_eol(lines[last])
            lines[last] = body + (eol or "\n")
            lines.insert(last + 1, new)
        else:
            lines.insert(sec[0] + 1, new)
        edit._write(original, lines, target=path)
    return {"path": note["path"], "ref": note["ref"], "message": "목표를 추가했습니다"}


def _find_goal(lines, sec, text, done):
    hit = None
    for i, _, d, t in _goal_lines(lines, sec):
        if _norm(t) == _norm(text):
            hit = (i, d)
            if d == done:
                return hit
    return hit


def toggle_goal(rel: str, text: str, expect_done: bool) -> str:
    path = _plan_file(rel)
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        sec = _goal_section(lines)
        hit = _find_goal(lines, sec, text, expect_done) if sec else None
        if hit is None:
            raise PlanError(404, "목록에서 이 목표를 찾지 못했습니다. “다시 읽기”를 눌러주세요")
        if hit[1] != expect_done:
            raise PlanError(409, "그 사이 노트에서 이 목표가 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")
        body, eol = edit._body_eol(lines[hit[0]])
        lines[hit[0]] = re.sub(r"\[[ xX]\]", "[ ]" if expect_done else "[x]", body, count=1) + eol
        edit._write(original, lines, target=path)
    return "완료를 취소했습니다" if expect_done else "완료로 표시했습니다"


def remove_goal(rel: str, text: str, done: bool) -> str:
    path = _plan_file(rel)
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        sec = _goal_section(lines)
        hit = _find_goal(lines, sec, text, done) if sec else None
        if hit is None or hit[1] != done:
            raise PlanError(404, "목록에서 이 목표를 찾지 못했거나 그 사이 바뀌었습니다. “다시 읽기”를 눌러주세요")
        del lines[hit[0]]
        edit._write(original, lines, target=path)
    return "목표를 지웠습니다"


# ---------- 월간: 주차별 계획 · 주요 일정 ----------

def _month_table(text: str, header_name: str):
    for t in _tables(text):
        if _col(t["header"], header_name) is not None:
            return t
    return None


def _week_cols(t):
    h_ = t["header"]
    return {"week": _col(h_, "주차"), "range": _col(h_, "기간"), "goal": _col(h_, "목표"), "done": _col(h_, "완료", "체크", "상태")}


def _find_week_row(t, cols, week):
    return next(((i, c) for i, c in t["rows"] if _norm(_cell(c, cols["week"])) == _norm(week)), None)


def set_week_goal(rel: str, week: str, text: str, expect: str = "") -> str:
    """월간 ‘주차별 계획’ 표의 한 주차 줄에서 목표 칸을 채우거나(빈 문자열이면 비우고 완료도 해제) 바꾼다."""
    path = _plan_file(rel)
    text = _clean_text(text, 200)
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        t = _month_table(original, "주차")
        if t is None:
            raise PlanError(404, "‘주차별 계획’ 표를 찾지 못했습니다")
        cols = _week_cols(t)
        if cols["goal"] is None:
            raise PlanError(400, "표에 ‘목표’ 칸이 없습니다")
        hit = _find_week_row(t, cols, week)
        if hit is None:
            raise PlanError(404, f"표에서 {week} 줄을 찾지 못했습니다")
        if _norm(_cell(hit[1], cols["goal"])) != _norm(expect):
            raise PlanError(409, "그 사이 노트에서 이 주차가 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")
        changes = {cols["goal"]: text}
        if not text and cols["done"] is not None:
            changes[cols["done"]] = ""
        lines[hit[0]] = edit._set_cells(lines[hit[0]], changes)
        edit._write(original, lines, target=path)
    return "주차별 목표를 지웠습니다" if not text else "주차별 목표를 저장했습니다"


def toggle_week_done(rel: str, week: str, expect_done: bool) -> str:
    path = _plan_file(rel)
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        t = _month_table(original, "주차")
        if t is None:
            raise PlanError(404, "‘주차별 계획’ 표를 찾지 못했습니다")
        cols = _week_cols(t)
        if cols["done"] is None:
            raise PlanError(400, "표에 ‘완료’ 칸이 없어 체크할 수 없습니다")
        hit = _find_week_row(t, cols, week)
        if hit is None:
            raise PlanError(404, f"표에서 {week} 줄을 찾지 못했습니다")
        if _row_done(hit[1], {"done": cols["done"]}) != expect_done:
            raise PlanError(409, "그 사이 노트에서 이 주차가 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")
        lines[hit[0]] = edit._set_cells(lines[hit[0]], {cols["done"]: "" if expect_done else "✓"})
        edit._write(original, lines, target=path)
    return "완료를 취소했습니다" if expect_done else "완료로 표시했습니다"


def add_event(month_key: str, day_iso: str, title: str, cat: str = "") -> dict:
    """월간 노트 ‘주요 일정’ 표에 한 줄을 넣는다(빈 양식 줄을 먼저 채움). 노트가 없으면 만든다. 날짜는 캘린더에도 나온다."""
    _need_dir()
    title, cat = _clean_text(title, 200), _clean_text(cat, 20)
    if not title:
        raise PlanError(400, "일정을 입력해주세요")
    try:
        d = date.fromisoformat(str(day_iso))
    except ValueError:
        raise PlanError(400, "날짜 형식이 올바르지 않습니다")
    note = create_note("monthly", month_key)
    path = PLAN_DIR / note["path"]
    label = d.strftime("%m-%d") if str(d.year) == month_key[:4] else d.isoformat()
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        t = _month_table(original, "일정")
        if t is None:
            raise PlanError(404, "‘주요 일정’ 표를 찾지 못했습니다")
        di, ti, ci = _col(t["header"], "날짜"), _col(t["header"], "일정"), _col(t["header"], "분류")
        blank = next((i for i, c in t["rows"] if not any(_cell(c, k) for k in (di, ti, ci) if k is not None)), None)
        if blank is not None:
            lines[blank] = edit._set_cells(lines[blank], {k: v for k, v in ((di, label), (ti, title), (ci, cat)) if k is not None})
        else:
            cells = [""] * len(t["header"])
            for k, v in ((di, label), (ti, title), (ci, cat)):
                if k is not None:
                    cells[k] = v
            last = t["rows"][-1][0] if t["rows"] else t["sep_line"]
            body, eol = edit._body_eol(lines[last])
            lines[last] = body + (eol or "\n")
            lines.insert(last + 1, "| " + " | ".join(cells) + " |\n")
        edit._write(original, lines, target=path)
    return {"path": note["path"], "ref": note["ref"], "message": "일정을 추가했습니다"}


def remove_event(rel: str, raw_date: str, title: str, cat: str = "") -> str:
    path = _plan_file(rel)
    with edit.LOCK:
        original = path.read_text(encoding="utf-8")
        lines = original.splitlines(keepends=True)
        t = _month_table(original, "일정")
        if t is None:
            raise PlanError(404, "‘주요 일정’ 표를 찾지 못했습니다")
        di, ti, ci = _col(t["header"], "날짜"), _col(t["header"], "일정"), _col(t["header"], "분류")
        want = (_norm(raw_date), _norm(title), _norm(cat))
        hit = next((i for i, c in t["rows"] if (_norm(_cell(c, di)), _norm(_cell(c, ti)), _norm(_cell(c, ci))) == want), None)
        if hit is None:
            raise PlanError(404, "표에서 이 일정을 찾지 못했거나 그 사이 바뀌었습니다. “다시 읽기”를 눌러주세요")
        del lines[hit]
        edit._write(original, lines, target=path)
    return "일정을 지웠습니다"

