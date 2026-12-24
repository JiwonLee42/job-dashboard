"""공고 저장소: 대시보드 md 없이도 공고를 관리한다(노션 데이터베이스처럼 한 줄이 공고 하나).

`<data-dir>/postings.json` 에 JSON 으로 저장한다. md 에 이미 있는 공고와 겹치면 md 쪽을 우선한다.
"""
import json
import re
import shutil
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
    """저장한 공고. 파일이 깨졌으면 빈 목록으로 넘기지 않는다. 넘기면 다음 저장 때 예전 공고가 덮어써진다."""
    try:
        items = json.loads(_file().read_text(encoding="utf-8"))
        if not isinstance(items, list):
            raise ValueError
        return items
    except FileNotFoundError:
        return []
    except ValueError:
        copy = _file().with_suffix(".broken")
        if not copy.exists():  # 처음 깨진 상태를 남겨 둔다
            shutil.copyfile(_file(), copy)
        raise StoreError(500, f"공고 저장 파일이 깨져서 저장을 멈췄어요. {copy} 에 복사해 뒀어요. {_file().name} 을 고치거나 지우면 다시 저장돼요")
    except OSError:
        raise StoreError(500, f"공고 저장 파일을 읽지 못해서 저장을 멈췄어요. {_file()}")


def _save(items: list) -> None:
    edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _file().with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(_file())


def _check(fields: dict) -> None:
    """비어 있는 이름과 날짜가 아닌 마감일은 저장하지 않는다. 저장하면 목록과 일정 계산이 깨진다."""
    for key, label in (("company", "회사"), ("role", "직무")):
        if key in fields and not str(fields[key] or "").strip():
            raise StoreError(400, f"{label}를 적어 주세요")
    for key, fmt, label in (("deadline_date", "%Y-%m-%d", "마감일"), ("deadline_time", "%H:%M", "마감 시각")):
        if fields.get(key):
            try:
                datetime.strptime(str(fields[key]), fmt)
            except ValueError:
                raise StoreError(400, f"{label} 형식이 올바르지 않아요")


def _clean_url(fields: dict) -> None:
    """링크는 http, https 만 저장한다. javascript: 같은 주소가 링크로 그려지면 누를 때 실행된다."""
    url = str(fields.get("url") or "").strip()
    if not url:
        return
    if re.match(r"(?i)[\w-]+(\.[\w-]+)+(/|\?|$)", url):
        url = "https://" + url
    host = re.match(r"(?i)https?://([^/?#\s]+)[^\s]*$", url)
    if not host or not re.fullmatch(r"(?:[^@]*@)?(?:[\w-]+\.)+[\w-]{2,}(?::\d+)?|localhost(?::\d+)?", host.group(1)):
        raise StoreError(400, "링크는 https://example.com 같은 주소로 적어 주세요")
    fields["url"] = url


def _taken(company: str, role: str, pid: str = "") -> bool:
    """다른 공고가 같은 이름이면 화면에서 하나로 합쳐져 사라지므로 저장하지 않는다."""
    import parse
    name = parse.norm(f"{company} / {role}")
    others = [(p["id"], p["company"], p["role"]) for p in load()]
    try:
        others += [(p["id"], p["company"], p["role"]) for p in parse.build()["postings"]]
    except OSError:  # 대시보드 md 가 없으면 앱에 저장한 공고만 본다
        pass
    return any(i != pid and parse.norm(f"{c} / {r}") == name for i, c, r in others)


def add(fields: dict) -> dict:
    _check({"company": None, "role": None, **fields})
    _clean_url(fields)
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


EDITABLE = ("company", "role", "deadline_date", "deadline_time", "rolling", "employment", "location", "stack", "summary", "next", "url",
            "duties", "qualifications", "preferred", "expected_questions")


def update(pid: str, fields: dict) -> str:
    if not str(pid).startswith("db:"):
        raise StoreError(400, "앱에 등록한 공고(db: 로 시작)만 고칠 수 있어요. 대시보드 md 공고는 md에서 고쳐 주세요")
    items = load()
    p = next((x for x in items if x["id"] == pid), None)
    if p is None:
        raise StoreError(404, "공고를 찾지 못했어요")
    _check(fields)
    _clean_url(fields)
    company, role = fields.get("company", p["company"]), fields.get("role", p["role"])
    if (company, role) != (p["company"], p["role"]) and _taken(company, role, pid):
        raise StoreError(409, f"이미 있는 공고예요: {company} · {role}")
    if fields.get("rolling") and not fields.get("deadline_date"):  # 상시모집으로 바꾸면 예전 마감일을 지운다
        fields = {**fields, "deadline_date": None, "deadline_time": None}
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
    import essay
    started = essay.started()
    state = p.get("state", "none")
    detail = edit.ACTIONS[state] if state in STAGE_OF and state != "reset" else None
    state = STAGE_OF.get(state, state)
    return {
        "key": p["id"], "company": p["company"], "role": p["role"], "analysis": "", "essay": "작성 중" if p["id"] in started else "미착수", "essayLevel": int(p["id"] in started),
        "rolling": bool(p.get("rolling")),
        **{k: p.get(k) or [] for k in ("duties", "qualifications", "preferred", "expected_questions")},
        "portfolio": "", "submit": {"none": "", "submitted": "제출 완료", "passed": "서류 합격", "rejected": "탈락",
                                     "dropped": "지원 제외", "skipped": "지원 안 함"}.get(state, "") if not detail else detail["submit"],
        "submitState": state, "next": detail["next"] if detail else p.get("next") or "", "doc": None, "docs": {}, "url": p.get("url"),
        "priority": False, "note": " · ".join(x for x in [p.get("summary"), p.get("location"), p.get("employment")] if x),
        "editable": True, "deadline": deadline, "stack": p.get("stack") or [], "source": "db",
        "_cn": norm(p["company"]), "_rn": norm(p["role"]),
    }
