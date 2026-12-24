"""00_마스터_현황/대시보드.md 를 읽어 웹 대시보드용 JSON 구조로 바꾼다.

원본은 항상 마크다운이다. 여기서는 표·체크리스트를 읽기만 하고 파일을 고치지 않는다.
"""
import os
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DASHBOARD = ROOT / "00_마스터_현황" / "대시보드.md"
JOB_LIST_REL = Path("02_applications") / "공고별_지원" / "공고_목록.md"  # ROOT 기준 상대 경로


# ---------- 텍스트 정리 ----------

def clean(s: str) -> str:
    s = re.sub(r"\[\[([^\]|]*)\|([^\]]*)\]\]", r"\2", s)
    s = re.sub(r"\[\[([^\]]*)\]\]", lambda m: m.group(1).rsplit("/", 1)[-1], s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = s.replace("**", "").replace("`", "")
    s = re.sub(r"⏰|⚠️|★", "", s)
    return re.sub(r"\s+", " ", s).strip()


def next_step(s: str) -> str:
    """'D-2. 문항 확인' 처럼 md 작성 시점의 D-day 접두는 뗀다. 화면이 오늘 기준으로 다시 계산한다."""
    return re.sub(r"^D-\d+\.?\s*", "", clean(s))


def norm(s: str) -> str:
    return re.sub(r"[\s·/()\-_.,]", "", clean(s)).lower()


def split_label(label: str):
    """'회사 / 직무' → (회사, 직무)."""
    company, _, role = clean(label).partition(" / ")
    return company.strip(), role.strip()


# ---------- 마크다운 구조 ----------

def frontmatter(text: str) -> dict:
    m = re.match(r"---\n(.*?)\n---", text, re.S)
    out = {}
    if m:
        for line in m.group(1).splitlines():
            k, _, v = line.partition(":")
            out[k.strip()] = v.strip()
    return out


def section(text: str, heading: str) -> str:
    """`## 제목` / `### 제목` 아래 본문을 같은 깊이 이하의 다음 제목 직전까지 돌려준다."""
    m = re.search(rf"^(#{{2,3}}) (?:[^\w\s]+\s*)?{re.escape(heading)}[^\n]*\n", text, re.M)
    if not m:
        return ""
    depth = len(m.group(1))
    rest = text[m.end():]
    end = re.search(rf"^#{{2,{depth}}} ", rest, re.M)
    return rest[: end.start()] if end else rest


def table(body: str):
    """첫 표를 헤더 제외 행 목록으로 돌려준다. 셀은 원문 그대로(마크다운 포함)."""
    rows = []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        line = re.sub(r"\[\[([^\]|]*)\|([^\]]*)\]\]", r"[[\1│\2]]", line).replace("\\|", "\0")  # \| 는 칸 구분이 아니라 글자다
        cells = [c.strip().replace("│", "|").replace("\0", "|") for c in line.strip("|").split("|")]
        if all(re.fullmatch(r":?-{2,}:?", c) or c == "" for c in cells):
            continue
        rows.append(cells)
    return rows[1:] if rows else []


def wikilink_doc(cell: str):
    m = re.search(r"\[\[([^\]|]+)", cell)
    if not m:
        return None
    target = os.path.normpath(os.path.join(DASHBOARD.parent, m.group(1).strip()))
    path = Path(target)
    if path.suffix != ".md":
        path = path.with_name(path.name + ".md")
    if path.is_file() and ROOT in path.parents:
        return path.relative_to(ROOT).as_posix()
    return None


def markdown_doc(cell: str, kind: str):
    """대시보드 표 안의 일반 Markdown 링크를 해당 준비 문서로 연결한다."""
    if kind != "portfolio":
        return None
    m = re.search(r"\[[^\]]+\]\(([^)]+)\)", cell)
    if not m:
        return None
    rel = m.group(1).split("#", 1)[0]
    hit = (DASHBOARD.parent / rel).resolve()
    try:
        return hit.relative_to(ROOT).as_posix() if hit.is_file() else None
    except ValueError:
        return None


# 공고 폴더 안의 문서를 종류별로 찾는다. 대시보드 표의 연결 칸 문서(doc)가 있는 폴더를 기준으로,
# 직무분석·자소서·지원전략·기업분석·포트폴리오 문서를 칩에서 바로 열 수 있게 경로(ROOT 기준)를 돌려준다.
DOC_KINDS = {
    "analysis": ["직무분석.md", "역량분석.md", "직무검토.md", "역량구조분석.md", "Fit진단.md"],
    "essay": ["자소서_작성본.md", "자소서_초안.md", "초안/자소서_초안.md", "final.md", "자소서_소재초안.md", "자소서_문항.md"],
    "strategy": ["지원전략.md"],
    "company": ["기업분석.md"],
    "portfolio": ["포트폴리오.md"],
}


def find_docs(doc_rel):
    if not doc_rel:
        return {}
    doc = ROOT / doc_rel
    folder = doc.parent
    out = {}
    if folder.name == "drafts":  # 폴더 없이 drafts 에 낱개로 있는 문서: 그 문서 하나가 자소서 소재다
        return {"essay": doc_rel}
    folders = [folder] + ([folder.parent] if folder.name in ("초안", "sample", "samples") else [])  # 초안 폴더의 문서면 공고 폴더도 본다
    for kind, names in DOC_KINDS.items():
        for base in folders:
            hit = next((base / n for n in names if (base / n).is_file()), None)
            if hit:
                out[kind] = hit.relative_to(ROOT).as_posix()
                break
    return out


# ---------- 날짜 ----------

def parse_deadline(cell: str, year: int, today_month: int):
    """'09-20 23:59' / '09-20(시간 확인 필요)' → dict. 못 읽으면 None."""
    text = clean(cell)
    m = re.search(r"(?<!\d)(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?!\d)(?:\s+(\d{1,2}):(\d{2}))?", text)
    if not m:
        return None
    month, day = int(m.group(2)), int(m.group(3))
    y = int(m.group(1)) if m.group(1) else (year + 1 if month < today_month - 6 else year)
    hh, mm = m.group(4), m.group(5)
    try:
        datetime(y, month, day, int(hh or 0), int(mm or 0))
    except ValueError:
        return None
    return {
        "kind": "fixed",
        "date": f"{y:04d}-{month:02d}-{day:02d}",
        "time": f"{int(hh):02d}:{mm}" if hh else None,
        "unconfirmed": "확인" in text or not hh,
    }


def real_date(y, month, day, hh=None, mm=None) -> bool:
    try:
        datetime(y, month, day, int(hh or 0), int(mm or 0))
        return True
    except ValueError:
        return False


def parse_event_when(cell: str, year: int, today_month: int):
    """전형 일정 날짜 칸 → {date, time, range}. 2026-09-25 14:00 / 09-25 14:00 / 9/25 / 09-25 ~ 09-27 등. 못 읽으면 None."""
    text = clean(cell)
    m = re.search(r"(?:(\d{4})[-./])?(\d{1,2})[-./](\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?", text)
    if not m:
        return None
    month, day = int(m.group(2)), int(m.group(3))
    y = int(m.group(1)) if m.group(1) else (year + 1 if month < today_month - 6 else year)
    if not real_date(y, month, day, m.group(4), m.group(5)):
        return None
    return {
        "date": f"{y:04d}-{month:02d}-{day:02d}",
        "time": f"{int(m.group(4)):02d}:{m.group(5)}" if m.group(4) else None,
        "range": "~" in text or "–" in text,
    }


# ---------- 공고 병합 ----------

def essay_level(text: str) -> int:
    if "미착수" in text:
        return 0
    if "제출본" in text:
        return 3
    if any(k in text for k in ("초안", "소재", "/4", "완료")):
        return 2
    if "문항" in text:
        return 1
    return 0


def submit_state(text: str) -> str:
    """제출 칸 문구 → passed | rejected | submitted | skipped(마감 후 미지원) | dropped(지원 제외) | none.

    문구는 scripts/deadline_alert.py 의 RESOLVED_MARKERS(제출 완료·서류탈락·보류·마감)와 맞춰 두었다.
    """
    if "탈락" in text or "불합격" in text:
        return "rejected"
    if re.search(r"합격(?!자?\s*(발표|여부))", text):
        return "passed"
    if "제출 완료" in text:
        return "submitted"
    if "미지원" in text:
        return "skipped"
    if "보류" in text:
        return "dropped"
    return "none"


class Postings:
    def __init__(self):
        self.items = []

    def find(self, label: str):
        company, role = split_label(label)
        key = norm(label)
        for p in self.items:
            if p["key"] == key:
                return p
        cn = norm(company)
        cands = [p for p in self.items if p["_cn"].startswith(cn) or cn.startswith(p["_cn"])]
        if len(cands) == 1:
            return cands[0]
        rn = norm(role)
        cands = [p for p in cands if rn and (rn in p["_rn"] or p["_rn"] in rn)]
        return cands[0] if len(cands) == 1 else None

    def get_or_create(self, label: str, exact: bool = False):
        p = None
        if exact:
            p = next((x for x in self.items if x["key"] == norm(label)), None)
        else:
            p = self.find(label)
        if p:
            return p
        company, role = split_label(label)
        p = {
            "key": norm(label), "company": company, "role": role,
            "analysis": "", "essay": "", "essayLevel": 0, "portfolio": "",
            "submit": "", "submitState": "none", "next": "", "doc": None,
            "url": None, "priority": False, "note": "", "editable": False,
            "deadline": {"kind": "unknown", "date": None, "time": None, "unconfirmed": True},
            "_cn": norm(company), "_rn": norm(role),
        }
        self.items.append(p)
        return p


def load_job_urls():
    job_list = ROOT / JOB_LIST_REL
    if not job_list.is_file():
        return []
    out = []
    for row in table(job_list.read_text(encoding="utf-8")):
        if len(row) < 7:
            continue
        m = re.search(r"\((https?://[^)\s]+)\)", row[6])
        if m:
            out.append((norm(row[1]), norm(row[3]), m.group(1)))
    return out


def attach_urls(postings, urls):
    for p in postings:
        cands = [u for u in urls if u[0] and (p["_cn"].startswith(u[0]) or u[0].startswith(p["_cn"]))]
        if len(cands) > 1:
            cands = [u for u in cands if u[1] and (u[1] in p["_rn"] or p["_rn"] in u[1])]
        if len(cands) == 1:
            p["url"] = cands[0][2]


# ---------- 옵시디언 ----------

VAULT_NAME = None  # --vault-name 으로 덮어쓴다. 기본은 .obsidian 폴더가 있는 폴더 이름


def obsidian_info():
    """ROOT 가 옵시디언 볼트 안에 있으면 obsidian:// 링크를 만들 때 쓸 정보를 돌려준다. 아니면 None."""
    for d in [ROOT, *ROOT.parents]:
        if (d / ".obsidian").is_dir():
            rel = ROOT.relative_to(d).as_posix()
            return {"vault": VAULT_NAME or d.name, "base": "" if rel == "." else rel + "/"}
    return None


# ---------- 메인 ----------

DATE_BITS = [
    r"오늘\s*\(?\d{1,2}-\d{1,2}\)?(?:\s*\d{1,2}:\d{2})?(?:까지)?",
    r"\d{1,2}-\d{1,2}(?:~\d{1,2})?(?:\([^)]*\))?(?:\s*\d{1,2}:\d{2}(?:~\d{1,2}:\d{2})?)?(?:\([^)]*\))?(?:까지)?",
    r"\((?:공식 )?마감[^)]*\)", r"\([^)]*(?:상시채용|자체 목표)[^)]*\)",
]


def todo_item(raw: str, done: bool, posts, year: int) -> dict:
    """‘지금 할 일’ 한 줄을 날짜 · 회사 · 직무 · 할 일 · 상세로 나눈다. 못 나누면 원문을 할 일로 둔다."""
    m = re.match(r"\s*(?:[^\w*]*\s*)?\*\*(.+?)\*\*\s*(?:[—–-]\s*)?(.*)$", raw)
    if m:
        head, rest = m.group(1), m.group(2)
    else:
        head, _, rest = raw.partition(" — ")
    head_c, detail = clean(head), clean(rest)
    dm = re.search(r"(\d{1,2})-(\d{1,2})", head_c)
    date_iso = f"{year}-{int(dm.group(1)):02d}-{int(dm.group(2)):02d}" if dm and real_date(year, int(dm.group(1)), int(dm.group(2))) else None
    tm = re.search(r"\b(\d{1,2}:\d{2})", re.sub(r"\((?:공식 )?마감[^)]*\)", "", head_c))
    official = re.search(r"공식 마감 ([^,)]+)", head_c)
    # 회사: 공고 표에 있는 회사 이름이 들어 있으면 가장 긴 것을 고른다
    norm_head = norm(head_c)
    hits = [p for p in posts.items if p["_cn"] and len(p["_cn"]) >= 2 and p["_cn"] in norm_head]
    names = {p["_cn"] for p in hits}
    longest = max(names, key=len) if names else ""
    # 여러 회사를 묶은 줄(예: 마감 지남 12건)은 한 회사에 붙이지 않는다
    many = len([c for c in names if c not in longest]) >= 1
    post = None if (not hits or many) else max(hits, key=lambda p: len(p["_cn"]))
    action = head_c
    for pat in DATE_BITS:
        action = re.sub(pat, " ", action)
    if post:
        action = action.replace(post["company"], " ")
    action = re.sub(r"[✅⛔🧪📝]", " ", action)
    action = re.sub(r"\s+", " ", action).strip(" -—·,:")
    return {
        "text": clean(raw), "done": done,
        "action": action if action and not (post and norm(action) and norm(action) in norm(post["role"])) else ("지원 준비" if post else head_c), "detail": detail,
        "date": date_iso, "time": tm.group(1) if tm else None,
        "official": official.group(1).strip() if official else None,
        "company": post["company"] if post else None, "role": post["role"] if post else None,
        "postId": post["key"] if post else None,
    }


FIT_BANDS = [("85점 이상", 85), ("75~84점", 75), ("74점 이하", 0)]


def outcome(p) -> dict:
    """공고 한 건의 결과: applied(제출함) · doc(passed|rejected|waiting) · final(최종합격)."""
    logs = p.get("_log", [])
    texts = [p.get("submit", ""), p.get("next", "")] + [e["event"] + " " + e["next"] for e in logs]
    blob = re.sub(r"합격자?\s*(발표|여부)", "발표", " ".join(texts).replace("서류 합격", "서류합격"))
    blob = re.sub(r"서류[^,()]*통과\s*(시|하면|여부|발표)", "", blob)  # 아직 통과하지 않은 말
    final = "최종합격" in blob
    passed = (final or "서류합격" in blob or p.get("submitState") == "passed"
              or bool(re.search(r"서류[^,()]*통과", blob)))
    rejected = not passed and ("탈락" in blob or p.get("submitState") == "rejected")
    applied = passed or rejected or "제출 완료" in blob or p.get("submitState") == "submitted"
    tailor = next((e.get("tailor") for e in reversed(logs) if e.get("tailor") in ("범용", "부분", "완전")), None)
    fit = re.search(r"Fit\s*(?:약\s*)?(\d{2,3})", p.get("analysis", ""))
    return {
        "applied": applied, "final": final,
        "doc": "passed" if passed else "rejected" if rejected else "waiting",
        "tailor": tailor, "fit": int(fit.group(1)) if fit else None,
    }


def rate_row(label: str, outs) -> dict:
    outs = [o for o in outs if o["applied"]]
    passed = sum(o["doc"] == "passed" for o in outs)
    rejected = sum(o["doc"] == "rejected" for o in outs)
    decided = passed + rejected
    return {
        "label": label, "applied": len(outs), "passed": passed, "rejected": rejected,
        "waiting": len(outs) - decided, "final": sum(o["final"] for o in outs),
        "rate": round(passed / decided * 100) if decided else None,
    }


def result_stats(items) -> dict:
    """제출 → 서류 결과 → 최종합격 통과율. 결과가 나온 건만 분모로 쓴다(대기 중은 따로 센다)."""
    counted = [p for p in items if p.get("submitState") not in ("dropped", "skipped")]
    outs = [outcome(p) for p in counted]
    tailor = [rate_row(t, [o for o in outs if o["tailor"] == t]) for t in ("범용", "부분", "완전")]
    tailor.append(rate_row("기록 없음", [o for o in outs if o["tailor"] is None]))
    fit, prev = [], 1000
    for label, low in FIT_BANDS:
        fit.append(rate_row(label, [o for o in outs if o["fit"] is not None and low <= o["fit"] < prev]))
        prev = low
    fit.append(rate_row("점수 없음", [o for o in outs if o["fit"] is None]))
    total = rate_row("전체", outs)
    # 서류는 통과했지만 뒤 전형에서 떨어진 건. 서류 통과 수와 합격 수가 다른 이유를 화면에 적는다
    total["later"] = sum(o["doc"] == "passed" for p, o in zip(counted, outs) if p.get("submitState") == "rejected")
    return {"total": total, "byTailor": tailor, "byFit": fit}


def build() -> dict:
    text = DASHBOARD.read_text(encoding="utf-8")
    meta = frontmatter(text)
    updated = meta.get("updated", "")
    year = int(updated[:4]) if updated[:4].isdigit() else 2026
    month = int(updated[5:7]) if updated[5:7].isdigit() else 1

    posts = Postings()

    # 1) 공고별 진행 현황 — 기준 표
    for r in table(section(text, "공고별 진행 현황")):
        if len(r) < 7:
            continue
        p = posts.get_or_create(r[0], exact=True)
        next_text = next_step(r[5])
        state = submit_state(r[4])
        if state == "submitted" and "서류 합격" in next_text.replace("서류합격", "서류 합격"):
            state = "passed"
        docs = find_docs(wikilink_doc(r[6]))
        portfolio_doc = markdown_doc(r[3], "portfolio")
        if portfolio_doc:
            docs["portfolio"] = portfolio_doc
        p.update(
            analysis=clean(r[1]), essay=clean(r[2]), essayLevel=essay_level(r[2]),
            portfolio=clean(r[3]), submit=clean(r[4]), submitState=state,
            next=next_text, doc=wikilink_doc(r[6]), docs=docs, editable=True,
        )

    # 2) 다가오는 마감
    for r in table(section(text, "다가오는 마감")):
        if len(r) < 4:
            continue
        p = posts.get_or_create(r[1])
        d = parse_deadline(r[0], year, month)
        if d:
            p["deadline"] = d
        # 마감 표의 ‘남은 준비’가 더 자세하면 그걸 쓰되, 제출·탈락·제외 등으로 정리된 공고는 처리 결과(다음 한 단계)를 그대로 둔다
        if p["submitState"] == "none" and (not p["next"] or len(next_step(r[3])) > len(p["next"])):
            p["next"] = next_step(r[3])
        if not p["portfolio"]:
            p["portfolio"] = clean(r[2])

    # 3) 마감 지남 · 제출 여부 미확인
    for r in table(section(text, "마감 지남")):
        if len(r) < 2:
            continue
        p = posts.get_or_create(r[1])
        d = parse_deadline(r[0], year, month)
        if d:
            p["deadline"] = d
        if len(r) > 2:
            p["note"] = clean(r[2])

    # 4) 마감 미정·수시채용
    for r in table(section(text, "마감 미정·수시채용")):
        if len(r) < 3:
            continue
        p = posts.get_or_create(r[0])
        state = clean(r[1])
        p["deadline"] = {
            "kind": "unknown" if "확인 안 됨" in state else "rolling",
            "date": None, "time": None, "unconfirmed": True, "label": state,
        }
        p["note"] = clean(r[2])

    # 5) 전형 일정 — 서류 통과 뒤 코딩테스트·면접 등. 강조하지 않는 참고 정보라 통계에는 넣지 않는다.
    process = []
    for r in table(section(text, "전형 일정")):
        if len(r) < 3 or not clean(r[1]):
            continue
        when = parse_event_when(r[0], year, month)
        p = posts.find(r[1])
        company, role = split_label(r[1])
        process.append({
            "date": when["date"] if when else None,
            "time": when["time"] if when else None,
            "range": bool(when and when["range"]),
            "raw": clean(r[0]),
            "label": clean(r[1]),
            "company": p["company"] if p else company,
            "role": p["role"] if p else role,
            "kind": clean(r[2]),
            "note": clean(r[3]) if len(r) > 3 else "",
            "id": p["key"] if p else None,
            "doc": p["doc"] if p else None,
        })
    process.sort(key=lambda e: (e["date"] is None, e["date"] or "", e["time"] or "99:99"))

    # 6) 우선순위 표시
    priority = []
    m = re.search(r"우선순위 상[^:：\n]*[:：]\s*([^\n]+)", text)
    if m:
        names = re.split(r"\.(?:\s|$)", clean(m.group(1)))[0]
        priority = [n.strip() for n in names.split(",") if n.strip()]
    for p in posts.items:
        if any(norm(n) and (p["_cn"].startswith(norm(n)) or norm(n).startswith(p["_cn"])) for n in priority):
            p["priority"] = True

    # 7) 공고 저장소(AI로 넣은 공고). md 에 같은 공고가 있으면 md 를 따른다.
    import store
    notice = ""
    try:
        saved = store.load()
    except store.StoreError as e:  # md 공고는 계속 보여 주고, 화면 위에 알린다
        saved, notice = [], str(e)
    # 이름이 똑같을 때만 같은 공고로 본다. 앞부분만 비교하면 카카오와 카카오뱅크처럼 다른 회사의 공고가 사라진다
    known = {p["key"] for p in posts.items}
    for sp in saved:
        if norm(f"{sp['company']} / {sp['role']}") not in known:
            posts.items.append(store.as_posting(sp))

    attach_urls(posts.items, load_job_urls())

    # 날짜 없는 공고는 두지 않는다: 상시모집이거나 마감을 모르면 올해 12월 31일로 둔다
    year_end = f"{datetime.now().year}-12-31"
    for p in posts.items:
        d = p["deadline"]
        if d.get("kind") != "fixed" or not d.get("date"):
            p["deadline"] = {"kind": "fixed", "date": year_end, "time": None, "unconfirmed": False, "long": True, "rolling": d.get("kind") == "rolling"}

    # 앱에 저장한 공고의 전형 일정도 그 공고와 잇는다
    for e in process:
        if e["id"] is None:
            p = posts.find(e["label"])
            if p:
                e.update(id=p["key"], company=p["company"], role=p["role"])

    # 상단 요약
    header = re.search(r"\*\*지금 할 일:\*\*\s*([^\n]+)", text)
    todo = [
        todo_item(m.group(2), m.group(1).lower() == "x", posts, year)
        for m in re.finditer(r"^- \[([ xX])\] (.+)$", section(text, "지금 할 일"), re.M)
    ]
    progress = []
    for r in table(section(text, "한눈에 보기")):
        pct = re.search(r"(\d+)\s*%", r[-1]) if r else None
        if len(r) >= 4 and pct:
            progress.append({"area": clean(r[0]), "done": clean(r[1]), "left": clean(r[2]), "pct": int(pct.group(1))})

    log = []
    for r in table(section(text, "제출·결과 기록")):
        if len(r) >= 4:
            entry = {"date": clean(r[0]), "who": clean(r[1]), "event": clean(r[2]), "next": clean(r[3])}
            if len(r) >= 7:
                entry.update(resume=clean(r[4]), portfolio=clean(r[5]), tailor=clean(r[6]))
            log.append(entry)
            dm = re.search(r"(\d{4}-\d{2}-\d{2})", entry["date"])
            target = posts.find(r[1])
            if target is not None and dm:
                target["loggedOn"] = dm.group(1)
            if target is not None:
                target.setdefault("_log", []).append(entry)
    # 서류 합격 기록이 있는데 제출 상태로 남은 공고는 합격 단계로 본다. 모든 화면의 숫자가 이 상태를 쓴다
    for p in posts.items:
        if p.get("submitState") == "submitted" and outcome(p)["doc"] == "passed":
            p["submitState"] = "passed"
    results = result_stats(posts.items)
    items = []
    for p in posts.items:
        item = {k: v for k, v in p.items() if not k.startswith("_")}
        item["id"] = item.pop("key")
        if not re.match(r"(?i)https?://", str(item.get("url") or "")):
            item["url"] = None
        item.setdefault("loggedOn", None)
        item["log"] = p.get("_log", [])
        item["docs"] = {**find_docs(item.get("doc")), **item.get("docs", {})}
        items.append(item)

    return {
        "notice": notice,
        "updated": updated,
        "focus": meta.get("focus", ""),
        "headline": clean(header.group(1)) if header else "",
        "todo": todo,
        "progress": progress,
        "priority": priority,
        "postings": items,
        "process": process,
        "log": log,
        "results": results,
        "obsidian": obsidian_info(),
    }


if __name__ == "__main__":
    import json
    print(json.dumps(build(), ensure_ascii=False, indent=2))
