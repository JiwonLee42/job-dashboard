"""공부 아카이브(공부/study-archive)를 읽어 공부 화면용 JSON으로 만든다. 원본은 읽기만 한다(오늘 일지 만들기, 일지의 ‘공부한 것’ 항목 추가·삭제 제외).

구조는 아카이브의 규칙(AGENTS.md)을 따른다.
  daily/YYYY-MM/YYYY-MM-DD.md   하루 학습 로그 — `## 공부한 것`, `## 정리 링크`, `## 느낀 점`, (선택) `## 읽은 책`
  <카테고리>/…/*.md             Topic 문서(누적형) — cs, backend, android, ai, infra, language, projects, velog
Topic 문서의 날짜는 파일 생성일(없으면 수정일)이고, 마지막 수정일도 함께 돌려준다.
"""
import re
import time
from pathlib import Path

import edit
import vault

STUDY_DIR = vault.default_dir("공부", "study-archive")

CATEGORY_LABELS = {
    "cs": "CS", "coding-test": "코테", "backend": "Backend", "android": "Android",
    "language": "Language", "ai": "AI", "infra": "Infra", "projects": "Projects", "velog": "Velog",
}
SKIP_FILES = {"README.md", "AGENTS.md", "CLAUDE.md", "topic-template.md", "daily-guide.md"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PLACEHOLDER_LINKS = {"문서명"}

DAILY_TEMPLATE = """# {date}

## 공부한 것
-
-

## 정리 링크
- [[문서명]]

## 읽은 책
-

## 프로젝트한 것
-

## 업무 일지
-

## 느낀 점
-
"""


def _day(ts: float) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def _created(st) -> str:
    born = getattr(st, "st_birthtime", None)  # macOS. 복사·클론으로 생성일이 수정일보다 늦어지면 수정일이 원래 날짜에 가깝다
    return _day(min(born, st.st_mtime) if born else st.st_mtime)


def _hidden(rel: Path) -> bool:
    return any(part.startswith(".") for part in rel.parts)


def _bullets(lines):
    out = []
    for line in lines:
        m = re.match(r"^(?:[-*]|\d+[.)])\s+(.*\S)\s*$", line)  # 들여쓰기 없는 최상위 항목만(번호 목록 포함)
        if m and m.group(1).strip("- "):
            out.append(m.group(1).strip())
    return out


def _wikilinks(text: str):
    names = []
    for m in re.finditer(r"\[\[([^\]]+)\]\]", text):
        name = re.split(r"[|#]", m.group(1))[0].strip()
        if name and name not in PLACEHOLDER_LINKS:
            names.append(name.rsplit("/", 1)[-1])
    return names


def _short(text: str, n: int = 80) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= n else text[: n - 1] + "…"


def parse_daily(text: str) -> dict:
    """일지 한 개를 읽는다. 템플릿(`## 공부한 것` 등)을 쓴 노트와 자유 형식 노트를 모두 다룬다.

    자유 형식이면 항목을 이 순서로 찾는다: 최상위 목록 → 소제목 → 문단 첫 줄(최대 6개). `freeform` 으로 표시한다.
    """
    sections, cur = {"": []}, ""  # "" 은 첫 소제목 앞의 글
    for line in text.splitlines():
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            cur = m.group(1)
            sections[cur] = []
        else:
            sections[cur].append(line)

    def pick(*keys):
        for name, lines in sections.items():
            if name and any(k in name for k in keys):
                return name, lines
        return None, None

    study_name, study = pick("공부")
    links_name, links = pick("정리 링크", "링크")
    reading_name, reading = pick("읽은 책", "독서", "책")
    reflect_name, reflection = pick("느낀 점", "회고")
    project_name, project = pick("프로젝트")
    work_name, work = pick("업무")
    special = {n for n in (links_name, reading_name, reflect_name, project_name, work_name) if n}

    freeform = study is None
    if freeform:  # 템플릿을 안 쓴 노트: 링크·독서·회고 구역을 뺀 나머지 전부를 본다
        study = [l for name, ls in sections.items() if name not in special for l in ls]
    body = [l for l in study if not re.match(r"^#\s", l)]  # 맨 위 `# 날짜` 제목은 제외

    items = _bullets(body)
    if not items and freeform:
        heads = [re.sub(r"^#+\s*", "", l).strip() for l in body if re.match(r"^#{2,}\s+\S", l)]
        items = [h for h in (heads or []) if h and h not in special]
    if not items and freeform:
        paras, first = [], True
        for l in body:
            if not l.strip():
                first = True
            elif first:
                paras.append(l.strip())
                first = False
        items = paras[:6]
    items = [_short(i, 120) for i in items]

    link_names = _wikilinks("\n".join(links or []))
    for it in items:
        link_names += [n for n in _wikilinks(it) if n not in link_names]
    return {
        "items": items, "freeform": freeform, "lines": sum(1 for l in text.splitlines() if l.strip()),
        "links": list(dict.fromkeys(link_names)),
        "reading": _bullets(reading or []), "reflection": _bullets(reflection or []),
        "project": _bullets(project or []), "work": _bullets(work or []),
    }


def scan() -> dict:
    root = STUDY_DIR
    if not root or not root.is_dir():
        return {"exists": False, "dir": str(root) if root else None}

    topics, by_stem = [], {}
    for p in sorted(root.rglob("*.md")):
        rel = p.relative_to(root)
        if _hidden(rel) or rel.parts[0] == "daily" or p.name in SKIP_FILES:
            continue
        st = p.stat()
        cat = rel.parts[0] if len(rel.parts) > 1 else "etc"
        topic = {
            "title": p.stem, "path": rel.as_posix(), "category": cat,
            "sub": rel.parts[1] if len(rel.parts) > 2 else "",
            "created": _created(st), "updated": _day(st.st_mtime), "ref": vault.note_ref(p),
        }
        topics.append(topic)
        by_stem.setdefault(p.stem.lower(), topic)

    daily = []
    for p in sorted((root / "daily").rglob("*.md")) if (root / "daily").is_dir() else []:
        if not DATE_RE.match(p.stem) or _hidden(p.relative_to(root)):
            continue
        try:
            d = parse_daily(p.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            continue
        links = []
        for name in d["links"]:
            t = by_stem.get(name.lower())
            links.append({"title": name, "category": t["category"] if t else None, "sub": t["sub"] if t else "", "ref": t["ref"] if t else None})
        daily.append({"date": p.stem, "path": p.relative_to(root).as_posix(), "ref": vault.note_ref(p),
                      "items": d["items"], "freeform": d["freeform"], "lines": d["lines"], "links": links,
                      "reading": d["reading"], "reflection": d["reflection"], "project": d["project"], "work": d["work"]})

    cats = {}
    for t in topics:
        cats[t["category"]] = cats.get(t["category"], 0) + 1
    categories = [{"id": k, "label": CATEGORY_LABELS.get(k, k), "count": v} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])]
    category_options = [{"id": k, "label": v} for k, v in CATEGORY_LABELS.items()]  # 문서가 아직 없는 카테고리도 새 문서 만들기에서 고를 수 있게 전부 돌려준다
    root_ref = vault.note_ref(root / "x.md")  # 파트 폴더를 옵시디언에서 열 때 쓰는 볼트 이름과 폴더 경로
    folder = {"vault": root_ref["vault"], "dir": root_ref["file"][:-2].rstrip("/")} if root_ref else None
    readmes = [c for c in CATEGORY_LABELS if (root / c / "README.md").is_file()]
    return {"exists": True, "dir": str(root), "folder": folder, "readmes": readmes, "daily": daily, "topics": topics, "categories": categories, "categoryOptions": category_options}


