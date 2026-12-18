"""01_portfolio/experiences 를 읽어 포트폴리오 화면용 JSON으로 만든다. 읽기 전용.

구조:
  experiences/README.md, 프로젝트_마스터.md 등     공통 문서
  experiences/projects/<프로젝트>/README.md        프로젝트 소개(한 줄 소개·경험 분류)
  experiences/projects/<프로젝트>/확정본/README.md  딥다이브 항목 목차(표: # · 파일 · 한 줄 요약)
  experiences/projects/<프로젝트>/그 밖의 *.md      회고록·근거 정리 등 작업 문서
"""
import re
from pathlib import Path

import parse
import vault

def _experiences_dir() -> Path:
    """parse.ROOT 는 serve.py 가 --root/--md 로 나중에 바꿀 수 있으니, 가져올 때마다 새로 계산한다."""
    return parse.ROOT / "01_portfolio" / "experiences"

# 포트폴리오에 나열할 순서(README.md 표와 맞춘다). 목록에 없는 프로젝트는 폴더 이름 순으로 뒤에 붙는다
PROJECT_ORDER = []

# 친숙한 이름으로 보여줄 공통 문서(순서 고정). 목록에 없는 파일은 파일명으로 뒤에 붙는다
ROOT_DOC_ORDER = [
    "프로젝트_마스터.md", "프로젝트_대시보드.md", "기술_축_별_프로젝트.md",
    "개선_과제_마스터.md", "경험_작성_워크시트.md", "프로젝트_개요_템플릿.md",
]
DOC_TITLE_OVERRIDES = {"README": "확정본 목차"}


def _ref(path: Path):
    return vault.note_ref(path)


def _doc(path: Path, title=None):
    return {"title": title or DOC_TITLE_OVERRIDES.get(path.stem, path.stem.replace("_", " ")),
            "path": path.relative_to(parse.ROOT).as_posix(), "ref": _ref(path)}


def _section(text: str, *keys):
    """`## …` 소제목 중 이름에 keys 하나라도 들어간 구역의 줄 목록."""
    cur, sections = "", {"": []}
    for line in text.splitlines():
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            cur = m.group(1)
            sections[cur] = []
        else:
            sections[cur].append(line)
    for name, lines in sections.items():
        if name and any(k in name for k in keys):
            return lines
    return []


def _plain(s: str) -> str:
    """표시용으로 인라인 마크다운(굵게·코드)만 벗긴다. 링크는 이 함수를 쓰기 전에 이미 처리했다고 가정한다."""
    return re.sub(r"`([^`]+)`", r"\1", re.sub(r"\*\*([^*]+)\*\*", r"\1", s))


def _first_line(lines) -> str:
    return next((_plain(l.strip()) for l in lines if l.strip()), "")


def _bullets(lines):
    return [m.group(1).strip() for l in lines if (m := re.match(r"^[-*]\s+(.+?)\s*$", l))]


def _title_line(text: str):
    m = re.match(r"^#\s+(.+?)\s*$", text, re.M)
    if not m:
        return "", ""
    name, _, service = m.group(1).partition("|")
    return name.strip(), service.strip()


def _status_note(text: str):
    m = re.search(r"^>\s*(.+?)\s*$", text, re.M)
    return m.group(1) if m and m.start() < 200 else ""  # 제목 바로 아래 인용문만(본문 중간 인용은 제외)


def _table_rows(text: str):
    """`| # | 파일 | 한 줄 요약 |` 형식 표를 읽어 (번호, 파일 링크 경로, 요약) 튜플로 돌려준다."""
    rows, in_table = [], False
    for line in text.splitlines():
        if not line.strip().startswith("|"):
            in_table = False
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if re.match(r"^:?-{2,}:?$", cells[0]):
            in_table = True
            continue
        if not in_table:
            continue
        if len(cells) < 3:
            continue
        m = re.search(r"\[([^\]]*)\]\(([^)]+)\)", cells[1])
        title = m.group(1) if m else cells[1]
        title = title[:-3] if title.endswith(".md") else title
        rows.append({"num": cells[0], "title": title, "file": m.group(2) if m else cells[1], "summary": _plain(cells[2])})
    return rows


