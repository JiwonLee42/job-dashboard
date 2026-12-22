"""공고 상세: 공고 폴더 하나에 흩어진 문서를 읽어 한 화면에 모을 재료를 돌려준다(읽기 전용).

    공고 정보   직무분석.md 의 ‘공고 정보’ 목록
    Fit         직무분석.md 의 ‘Fit 진단’ 표
    쓴 경험     지원전략.md 의 ‘경험 우선순위’(없으면 직무분석의 경험 매칭 표에서 프로젝트 이름만)
    자소서 문항 자소서_문항.md 등의 ‘## 문항 N’ 아래 굵은 글씨 문항과 글자 수
    면접 질문   이름에 ‘면접’이 들어간 문서의 질문(제목·물음표로 끝나는 줄)
    제출본      제출본/날짜/ 폴더(scripts/snapshot_submission.py 가 만든 것)
    체크리스트  지원전략.md 의 ‘다음 준비 체크리스트’
"""
import re
from pathlib import Path

import parse

# 루트는 serve.py --root 로 바뀔 수 있어 부를 때마다 parse.ROOT 를 본다
def _root():
    return parse.ROOT


def _apps():
    return parse.ROOT / "02_applications" / "공고별_지원"


def _projects():
    return parse.ROOT / "01_portfolio" / "experiences" / "projects"


class PostingError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


def _folder(doc_rel: str) -> Path:
    apps = _apps().resolve()
    path = (_root() / doc_rel).resolve()
    if apps not in path.parents or not path.exists():
        raise PostingError(404, "공고 전용 폴더가 없어 대시보드 정보만 보여요")
    folder = path if path.is_dir() else path.parent
    while folder.parent != apps and apps in folder.parents:  # 초안/·제출본/ 같은 하위 폴더면 공고 폴더까지 올라간다
        folder = folder.parent
    if folder.parent != apps:  # 공고_목록.md 처럼 공고별_지원 바로 아래 문서는 공고 폴더가 아니다
        raise PostingError(404, "공고 전용 폴더가 없어 대시보드 정보만 보여요")
    return folder