def daily_template(date: str) -> str:
    """아카이브의 daily-guide.md 에 템플릿이 있으면 그걸, 없으면 기본 템플릿을 쓴다. 독서 구역이 없으면 덧붙인다."""
    body = None
    guide = STUDY_DIR / "daily" / "daily-guide.md"
    if guide.is_file():
        m = re.search(r"```md\n(.*?)```", guide.read_text(encoding="utf-8"), re.S)
        if m:
            body = m.group(1).replace("YYYY-MM-DD", date)
    if body is None:
        return DAILY_TEMPLATE.format(date=date)
    if "읽은 책" not in body:
        body = body.rstrip("\n") + "\n\n## 읽은 책\n- \n"
    for title in ("프로젝트한 것", "업무 일지"):  # 프로젝트·업무 칸이 없는 양식이면 `## 느낀 점` 앞에 넣는다
        if title not in body:
            block = f"## {title}\n- \n\n"
            body = body.replace("## 느낀 점", block + "## 느낀 점", 1) if "## 느낀 점" in body else body.rstrip("\n") + "\n\n" + block.rstrip("\n") + "\n"
    return body if body.endswith("\n") else body + "\n"


def create_daily(date: str) -> dict:
    """오늘(또는 지정한 날) 일지가 없으면 템플릿으로 만든다. 이미 있으면 건드리지 않는다."""
    if not STUDY_DIR or not STUDY_DIR.is_dir():
        raise ValueError("공부 아카이브 폴더를 찾지 못했습니다")
    if not DATE_RE.match(date):
        raise ValueError("날짜 형식이 올바르지 않습니다")
    path = STUDY_DIR / "daily" / date[:7] / f"{date}.md"
    created = False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(daily_template(date), encoding="utf-8")
        created = True
    return {"created": created, "ref": vault.note_ref(path), "path": path.relative_to(STUDY_DIR).as_posix()}


