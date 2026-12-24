"""대시보드에서 누른 처리(제출 완료·안 함·안 할 거임)를 00_마스터_현황/대시보드.md 에 기록한다.

고치는 곳은 두 군데뿐이다.
  1. `## 공고별 진행 현황` 표에서 해당 공고 행의 '제출'·'다음 한 단계' 칸
  2. `## 제출·결과 기록` 표 맨 아래에 이력 한 줄 추가 (초기화는 제외)

제출 칸 문구는 scripts/deadline_alert.py 가 알림을 끄는 표식(제출 완료·서류탈락·보류·마감)과 맞춰 두었다.
옵시디언과 같은 파일을 쓰므로 옵시디언에서도 바로 바뀐 내용이 보인다.

안전장치
  - 쓰기 전에 원본을 .data/backups/ 에 복사한다(최근 30개 유지).
  - 화면이 본 '제출' 칸과 지금 md의 값이 다르면 쓰지 않는다(옵시디언에서 먼저 고친 내용을 덮어쓰지 않는다).
  - 처리 기록을 .data/history.jsonl 에 남겨 '직전 처리 되돌리기'를 지원한다.
"""
import json
import os
import re
import shutil
import threading
import time
from datetime import date, datetime
from pathlib import Path

import parse

DATA_DIR = Path(__file__).resolve().parent / ".data"
KEEP_BACKUPS = 30
LOCK = threading.Lock()

# 제출 칸은 표의 5번째 칸(0부터 4), 다음 한 단계는 6번째 칸(5)
SUBMIT, NEXT = 4, 5

ACTIONS = {
    "submitted": {"submit": "제출 완료 (결과 대기)", "next": "결과 확인", "event": "제출 완료", "log_next": "결과 대기", "done": "제출 완료로 표시했습니다"},
    "rejected": {"submit": "서류탈락", "next": "종료 (서류탈락)", "event": "서류탈락", "log_next": "종료", "done": "서류탈락으로 표시했습니다"},
    "passed": {"submit": "서류합격 (제출 완료)", "next": "다음 전형 준비", "event": "서류합격", "log_next": "다음 전형 준비", "done": "서류합격으로 표시했습니다"},
    "test_passed": {"submit": "코딩테스트 합격 (제출 완료)", "next": "다음 전형 준비", "event": "코딩테스트 합격", "log_next": "다음 전형 준비", "done": "코딩테스트 합격으로 표시했습니다"},
    "interview_passed": {"submit": "면접 합격 (제출 완료)", "next": "결과 확인", "event": "면접 합격", "log_next": "결과 확인", "done": "면접 합격으로 표시했습니다"},
    "final": {"submit": "최종합격 (제출 완료)", "next": "종료 (최종합격)", "event": "최종합격", "log_next": "종료 (최종합격)", "done": "최종합격으로 표시했습니다"},
    "test_failed": {"submit": "코딩테스트 탈락 (제출 완료)", "next": "종료 (서류합격 후 코딩테스트 탈락)", "event": "코딩테스트 탈락", "log_next": "종료 (서류합격 후 코딩테스트 탈락)", "done": "코딩테스트 탈락으로 표시했습니다"},
    "interview_failed": {"submit": "면접 탈락 (제출 완료)", "next": "종료 (서류합격 후 면접 탈락)", "event": "면접 탈락", "log_next": "종료 (서류합격 후 면접 탈락)", "done": "면접 탈락으로 표시했습니다"},
    "skipped": {"submit": "마감(미지원)", "next": "종료 (지원하지 않음)", "event": "지원 안 함", "log_next": "마감 후 미지원으로 정리", "done": "지원 안 함으로 표시했습니다"},
    "dropped": {"submit": "보류(지원 안 함)", "next": "지원 제외 (목록에서 숨김)", "event": "지원 제외", "log_next": "목록에서 숨김", "done": "목록에서 제거했습니다"},
    "reset": {"submit": "확인 필요", "next": "지원 여부 재검토", "event": None, "log_next": None, "done": "확인 필요 상태로 되돌렸습니다"},
}


