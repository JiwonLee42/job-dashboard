"""경험·문항 은행: 어떤 경험을 어느 공고에 썼는지, 공고 자소서 문항을 유형별로 묶고 비슷한 기존 답(문항유형_색인.md)을 붙인다."""
import difflib
import re
from pathlib import Path
from urllib.parse import unquote

import parse
import posting

INDEX_REL = "02_applications/마스터_자소서/문항유형_색인.md"
# 문항 글에 나오는 말 → 색인의 유형(## 제목 앞부분). 위에서부터 먼저 맞는 것
TYPE_RULES = [
    ("AI 도구 활용", r"AI|인공지능|생성형|LLM|ChatGPT|GPT"),
    ("지원동기 · 입사 후 포부", r"지원\s*동기|지원한\s*이유|입사\s*후|포부|비전|커리어|왜\s*\S+에"),
    ("성장과정 · 성격 장단점", r"성장\s*과정|성격|장\s*단점|가치관|좌우명|생활\s*신조|본인을\s*소개"),
    ("낯선 환경 · 협업 · 팀워크 · 적응", r"협업|팀워크|팀\s*프로젝트|갈등|소통|낯선|새로운\s*환경|적응|다양한\s*사람|조직"),
    ("문제 해결 · 어려움 극복 · 실패", r"문제\s*해결|어려움|극복|실패|위기|난관|장애|해결한"),
    ("자발적으로 다른 방식 · 주도성 · 책임", r"자발|주도|책임|다른\s*방식|새로운\s*방식|개선|도전|창의|혁신"),
    ("목표 달성 · 성과 · 노력", r"목표|성과|노력|달성|열정|몰입|최선"),
    ("직무 역량 · 차별화 강점", r"역량|강점|전문성|기술|경험을\s*기술|차별|준비|프로젝트|기여|오픈소스"),
]


JUNK = re.compile(r"^문항\s*\d+\s*\[|^문항 전|없습니다|후보\s*소재|^본인만 아는")


def classify(q: str) -> str:
    for t, pat in TYPE_RULES:
        if re.search(pat, q, re.I):
            return t
    return "기타"


def _index():
    """문항유형_색인.md 를 유형별 행으로 읽는다."""
    path = parse.ROOT / INDEX_REL
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8")
    out = []
    for m in re.finditer(r"^##\s+(.+?)\n(.*?)(?=^##\s|\Z)", text, re.M | re.S):
        title, body = m.group(1).strip(), m.group(2)
        rows = []
        for r in parse.table(body):
            if len(r) < 4:
                continue
            link = re.search(r"\[([^\]]+)\]\(([^)]+)\)", r[3])
            target = None
            if link and not link.group(2).startswith(("file:", "http")):
                rel = (path.parent / unquote(link.group(2).split("#")[0])).resolve()
                try:
                    target = rel.relative_to(parse.ROOT.resolve()).as_posix() if rel.is_file() else None
                except ValueError:
                    target = None
            rows.append({"status": parse.clean(r[0]), "projects": [s.strip() for s in re.split(r"[,，]", parse.clean(r[1])) if s.strip()],
                         "summary": parse.clean(r[2]), "label": link.group(1) if link else parse.clean(r[3]), "path": target})
        if rows and any(title.startswith(t.split(" · ")[0]) for t, _ in TYPE_RULES):
            out.append({"type": title, "rows": rows})
    return out


def _sim(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, re.sub(r"\s+", "", a), re.sub(r"\s+", "", b), autojunk=False).ratio()


def build(posts) -> dict:
    projects = posting._project_names()
    exp = {n: {"name": n, "uses": [], "index": 0} for n in projects}
    questions = []
    for p in posts:
        if not p.get("doc") or p.get("submitState") in ("skipped", "dropped"):
            continue
        try:
            d = posting.detail(p["doc"])
        except Exception:
            continue
        o = parse.outcome({**p, "_log": p.get("log", [])})
        who = {"id": p["id"], "company": p["company"], "role": p.get("role", ""), "result": o["doc"] if o["applied"] else "none"}
        for i, e in enumerate(d["experiences"]):
            name = next((n for n in projects if n in e["name"]), None)
            if name and not any(u["id"] == p["id"] for u in exp[name]["uses"]):  # 한 공고에서 같은 경험은 한 번만
                exp[name]["uses"].append({**who, "rank": i + 1, "why": e["why"]})
        for q in d["questions"]:
            text = q["question"] or q["title"]
            if text and not JUNK.search(text) and len(re.sub(r"\s", "", text)) >= 10:
                questions.append({**who, "question": text, "limit": q["limit"], "count": q["count"], "doc": d["questionsDoc"], "type": classify(text)})

    index = _index()
    for t in index:
        for r in t["rows"]:
            for n in projects:
                if any(n in s for s in r["projects"]):
                    exp[n]["index"] += 1
    experiences = []
    for e in exp.values():
        applied = [u for u in e["uses"] if u["result"] != "none"]
        passed = sum(u["result"] == "passed" for u in applied)
        decided = sum(u["result"] in ("passed", "rejected") for u in applied)
        e.update(count=len(e["uses"]), main=sum(u["rank"] == 1 for u in e["uses"]), passed=passed, decided=decided,
                 rate=round(passed / decided * 100) if decided else None)
        if e["count"] or e["index"]:
            experiences.append(e)
    experiences.sort(key=lambda e: (-e["count"], -e["index"], e["name"]))

    # 비슷한 문항: 같은 유형 안에서 글이 많이 겹치는 다른 공고 문항(최대 3개)
    for q in questions:
        sims = sorted(((round(_sim(q["question"], o["question"]) * 100), o) for o in questions
                       if o is not q and o["id"] != q["id"] and o["type"] == q["type"]), key=lambda x: -x[0])
        q["similar"] = [{"company": o["company"], "question": o["question"], "score": s, "doc": o["doc"]} for s, o in sims[:3] if s >= 35]

    types = []
    for t, _ in TYPE_RULES + [("기타", "")]:
        idx = next((x for x in index if x["type"].startswith(t.split(" · ")[0])), None)
        qs = [q for q in questions if q["type"] == t]
        if qs or idx:
            types.append({"type": t, "questions": qs, "answers": idx["rows"] if idx else []})
    return {"experiences": experiences, "types": types, "indexDoc": INDEX_REL if (parse.ROOT / INDEX_REL).is_file() else None,
            "questionCount": len(questions)}