def topic_template(title: str) -> str:
    """아카이브의 topic-template.md 가 있으면 그걸(첫 줄 제목만 바꿔서), 없으면 기본 틀을 쓴다."""
    guide = STUDY_DIR / "topic-template.md"
    if guide.is_file():
        body = re.sub(r"^#\s+.+", f"# {title}", guide.read_text(encoding="utf-8"), count=1)
    else:
        body = (f"# {title}\n\n## 개념\n\n## 왜 사용하는가\n\n## 문제 상황\n\n"
                "## 해결 방식\n\n## 실무에서의 사용\n\n## 참고 링크\n")
    return body if body.endswith("\n") else body + "\n"


def create_topic(category: str, title: str) -> dict:
    """카테고리 폴더(cs/backend/…) 아래에 정리 문서를 만든다. 이미 있으면 건드리지 않는다."""
    if not STUDY_DIR or not STUDY_DIR.is_dir():
        raise ValueError("공부 아카이브 폴더를 찾지 못했습니다")
    category = str(category).strip()
    if category not in CATEGORY_LABELS:
        raise ValueError("모르는 카테고리입니다")
    title = re.sub(r"[\\/:*?\"<>|]", " ", str(title))
    title = re.sub(r"\s+", " ", title).strip()[:120]
    if not title:
        raise ValueError("문서 제목을 입력해주세요")
    path = STUDY_DIR / category / f"{title}.md"
    created = False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(topic_template(title), encoding="utf-8")
        created = True
    return {"created": created, "category": category, "ref": vault.note_ref(path), "path": path.relative_to(STUDY_DIR).as_posix()}


# ---------- 일지의 ‘공부한 것’ 항목 추가·삭제 ----------

def _daily_path(date: str) -> Path:
    if not STUDY_DIR or not STUDY_DIR.is_dir():
        raise ValueError("공부 아카이브 폴더를 찾지 못했습니다")
    if not DATE_RE.match(date):
        raise ValueError("날짜 형식이 올바르지 않습니다")
    return STUDY_DIR / "daily" / date[:7] / f"{date}.md"


SECTIONS = {"공부": ("공부", "공부한 것"), "프로젝트": ("프로젝트", "프로젝트한 것"), "업무": ("업무", "업무 일지")}  # 구분 → (제목에 들어갈 말, 새로 만들 제목)


def _study_section(lines, key="공부"):
    """`## …key…` 구역의 (제목 줄, 다음 구역 시작) 줄 번호. 없으면 None."""
    start = None
    for i, line in enumerate(lines):
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m and start is not None:
            return start, i
        if m and start is None and key in m.group(1):
            start = i
    return (start, len(lines)) if start is not None else None


def _clean_item(text) -> str:
    return re.sub(r"\s+", " ", re.sub(r"^\s*(?:(?:[-*]|\d+[.)])\s+)?(?:\[[ xX]\]\s*)?", "", str(text))).strip()[:200]


def add_log(date: str, items, section: str = "공부") -> dict:
    """그날 일지의 `## 공부한 것`에 항목을 더한다(일지가 없으면 양식으로 만든다). 양식의 빈 `-` 줄을 먼저 채우고, 없으면 목록 끝에 잇는다."""
    key, heading = SECTIONS.get(section, SECTIONS["공부"])
    path = _daily_path(date)
    items = [i for i in (_clean_item(x) for x in items) if i][:50]
    if not items:
        raise ValueError("공부할 내용을 입력해주세요")
    created = create_daily(date)["created"]
    with edit.LOCK:
        original = path.read_bytes().decode("utf-8")  # 줄바꿈(CRLF)을 그대로 지키려고 바이트로 읽는다
        eol = "\r\n" if "\r\n" in original else "\n"
        lines = original.splitlines(keepends=True)
        if lines and not lines[-1].endswith(("\n", "\r")):
            lines[-1] += eol
        for item in items:
            sec = _study_section(lines, key)
            if sec is None:  # 양식을 안 쓴 노트: 맨 아래에 구역을 만든다
                if lines and lines[-1].strip():
                    lines.append(eol)
                lines += [f"## {heading}{eol}", f"- {item}{eol}"]
                continue
            head, end = sec
            blank = next((i for i in range(head + 1, end) if re.match(r"^[-*]\s*$", lines[i].rstrip("\r\n"))), None)
            if blank is not None:
                lines[blank] = f"- {item}{eol}"
                continue
            at = head + 1
            for i in range(head + 1, end):
                if lines[i].strip():
                    at = i + 1
            lines.insert(at, f"- {item}{eol}")
        edit._write(original, lines, target=path)
    return {"created": created, "added": len(items), "path": path.relative_to(STUDY_DIR).as_posix(), "ref": vault.note_ref(path)}