class EditError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# ---------- 표 줄 다루기 ----------

def _protect(line: str) -> str:
    return re.sub(r"\[\[([^\]|]*)\|([^\]]*)\]\]", "[[\\1│\\2]]", line).replace("\\|", "\0")


def _split(body: str):
    """'| a | b |' → ['', ' a ', ' b ', '']. 위키링크 안의 |는 나누지 않는다."""
    return _protect(body.rstrip()).split("|")


def _join(parts) -> str:
    return "|".join(parts).replace("│", "|").replace("\0", "\\|")


def _body_eol(line: str):
    body = line.rstrip("\r\n")
    return body, line[len(body):]


def _locate(lines, heading: str):
    """제목 아래 본문 줄 범위 [start, end). 같은 깊이 이하의 다음 제목 직전까지."""
    pat = re.compile(rf"^(#{{2,3}}) (?:[^\w\s]+\s*)?{re.escape(heading)}")
    for i, line in enumerate(lines):
        m = pat.match(line)
        if m:
            stop = re.compile(rf"^#{{2,{len(m.group(1))}}} ")
            end = next((j for j in range(i + 1, len(lines)) if stop.match(lines[j])), len(lines))
            return i + 1, end
    raise EditError(500, f"대시보드.md에서 ‘{heading}’ 구역을 찾지 못했습니다")


def _find_row(lines, post_id: str):
    start, end = _locate(lines, "공고별 진행 현황")
    seen_header = False
    for i in range(start, end):
        body = lines[i].strip()
        if not body.startswith("|"):
            continue
        cells = [c.strip() for c in _split(body)[1:-1]]
        if all(re.fullmatch(r":?-{2,}:?", c) or c == "" for c in cells):
            continue
        if not seen_header:
            seen_header = True
            continue
        if len(cells) >= 7 and parse.norm(cells[0]) == post_id:
            return i
    return None


def _set_cells(line: str, changes: dict, raw: bool = False) -> str:
    """지정한 칸만 바꾼다. 새 문구가 짧으면 공백으로 채워 기존 표 너비를 유지한다.

    raw=True 이면 값을 칸 원문(앞뒤 공백 포함) 그대로 넣는다 — 되돌리기에서 원래 모양을 복원할 때 쓴다.
    """
    body, eol = _body_eol(line)
    parts = _split(body)
    for idx, value in changes.items():
        if raw:
            parts[idx + 1] = value
            continue
        old = parts[idx + 1]
        new = f" {value} "
        parts[idx + 1] = new + " " * max(0, len(old) - len(new))
    return _join(parts) + eol


def _cell(line: str, idx: int) -> str:
    return _split(_body_eol(line)[0])[idx + 1]


def _insert_log(lines, label: str, event: str, nxt: str, cells=None) -> str:
    start, end = _locate(lines, "제출·결과 기록")
    last = max((j for j in range(start, end) if lines[j].lstrip().startswith("|")), default=None)
    if last is None:
        raise EditError(500, "대시보드.md에서 ‘제출·결과 기록’ 표를 찾지 못했습니다")
    header = next((lines[j] for j in range(start, end) if lines[j].lstrip().startswith("|")), "")
    extra = max(0, header.strip().strip("|").count("|") + 1 - 4)  # 이력서·포트폴리오·맞춤 정도 칸: 제출 창에서 고른 값, 모르면 '-'
    fill = [str(c).replace("|", "/") for c in (cells or [])][:extra]
    row = f"| {date.today().isoformat()} | {label} | {event} | {nxt} |" + "".join(f" {c} |" for c in fill) + " - |" * (extra - len(fill))
    body, eol = _body_eol(lines[last])
    eol = eol or "\n"
    lines[last] = body + eol  # 파일 끝 줄에 개행이 없던 경우를 대비
    lines.insert(last + 1, row + eol)
    return row


