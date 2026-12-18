"""자소서 블록: 내가 쓴 문단을 마크다운에서 읽어 유형·출처와 함께 돌려준다. 새 저장소는 만들지 않는다.

읽는 곳(작업공간 루트 기준)
  02_applications/마스터_자소서/**/*.md        (문항유형_색인.md 제외)
  02_applications/공고별_지원/*/자소서_*.md    (문항·작성본·초안)

블록이 되는 것
  1) 한 줄 주석 바로 뒤의 문단들:  <!-- block: 유형 | 프로젝트 | 제목 -->   (뒤쪽 칸은 생략 가능)
  2) 주석이 없으면 `##`·`###` 소제목 아래 본문 전체 (공백 뺀 글자가 MIN 이상일 때)
앱은 문장을 만들거나 고치지 않는다. 원본을 읽기만 한다.
"""
import hashlib
import re
from pathlib import Path

import bank
import posting

MIN = 60
# 경험 확정본은 이런 유형의 문항에 재료가 된다
EXP_FOR = ("문제 해결", "직무 역량", "자발적으로 다른 방식", "목표 달성", "낯선 환경", "AI 도구 활용")
EXPLICIT = re.compile(r"^<!--\s*block\s*:\s*(.*?)\s*-->\s*", re.S)
HEAD = re.compile(r"^#{2,3}\s+(.+?)\s*$", re.M)
SKIP_LINE = re.compile(r"^\s*(\*\*.+\*\*\s*(\(\s*\d[\d,]*\s*자\s*\))?\s*|글자\s*수\s*[:：].*|\|.*|[-*]{3,}|#+\s.*|>\s*.*)$")


def _files():
    root = posting._root()
    out = []
    master = root / "02_applications" / "마스터_자소서"
    if master.is_dir():
        out += [f for f in sorted(master.rglob("*.md")) if f.name != "문항유형_색인.md"]
    exp = root / "01_portfolio" / "experiences" / "projects"
    if exp.is_dir():  # 옵시디언에서 경험 확정본을 추가하면 다음에 열 때 바로 후보에 올라온다
        out += [f for f in sorted(exp.glob("*/확정본/*.md")) if f.name != "README.md"]
    apps = root / "02_applications" / "공고별_지원"
    if apps.is_dir():
        for d in sorted(p for p in apps.iterdir() if p.is_dir()):
            out += [f for f in sorted(d.glob("자소서_*.md"))]
            f = d / "초안" / "자소서_초안.md"
            if f.is_file():
                out.append(f)
    return out


def _clean(body: str) -> str:
    keep = [ln for ln in body.splitlines() if not SKIP_LINE.match(ln)]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(keep)).strip()


def _chars(text: str) -> int:
    return len(text.replace("\r", "").replace("\n", ""))  # 공백 포함, 줄바꿈 제외


def _sections(text: str):
    heads = list(HEAD.finditer(text))
    for i, m in enumerate(heads):
        end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
        yield m.group(1).strip(), text[m.end():end]


def _meta(raw: str):
    parts = [s.strip() for s in raw.split("|")]
    parts += [""] * (3 - len(parts))
    return parts[0], parts[1], parts[2]


def _blocks_in_section(title: str, body: str):
    """(메타, 본문) 목록. 주석이 있으면 주석 블록만, 없으면 본문 전체를 한 블록으로 본다."""
    q = re.search(r"\*\*(.+?)\*\*", body)
    question = q.group(1).strip() if q else ""
    paras = re.split(r"\n\s*\n", body.strip())
    found, cur = [], None
    for para in paras:
        m = EXPLICIT.match(para.strip())
        if m:
            if cur:
                found.append(cur)
            cur = {"meta": _meta(m.group(1)), "lines": [para.strip()[m.end():].strip()]}
        elif cur is not None:
            cur["lines"].append(para)
    if cur:
        found.append(cur)
    if found:
        return question, [(c["meta"], _clean("\n\n".join(x for x in c["lines"] if x))) for c in found]
    text = _clean(body)
    return question, ([(("", "", ""), text)] if len(re.sub(r"\s", "", text)) >= MIN else [])


def scan(question: str = "") -> dict:
    root = posting._root()
    projects = posting._project_names()
    seen, blocks = set(), []
    for f in _files():
        try:
            text = f.read_text(encoding="utf-8")
        except OSError:
            continue
        rel = f.relative_to(root).as_posix()
        parts = f.relative_to(root).parts
        company = parts[2].split("_")[0] if len(parts) > 3 and parts[1] == "공고별_지원" else ""
        is_exp = "확정본" in parts
        if is_exp:
            h1 = re.search(r"^#\s+(.+?)\s*$", text, re.M)
            title0 = h1.group(1).strip() if h1 else f.stem
            body0 = re.sub(r"^#\s.*$", "", text, count=1, flags=re.M)
            body0 = re.sub(r"^#{2,3}\s+(.+?)\s*$", r"[\1]", body0, flags=re.M)
            body0 = re.sub(r"^\s*[-*]\s+", "", body0, flags=re.M)
            secs = [(title0, body0)]
        else:
            secs = list(_sections(text))
        for title, body in secs:
            q, items = ([""][0], [(("", "", ""), _clean(body))]) if is_exp else _blocks_in_section(title, body)
            for (typ, proj, name), para in items:
                key = re.sub(r"\s+", "", para)
                if not para or len(key) < 20 or key in seen:
                    continue
                seen.add(key)
                label = name or (q if q else title)
                project = proj or next((n for n in projects if n in para or n in rel), "")
                kind = typ or bank.classify(q or f"{title} {para[:160]}")
                if is_exp and kind == "기타":
                    kind = "직무 역량 · 차별화 강점"
                blocks.append({
                    "id": hashlib.sha1(f"{rel}|{title}|{key[:40]}".encode()).hexdigest()[:10],
                    "type": kind, "title": label, "project": project, "company": company,
                    "source": rel, "text": para, "chars": _chars(para), "kind": "경험" if is_exp else "문단",
                })
    qtype = bank.classify(question) if question else ""
    head = qtype.split(" · ")[0]
    for b in blocks:
        b["match"] = bool(qtype) and (b["type"].split(" · ")[0] == head or (b["kind"] == "경험" and head in EXP_FOR))
    blocks.sort(key=lambda b: (not b["match"], b["type"] == "기타", b["type"], b["source"], b["title"]))
    return {"blocks": blocks, "questionType": qtype}