def remove_log(date: str, items, section: str = "공부") -> str:
    """add_log 로 넣은 항목을 되돌린다. 구역에 항목이 하나도 안 남으면 빈 `-` 줄을 둔다."""
    key = SECTIONS.get(section, SECTIONS["공부"])[0]
    path = _daily_path(date)
    items = [i for i in (_clean_item(x) for x in items) if i]
    if not items or not path.is_file():
        raise ValueError("되돌릴 일지를 찾지 못했습니다")
    with edit.LOCK:
        original = path.read_bytes().decode("utf-8")  # 줄바꿈(CRLF)을 그대로 지키려고 바이트로 읽는다
        eol = "\r\n" if "\r\n" in original else "\n"
        lines = original.splitlines(keepends=True)
        removed = 0
        for item in items:
            sec = _study_section(lines, key)
            if sec is None:
                continue
            at = next((i for i in range(sec[0] + 1, sec[1]) if re.match(r"^[-*]\s+(.*?)\s*$", lines[i]) and _clean_item(lines[i]) == item), None)
            if at is not None:
                del lines[at]
                removed += 1
        if not removed:
            raise ValueError("이미 바뀐 일지라 되돌리지 않았습니다")
        sec = _study_section(lines, key)
        if sec and not any(re.match(r"^[-*]\s", lines[i]) or re.match(r"^[-*]\s*$", lines[i].rstrip("\r\n")) for i in range(sec[0] + 1, sec[1])):
            lines.insert(sec[0] + 1, f"-{eol}")
        edit._write(original, lines, target=path)
    return f"일지에서 {removed}개를 뺐습니다"


# ---------- 프로젝트 작업 노트 ----------

PROJECT_NOTE = """# {title}

- 프로젝트: {project}
- 날짜: {date}
- 공부 데일리: [[공부/study-archive/daily/{month}/{date}]]

## 오늘 할 것
{todos}

## 작업 메모


## 막힌 것 / 해결


## 결과 (포트폴리오에 쓸 한 줄)

"""


def _project_dir(name: str) -> Path:
    """볼트의 `프로젝트/` 아래에서 프로젝트 폴더를 찾는다(이름이 같거나 ‘서비스A 리팩’처럼 이름으로 시작하는 폴더). 없으면 새 폴더 위치를 돌려준다."""
    base = vault.default_dir("프로젝트")
    if not base:
        raise ValueError("볼트의 프로젝트 폴더를 찾지 못했습니다")
    if base.is_dir():
        dirs = sorted(d for d in base.iterdir() if d.is_dir() and not d.name.startswith("."))
        for d in dirs:
            if d.name == name:
                return d
        for d in dirs:
            if d.name.startswith(name) or name in d.name:
                return d
    return base / name


def create_project_note(project: str, items, date: str) -> dict:
    """`프로젝트/<프로젝트>/작업/날짜 제목.md` 작업 노트를 만든다(이미 있으면 그대로). 첫 줄이 제목, 전부 ‘오늘 할 것’ 체크리스트가 된다."""
    project = re.sub(r"[\\/:*?\"<>|]", " ", str(project)).strip().strip(".").strip()
    items = [i for i in (_clean_item(x) for x in items) if i][:30]
    if not project or not items:
        raise ValueError("프로젝트와 할 일을 입력해주세요")
    if not DATE_RE.match(date):
        raise ValueError("날짜 형식이 올바르지 않습니다")
    title = re.sub(r"\s+", " ", re.sub(r"^\[[^\]]+\]\s*", "", items[0]).translate(str.maketrans({c: " " for c in '\\/:*?"<>|'}))).strip()[:80] or "작업"
    folder = _project_dir(project)
    path = folder / "작업" / f"{date} {title}.md"
    created = False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        todos = "\n".join(f"- [ ] {re.sub(r'^\[[^\]]+\]\s*', '', i)}" for i in items)
        path.write_text(PROJECT_NOTE.format(title=title, project=project, date=date, month=date[:7], todos=todos), encoding="utf-8")
        created = True
    return {"created": created, "ref": vault.note_ref(path), "path": str(path.name)}