# ---------- 파일 쓰기 · 이력 ----------

def _write(original: str, lines, target=None):
    """target(기본: 대시보드.md)에 안전하게 쓴다: 원본 백업 → 임시 파일 → 통째로 교체. 계획 파일도 같은 방식을 쓴다."""
    md = target or parse.DASHBOARD
    backups = DATA_DIR / "backups"
    backups.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
    (backups / f"{md.name}.{stamp}").write_text(original, encoding="utf-8")
    for old in sorted(backups.glob(f"{md.name}.*"))[:-KEEP_BACKUPS]:
        old.unlink()

    tmp = md.with_name("." + md.name + ".tmp")
    tmp.write_text("".join(lines), encoding="utf-8")
    shutil.copymode(md, tmp)
    os.replace(tmp, md)  # 쓰다 만 파일이 남지 않도록 통째로 교체


def _history():
    path = DATA_DIR / "history.jsonl"
    if not path.is_file():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out


def _append_history(entry: dict):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / "history.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def _active_entry(post_id: str):
    entries = _history()
    undone = {e["undo_of"] for e in entries if "undo_of" in e}
    mine = [e for e in entries if "ts" in e and e.get("id") == post_id and e["ts"] not in undone]
    return mine[-1] if mine else None


def _read():
    text = parse.DASHBOARD.read_text(encoding="utf-8")
    return text, text.splitlines(keepends=True)


# ---------- 공개 함수 ----------

def set_status(post_id: str, action: str, expect: str, cells=None) -> str:
    if action not in ACTIONS:
        raise EditError(400, "알 수 없는 처리입니다")
    spec = ACTIONS[action]
    with LOCK:
        text, lines = _read()
        i = _find_row(lines, post_id)
        if i is None:
            raise EditError(404, "‘공고별 진행 현황’ 표에 이 공고의 행이 없어 고칠 수 없습니다")
        if parse.clean(_cell(lines[i], SUBMIT)) != parse.clean(expect or ""):
            raise EditError(409, "그 사이 대시보드.md의 이 공고가 바뀌었습니다. “다시 읽기”를 누른 뒤 다시 시도하세요")

        label = parse.clean(_cell(lines[i], 0))
        old_submit, old_next = _cell(lines[i], SUBMIT), _cell(lines[i], NEXT)  # 공백까지 그대로 저장
        lines[i] = _set_cells(lines[i], {SUBMIT: spec["submit"], NEXT: spec["next"]})
        log_line = _insert_log(lines, label, spec["event"], spec["log_next"], cells) if spec["event"] else None

        _write(text, lines)
        _append_history({
            "ts": int(time.time() * 1000), "id": post_id, "label": label, "action": action,
            "old_submit": old_submit, "old_next": old_next, "new_submit": spec["submit"], "log_line": log_line,
        })
    return f"{label.split(' / ')[0]}: {spec['done']}"


def undo(post_id: str) -> str:
    with LOCK:
        entry = _active_entry(post_id)
        if entry is None:
            raise EditError(404, "되돌릴 처리 기록이 없습니다")
        text, lines = _read()
        i = _find_row(lines, post_id)
        if i is None:
            raise EditError(404, "‘공고별 진행 현황’ 표에서 이 공고의 행을 찾지 못했습니다")
        if parse.clean(_cell(lines[i], SUBMIT)) != parse.clean(entry["new_submit"]):
            raise EditError(409, "처리 뒤에 대시보드.md에서 직접 고친 내용이 있어 자동으로 되돌릴 수 없습니다")

        lines[i] = _set_cells(lines[i], {SUBMIT: entry["old_submit"], NEXT: entry["old_next"]}, raw=True)
        if entry.get("log_line"):
            for j in range(len(lines) - 1, -1, -1):
                if lines[j].rstrip("\r\n") == entry["log_line"]:
                    del lines[j]
                    break

        _write(text, lines)
        _append_history({"undo_of": entry["ts"], "id": post_id})
    return f"{entry['label'].split(' / ')[0]}: 직전 처리를 되돌렸습니다"


