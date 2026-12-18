"""인턴 근무 기록(업무/) 을 읽어 인턴관리 화면용 JSON으로 만든다. 허브 문서·성과 로그는 읽기만 하고, 오늘 업무 일지 만들기만 쓴다.

  업무/인턴_허브/README.md, 성과_로그.md, 작성_가이드.md, 트러블슈팅_템플릿.md   허브와 도구 문서
  업무/일지/YYYY-MM-DD.md        하루 3줄(한 일 / 막힌 것 / 내일)
  업무/트러블슈팅/*.md           문제 해결 기록
"""
import re
from pathlib import Path

import vault

WORK_DIR = vault.default_dir("업무")
HUB = "인턴_허브"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HUB_DOCS = [("README", "허브 · 담당 업무와 기여도"), ("성과_로그", "성과 로그 (경력기술서 불릿)"), ("작성_가이드", "작성 가이드"), ("트러블슈팅_템플릿", "트러블슈팅 템플릿")]

LOG_TEMPLATE = """# {date}

공부 데일리: [[공부/study-archive/daily/{month}/{date}]]

## 한 일
-

## 막힌 것
-

## 내일
-
"""


def _rows(path: Path, section: str = "") -> int:
    """마크다운 표에서 내용이 한 칸이라도 적힌 줄 수(헤더·구분선·예시 제외)."""
    if not path.is_file():
        return 0
    n, header, inside = 0, True, not section
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            inside = not section or section in line
        if not inside:
            continue
        if not line.strip().startswith("|"):
            header = True
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if re.match(r"^:?-{2,}:?$", cells[0]):
            header = False
            continue
        if header or any(c.startswith("예:") for c in cells):
            continue
        if any(cells):
            n += 1
    return n


def _preview(path: Path):
    items = []
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^[-*]\s+(.*\S)\s*$", line)
        if m and m.group(1).strip("- "):
            items.append(m.group(1).strip()[:100])
    return items[:3]


def scan() -> dict:
    root = WORK_DIR
    if not root or not root.is_dir():
        return {"exists": False, "dir": str(root) if root else None}
    hub = root / HUB
    docs = [{"title": t, "ref": vault.note_ref(hub / f"{n}.md")} for n, t in HUB_DOCS if (hub / f"{n}.md").is_file()]
    logs = []
    for p in sorted((root / "일지").glob("*.md"), reverse=True) if (root / "일지").is_dir() else []:
        if DATE_RE.match(p.stem):
            logs.append({"date": p.stem, "ref": vault.note_ref(p), "items": _preview(p)})
    troubles = [{"title": p.stem, "ref": vault.note_ref(p)} for p in sorted((root / "트러블슈팅").glob("*.md"), key=lambda f: -f.stat().st_mtime)] if (root / "트러블슈팅").is_dir() else []
    return {
        "exists": True, "dir": str(root), "hub": hub.is_dir(), "docs": docs, "logs": logs[:14], "logDates": [l["date"] for l in logs],
        "troubles": troubles[:10], "troubleTotal": len(troubles),
        "duty": _rows(hub / "README.md", "담당 업무"), "results": _rows(hub / "성과_로그.md"),
    }


def create_log(date: str) -> dict:
    if not WORK_DIR or not WORK_DIR.is_dir():
        raise ValueError("업무 폴더를 찾지 못했습니다")
    if not DATE_RE.match(date):
        raise ValueError("날짜 형식이 올바르지 않습니다")
    path = WORK_DIR / "일지" / f"{date}.md"
    created = False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(LOG_TEMPLATE.format(date=date, month=date[:7]), encoding="utf-8")
        created = True
    return {"created": created, "ref": vault.note_ref(path)}
