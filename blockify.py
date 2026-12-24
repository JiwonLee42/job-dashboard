"""올린 이력서·포트폴리오·경력기술서를 AI 가 블록으로 나눈다.

결과는 02_applications/마스터_자소서/블록_{종류}.md 에 `<!-- block: 유형 | 프로젝트 | 제목 -->` 형식으로 쓰고,
blocks.py 가 그대로 읽는다. 글을 읽을 수 있는 파일은 원문에 있는 문장만 남긴다.
"""
import json
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

import intake
import llm
import osinfo
import posting
import versions

SYSTEM = "너는 지원자의 이력서와 포트폴리오를 자소서에 쓸 블록으로 나누는 편집자다. 원문 문장을 그대로 옮기고 새로 쓰거나 고치지 않는다. JSON 만 출력한다."
PROMPT = """아래 문서를 자소서에 옮겨 쓸 블록으로 나눠 주세요.
- 프로젝트나 경험 하나, 또는 소개 문단 하나가 블록 하나
- text 는 원문 문장 그대로. 새 문장을 만들지 않는다
- 이름, 전화번호, 이메일, 주소 같은 연락처는 넣지 않는다
- kind 는 "경험" 또는 "문단", project 는 프로젝트 이름(없으면 빈 값), title 은 20자 안쪽
출력: {"blocks": [{"kind": "", "project": "", "title": "", "text": ""}]}"""
TIMEOUT = 300

_lock = threading.Lock()
_jobs = {}  # 문서 경로 -> {"status", "count", "error"}


class BlockifyError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _squash(text: str) -> str:
    return re.sub(r"[\s#*_`>|\-•·.,!?'\"]", "", text)


def parse(reply: str, source=None) -> list:
    """AI 답에서 블록을 꺼낸다. source 가 있으면 원문에 없는 줄은 버린다."""
    m = re.search(r"\{.*\}", reply, re.S)
    try:
        items = json.loads(m.group(0))["blocks"] if m else []
    except (ValueError, KeyError, TypeError):
        items = []
    known = _squash(source) if source is not None else None
    out = []
    for it in items[:40]:
        if not isinstance(it, dict):
            continue
        lines = [x.strip() for x in str(it.get("text", "")).splitlines() if x.strip()]
        if known is not None:
            lines = [x for x in lines if _squash(x) in known]
        lines = [re.sub(r"^(#+|[-*•>|])\s*", "", x) for x in lines]
        if not lines:
            continue
        meta = [re.sub(r"[|\n<>]|--", " ", str(it.get(k, ""))).strip() for k in ("kind", "project", "title")]
        meta[0] = "경험" if meta[0] == "경험" else "문단"
        out.append((meta, "\n".join(lines)))
    return out


def render(label: str, items: list) -> str:
    parts = [f"# {label}에서 나눈 블록", "", f"## {label} 블록", ""]
    for (kind, project, title), text in items:
        parts += [f"<!-- block: {kind} | {project} | {title or label} -->", text, ""]
    return "\n".join(parts)


def _claude(source, path: Path) -> str:
    cmd = [osinfo.command("claude"), "-p", "--disable-slash-commands", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", SYSTEM]
    with tempfile.TemporaryDirectory() as box:
        if source is None:  # PDF 는 빈 폴더에 복사해 Read 도구만 준다
            shutil.copy(path, Path(box) / "document.pdf")
            cmd += ["--tools", "Read", "--allowedTools", "Read(./document.pdf)"]
            ask = PROMPT + "\n\n문서: ./document.pdf 를 읽으세요"
        else:
            cmd += ["--tools", ""]
            ask = f"{PROMPT}\n\n[문서]\n{source}"
        try:
            r = subprocess.run(cmd, input=ask, cwd=box, capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT, **osinfo.QUIET)
        except subprocess.TimeoutExpired:
            raise BlockifyError(504, "시간이 너무 오래 걸려 멈췄어요")
    if r.returncode != 0:
        raise BlockifyError(502, "AI가 오류로 끝났어요")
    return r.stdout


def _run(rel: str, path: Path, label: str, source, mode: str):
    job = _jobs[rel]
    try:
        reply = llm.chat_text(SYSTEM, f"{PROMPT}\n\n[문서]\n{source}", max_tokens=6000) if mode in ("api", "codex") else _claude(source, path)
        items = parse(reply, source)
        if not items:
            raise BlockifyError(502, "블록을 만들지 못했어요")
        folder = posting._root() / "02_applications" / "마스터_자소서"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"블록_{label}.md").write_text(render(label, items), encoding="utf-8")
        job.update(status="done", count=len(items))
    except Exception as exc:  # 스레드 안의 오류는 화면에 그대로 알린다
        job.update(status="failed", error=str(exc))


def start(body: dict) -> dict:
    """AI 가 없거나 읽을 수 없는 파일이면 started=False 로 조용히 넘어간다."""
    rel = str(body.get("path", ""))
    path = (posting._root() / rel).resolve()
    if path not in versions._base_paths() or not path.is_file():
        raise BlockifyError(404, "올린 파일만 나눌 수 있어요")
    ai = intake.provider()
    if ai["mode"] == "none" or not ai["connected"]:
        return {"started": False}
    lines = versions._lines(path)
    source = "\n".join(lines).strip()[:60000] if lines is not None else None
    if source is None and not (path.suffix.lower() == ".pdf" and ai["mode"] not in ("api", "codex")):
        return {"started": False, "message": "이 파일 형식은 블록으로 나누지 못해요"}
    label = next((k for k in ("이력서", "포트폴리오", "경력기술서") if k in path.stem), "서류")
    with _lock:
        if _jobs.get(rel, {}).get("status") == "running":
            return {"started": True}
        _jobs[rel] = {"status": "running", "count": 0, "error": ""}
    threading.Thread(target=_run, args=(rel, path, label, source, ai["mode"]), daemon=True).start()
    return {"started": True}


def get(body: dict) -> dict:
    return _jobs.get(str(body.get("path", "")), {"status": "", "count": 0, "error": ""})