PROCESS_SECTION = """## 전형 일정

> 서류 통과 뒤 코딩테스트·면접 등 일정을 한 줄씩 추가하면 대시보드의 ‘전형 일정’에 표시됩니다.
> 날짜는 `2026-09-25 14:00` 또는 `09-25 14:00`(시간은 생략 가능). 회사 / 직무는 ‘공고별 진행 현황’의 이름 그대로 적으면 공고와 연결됩니다.
> 예: `| 2026-09-25 14:00 | 예시기업 / 백엔드 | 코딩테스트 | 온라인 |`

| 날짜 | 회사 / 직무 | 전형 | 비고 |
| --- | --- | --- | --- |

"""


def ensure_process_section() -> bool:
    """`## 전형 일정` 구역이 없으면 ‘제출·결과 기록’ 바로 앞에 빈 표와 사용법을 넣는다. 넣었으면 True."""
    with LOCK:
        text, lines = _read()
        try:
            _locate(lines, "전형 일정")
            return False
        except EditError:
            pass
        pat = re.compile(r"^## (?:[^\w\s]+\s*)?제출·결과 기록")
        idx = next((i for i, line in enumerate(lines) if pat.match(line)), None)
        if idx is None:
            raise EditError(500, "대시보드.md에서 ‘제출·결과 기록’ 구역을 찾지 못했습니다")
        lines[idx:idx] = PROCESS_SECTION.splitlines(keepends=True)
        _write(text, lines)
        return True


def add_process(post_id: str, label: str, kind: str, day: str, at: str = "", note: str = "") -> str:
    """‘전형 일정’ 표에 다음 전형 한 줄을 넣는다. 표에 있는 공고는 표의 이름을, 앱에만 있는 공고는 받은 이름을 쓴다."""
    clean = lambda s: " ".join(str(s or "").replace("|", "/").split())[:80]
    kind, note = clean(kind), clean(note)
    if not kind:
        raise EditError(400, "어떤 전형인지 적어 주세요")
    try:
        datetime.strptime(f"{day} {at or '00:00'}", "%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        raise EditError(400, "날짜를 골라 주세요")
    ensure_process_section()  # 안에서 잠그므로 바깥에서 먼저 부른다
    with LOCK:
        text, lines = _read()
        i = None if post_id.startswith("db:") else _find_row(lines, post_id)
        label = parse.clean(_cell(lines[i], 0)) if i is not None else clean(label)
        if not label:
            raise EditError(404, "공고를 찾지 못했어요")
        start, end = _locate(lines, "전형 일정")
        last = max((j for j in range(start, end) if lines[j].lstrip().startswith("|")), default=None)
        if last is None:
            raise EditError(500, "대시보드.md에서 ‘전형 일정’ 표를 찾지 못했어요")
        body, eol = _body_eol(lines[last])
        eol = eol or "\n"
        lines[last] = body + eol
        lines.insert(last + 1, f"| {day}{' ' + at if at else ''} | {label} | {kind} | {note or '-'} |{eol}")
        _write(text, lines)
    return "전형 일정을 넣었어요"


def undoable_ids() -> list:
    """되돌릴 수 있는 공고 id. 처리 뒤 md가 다시 손으로 바뀐 공고는 제외한다."""
    try:
        _, lines = _read()
    except OSError:
        return []
    entries = _history()
    undone = {e["undo_of"] for e in entries if "undo_of" in e}
    latest = {}
    for e in entries:
        if "ts" in e and "id" in e and e["ts"] not in undone:
            latest[e["id"]] = e
    out = []
    for post_id, e in latest.items():
        i = _find_row(lines, post_id)
        if i is not None and parse.clean(_cell(lines[i], SUBMIT)) == parse.clean(e["new_submit"]):
            out.append(post_id)
    return out