def _confirmed(proj_dir: Path):
    cdir = proj_dir / "확정본"
    if not cdir.is_dir():
        return []
    readme = cdir / "README.md"
    if readme.is_file():
        rows = _table_rows(readme.read_text(encoding="utf-8"))
        out = []
        for r in rows:
            p = (cdir / r["file"]).resolve()
            if p.is_file():
                out.append({"num": r["num"], "title": r["title"] or p.stem, "summary": r["summary"],
                            "path": p.relative_to(parse.ROOT).as_posix(), "ref": _ref(p)})
        if out:
            return out
    # README 표가 없거나 비었으면 폴더의 파일을 그대로 보여준다
    files = sorted((f for f in cdir.glob("*.md") if f.name != "README.md"), key=lambda f: f.name)
    return [{"num": re.match(r"^(\d+)", f.stem).group(1) if re.match(r"^\d+", f.stem) else "",
             "title": re.sub(r"^\d+[_-]?", "", f.stem).replace("-", " ").replace("_", " "), "summary": "",
             "path": f.relative_to(parse.ROOT).as_posix(), "ref": _ref(f)} for f in files]


def _other_docs(proj_dir: Path):
    skip = {"README.md"}
    files = sorted((f for f in proj_dir.glob("*.md") if f.name not in skip), key=lambda f: f.name)
    return [_doc(f) for f in files]


RESEARCH_DIR = "연구"  # 프로젝트 폴더 아래 새 연구 노트를 모으는 하위 폴더


def _research_docs(proj_dir: Path):
    rdir = proj_dir / RESEARCH_DIR
    if not rdir.is_dir():
        return []
    files = sorted((f for f in rdir.glob("*.md")), key=lambda f: f.stat().st_mtime, reverse=True)
    return [_doc(f, f.stem) for f in files]


RESEARCH_TEMPLATE = """# {title}

> {project} 연구 노트 · {date}

## 왜 이걸 파고드나

## 지금 알고 있는 것

## 알아낸 것(근거·링크)

## 코드·문서에 반영할 것

## 면접·자소서에 쓸 한 줄
"""


def create_research_note(project: str, title: str, date: str) -> dict:
    """`projects/<프로젝트>/연구/<제목>.md` 를 만든다. 이미 있으면 건드리지 않고 그대로 돌려준다."""
    projects_dir = _experiences_dir() / "projects"
    name = str(project).strip()
    proj_dir = projects_dir / name
    if not name or proj_dir.parent.resolve() != projects_dir.resolve() or not proj_dir.is_dir():
        raise ValueError("모르는 프로젝트입니다")
    title = re.sub(r"\s+", " ", re.sub(r"[\\/:*?\"<>|]", " ", str(title))).strip()[:120]
    if not title:
        raise ValueError("연구 주제를 입력해주세요")
    path = proj_dir / RESEARCH_DIR / f"{title}.md"
    created = False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(RESEARCH_TEMPLATE.format(title=title, project=name, date=date), encoding="utf-8")
        created = True
    return {"created": created, "ref": _ref(path), "path": path.relative_to(parse.ROOT).as_posix()}


def _project(proj_dir: Path):
    readme = proj_dir / "README.md"
    text = readme.read_text(encoding="utf-8") if readme.is_file() else ""
    name, service = _title_line(text) if text else (proj_dir.name, "")
    confirmed = _confirmed(proj_dir)
    return {
        "name": name or proj_dir.name, "service": service, "status": _status_note(text),
        "summary": _first_line(_section(text, "한 줄 소개")),
        "categories": _bullets(_section(text, "경험 분류")),
        "readme": _doc(readme, f"{name or proj_dir.name} 소개") if readme.is_file() else None,
        "confirmed": confirmed,
        "docs": _other_docs(proj_dir),
        "research": _research_docs(proj_dir),
    }


def scan() -> dict:
    experiences_dir = _experiences_dir()
    if not experiences_dir.is_dir():
        return {"exists": False, "dir": str(experiences_dir)}

    projects_dir = experiences_dir / "projects"
    dirs = sorted((d for d in projects_dir.iterdir() if d.is_dir()), key=lambda d: d.name) if projects_dir.is_dir() else []
    order = {name: i for i, name in enumerate(PROJECT_ORDER)}
    dirs.sort(key=lambda d: (order.get(d.name, len(PROJECT_ORDER)), d.name))
    projects = [_project(d) for d in dirs]

    root_files = {f.name: f for f in experiences_dir.glob("*.md") if f.name != "README.md"}
    root_files.update({f.name: f for f in (projects_dir.glob("*.md") if projects_dir.is_dir() else [])})  # 프로젝트 공통 템플릿·프롬프트
    ordered = [root_files.pop(n) for n in ROOT_DOC_ORDER if n in root_files]
    root_docs = [_doc(f) for f in ordered + sorted(root_files.values(), key=lambda f: f.name)]

    return {
        "exists": True, "dir": str(experiences_dir),
        "readme": _doc(experiences_dir / "README.md", "경험 모음 README") if (experiences_dir / "README.md").is_file() else None,
        "root": root_docs, "projects": projects,
        "confirmedTotal": sum(len(p["confirmed"]) for p in projects), "docTotal": sum(len(p["docs"]) for p in projects),
    }