def _read(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


def _section(text: str, title_re: str) -> str:
    m = re.search(rf"^##\s+[^\n]*{title_re}[^\n]*\n(.*?)(?=^##\s|\Z)", text, re.M | re.S)
    return m.group(1) if m else ""


def _bullets(body: str, limit: int):
    out = []
    for line in body.splitlines():
        m = re.match(r"\s*(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)", line)
        if m:
            out.append(parse.clean(m.group(1)))
        if len(out) >= limit:
            break
    return out


def _fit(text: str):
    body = _section(text, "Fit")
    rows = [r for r in parse.table(body) if len(r) >= 2]
    total = next((r for r in rows if "총점" in r[0]), None)
    score = None
    m = re.search(r"(\d{2,3})\s*점", parse.clean(total[1])) if total else re.search(r"Fit[^\n\d]{0,12}(\d{2,3})", text)
    if m:
        score = int(m.group(1))
    return {
        "score": score,
        "verdict": parse.clean(total[1]) if total else "",
        "rows": [{"area": parse.clean(r[0]), "score": parse.clean(r[1]), "why": parse.clean(r[2]) if len(r) > 2 else ""}
                 for r in rows if "총점" not in r[0]],
    }


def _project_names():
    return sorted((p.name for p in _projects().iterdir() if p.is_dir()), key=len, reverse=True) if _projects().is_dir() else []


def _experiences(strategy: str, analysis: str):
    names = _project_names()
    out = []
    body = _section(strategy, "경험 우선순위")
    for line in body.splitlines():
        m = re.match(r"\s*(?:\d+\.|[-*])\s+\*\*([^*]+)\*\*\s*[:：]?\s*(.*)", line)
        if m:
            name, rest = parse.clean(m.group(1)), parse.clean(m.group(2))
            msg = re.search(r"핵심 메시지\s*[:：]\s*(.+)", rest)
            text = msg.group(1).strip() if msg else rest
            why, _, basis = text.partition("근거:")
            out.append({"name": name, "why": why.strip(" /·-"), "basis": basis.strip()})
        elif out and re.match(r"\s+(?:[-*]\s+)?근거\s*[:：]", line):
            out[-1]["basis"] = parse.clean(re.split(r"[:：]", line, maxsplit=1)[1])
    if out:
        return out
    seen = []
    for n in names:  # 경험 우선순위가 없으면 직무분석 본문에 나온 프로젝트 이름만 순서대로
        idx = analysis.find(n)
        if idx >= 0:
            seen.append((idx, n))
    return [{"name": n, "why": ""} for _, n in sorted(seen)]


def _questions(folder: Path):
    for name in ("자소서_문항.md", "자소서_작성본.md", "자소서_초안.md", "초안/자소서_초안.md"):
        text = _read(folder / name)
        if not text:
            continue
        out = []
        for m in re.finditer(r"^##\s+(문항[^\n]*)\n(.*?)(?=^##\s|\Z)", text, re.M | re.S):
            body = m.group(2)
            q = re.search(r"\*\*(.+?)\*\*", body)
            limit = re.search(r"\((\d[\d,]*)\s*자\)", body)
            count = re.search(r"글자\s*수\s*[:：]\s*([\d,]+)", body)
            out.append({
                "title": parse.clean(m.group(1)),
                "question": parse.clean(q.group(1)) if q else "",
                "limit": limit.group(1) if limit else None,
                "count": count.group(1) if count else None,
            })
        if out:
            return out, (folder / name).relative_to(_root()).as_posix()
    return [], None


def _interview(folder: Path):
    out, files = [], []
    for f in sorted(folder.glob("*면접*.md")):
        files.append(f.relative_to(_root()).as_posix())
        text = _read(f)
        for t in re.finditer(r"^\|[^\n]*질문[^\n]*\|\n\|[\s:|-]+\|\n((?:\|[^\n]*\|\n?)+)", text, re.M):  # ‘질문’ 열이 있는 표
            for line in t.group(1).splitlines():
                q = parse.clean(line.strip().strip("|").split("|")[0])
                if q and q not in out:
                    out.append(q)
        for line in text.splitlines():
            s = line.strip()
            h = re.match(r"#{2,4}\s+(?:Q\d*[.:)]?\s*)?(.+)", s)
            b = re.match(r"(?:[-*]|\d+\.)\s+(?:\*\*)?(?:Q\d*[.:)]?\s*)?(.+?\?)", s)
            text = parse.clean(h.group(1)) if h and s.rstrip("*").endswith("?") else parse.clean(b.group(1)) if b else None
            if text and text not in out:
                out.append(text)
    return out, files


def _submissions(folder: Path):
    base = folder / "제출본"
    if not base.is_dir():
        return []
    out = []
    for d in sorted((x for x in base.iterdir() if x.is_dir()), reverse=True):
        info = _read(d / "제출정보.md")
        tailor = re.search(r"맞춤 정도\s*[:：|]\s*([^\n|]+)", info)
        out.append({
            "date": d.name,
            "tailor": tailor.group(1).strip() if tailor else None,
            "files": [f.relative_to(_root()).as_posix() for f in sorted(d.iterdir()) if f.is_file() and f.name != "제출정보.md"],
            "info": (d / "제출정보.md").relative_to(_root()).as_posix() if (d / "제출정보.md").is_file() else None,
        })
    return out


def detail(doc_rel: str) -> dict:
    folder = _folder(doc_rel)
    analysis = _read(folder / "직무분석.md")
    strategy = _read(folder / "지원전략.md")
    questions, qdoc = _questions(folder)
    interview, ifiles = _interview(folder)
    files = sorted(
        f.relative_to(_root()).as_posix() for f in folder.rglob("*")
        if f.is_file() and f.suffix.lower() in (".md", ".pdf") and "제출본" not in f.relative_to(folder).parts
    )
    return {
        "folder": folder.relative_to(_root()).as_posix(),
        "info": _bullets(_section(analysis, "공고 정보"), 8),
        "fit": _fit(analysis),
        "experiences": _experiences(strategy, analysis),
        "questions": questions,
        "questionsDoc": qdoc,
        "interview": interview[:12],
        "interviewCount": len(interview),
        "interviewDocs": ifiles,
        "checklist": _bullets(_section(strategy, "체크리스트"), 8),
        "submissions": _submissions(folder),
        "files": files,
    }


if __name__ == "__main__":
    import json
    import sys
    print(json.dumps(detail(sys.argv[1]), ensure_ascii=False, indent=2))
