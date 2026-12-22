"""공고 저장소: 대시보드 md 없이도 공고를 관리한다(노션 데이터베이스처럼 한 줄이 공고 하나).

`<data-dir>/postings.json` 에 JSON 으로 저장한다. md 에 이미 있는 공고와 겹치면 md 쪽을 우선한다.
"""
import json
import re
import uuid
from datetime import datetime

import edit

STATES = {"none", "reset", "submitted", "passed", "rejected", "dropped", "skipped",
          "test_passed", "interview_passed", "final", "test_failed", "interview_failed"}
# 세부 결과를 표에서 쓰는 큰 상태로
STAGE_OF = {"reset": "none", "test_passed": "passed", "interview_passed": "passed", "final": "passed",
            "test_failed": "rejected", "interview_failed": "rejected"}


class StoreError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _file():
    return edit.DATA_DIR / "postings.json"


def load() -> list:
    try:
        return json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _save(items: list) -> None:
    edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _file().with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(_file())


def add(fields: dict) -> dict:
    items = load()
    dup = next((p for p in items if p["company"] == fields["company"] and p["role"] == fields["role"]), None)
    if dup:
        raise StoreError(409, f"이미 있는 공고예요: {dup['company']} · {dup['role']}")
    p = {"id": "db:" + uuid.uuid4().hex[:8], "state": "none", "createdAt": datetime.now().isoformat(timespec="seconds"), **fields}
    items.append(p)
    _save(items)
    return p


def set_state(pid: str, state: str, tailor_cells=None) -> str:
    items = load()
    p = next((x for x in items if x["id"] == pid), None)
    if p is None:
        raise StoreError(404, "공고를 찾지 못했어요")
    if state == "undo":
        state = p.pop("prev", "none")
    elif state not in STATES:
        raise StoreError(400, f"알 수 없는 상태: {state}")
    else:
        p["prev"] = p.get("state", "none")
    p["state"] = state
    if tailor_cells:
        p["cells"] = tailor_cells
    p["stateAt"] = datetime.now().isoformat(timespec="seconds")
    _save(items)
    return f"{p['company']} · 상태를 바꿨어요"


EDITABLE = ("company", "role", "deadline_date", "deadline_time", "rolling", "employment", "location", "stack", "summary", "next", "url")


def update(pid: str, fields: dict) -> str:
    if not str(pid).startswith("db:"):
        raise StoreError(400, "앱에 등록한 공고(db: 로 시작)만 고칠 수 있어요. 대시보드 md 공고는 md에서 고쳐 주세요")
    items = load()
    p = next((x for x in items if x["id"] == pid), None)
    if p is None:
        raise StoreError(404, "공고를 찾지 못했어요")
    changed = []
    for k, v in fields.items():
        if k in EDITABLE and p.get(k) != v:
            p[k] = v
            changed.append(k)
    if not changed:
        return "바뀐 내용이 없어요"
    _save(items)
    return f"{p['company']} · {', '.join(changed)} 수정했어요"


def remove(pid: str) -> str:
    items = load()
    rest = [p for p in items if p["id"] != pid]
    if len(rest) == len(items):
        raise StoreError(404, "공고를 찾지 못했어요")
    _save(rest)
    return "삭제했어요"


def as_posting(p: dict) -> dict:
    """parse.Postings 가 쓰는 모양으로 바꾼다."""
    dl_date = p.get("deadline_date")
    if dl_date and re.match(r"\d{4}-\d{2}-\d{2}$", dl_date):
        deadline = {"kind": "fixed", "date": dl_date, "time": p.get("deadline_time"), "unconfirmed": not p.get("deadline_time")}
    elif p.get("rolling"):
        deadline = {"kind": "rolling", "date": None, "time": None, "unconfirmed": True, "label": "수시·상시채용"}
    else:
        deadline = {"kind": "unknown", "date": None, "time": None, "unconfirmed": True}
    from parse import norm
    state = p.get("state", "none")
    detail = edit.ACTIONS[state] if state in STAGE_OF and state != "reset" else None
    state = STAGE_OF.get(state, state)
    return {
        "key": p["id"], "company": p["company"], "role": p["role"], "analysis": "", "essay": "", "essayLevel": 0,
        "portfolio": "", "submit": {"none": "", "submitted": "제출 완료", "passed": "서류 합격", "rejected": "탈락",
                                     "dropped": "지원 제외", "skipped": "지원 안 함"}.get(state, "") if not detail else detail["submit"],
        "submitState": state, "next": detail["next"] if detail else p.get("next") or "", "doc": None, "docs": {}, "url": p.get("url"),
        "priority": False, "note": " · ".join(x for x in [p.get("summary"), p.get("location"), p.get("employment")] if x),
        "editable": True, "deadline": deadline, "stack": p.get("stack") or [], "source": "db",
        "_cn": norm(p["company"]), "_rn": norm(p["role"]),
    }
