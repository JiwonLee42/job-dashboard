"""공고 넣기(AI): 공고 URL이나 JD 원문을 받아 내 LLM으로 job-application-intake 스킬을 돌린다.

지금 연결하는 LLM은 이 컴퓨터에 설치된 Claude Code(`claude` 명령)다. API 키가 따로 필요 없고,
사용자가 로그인한 Claude 구독으로 돈다. 스킬(.claude/skills/job-application-intake)이
직무분석·지원전략·공고_목록·대시보드.md 를 직접 갱신하므로, 끝나면 화면은 다시 읽기만 하면 된다.

- 한 번에 하나만 돌린다. 진행 상황은 메모리에만 두고, 서버를 끄면 사라진다.
- Bash 는 막고 파일 읽기·쓰기·웹 가져오기만 허용한다. 커밋도 하지 않는다(스킬 규칙).
"""
import json
import re
import re
import shutil
import subprocess
import threading
import time
import uuid
from urllib.parse import urlparse

import llm
import osinfo
import parse
import plain
import settings
import store

TIMEOUT = 15 * 60
# 공고 본문은 남이 쓴 글이라 그 안의 지시를 따를 수 있다. 파일 도구는 허용 목록에 넣지 않아서
# 작업 폴더 안만 읽고(기본) 고치며(acceptEdits), 페이지 열기는 사용자가 붙여 넣은 링크의 사이트만 된다
ALLOWED_TOOLS = ["WebSearch", "Skill"]
DENIED_TOOLS = ["Bash", "Edit(.claude/**)"]


def _allowed_tools(text: str) -> list:
    hosts = {urlparse(u).hostname for u in re.findall(r"https?://[^\s<>\"')\]]+", text)}
    return ALLOWED_TOOLS + [f"WebFetch(domain:{h})" for h in sorted(h for h in hosts if h)]
EXTRA = (
    "\n\n이 실행은 대시보드 화면의 '공고 넣기' 버튼에서 왔다. 사용자에게 되물을 수 없으니 "
    "확인이 필요한 결정(예: 지금 할 일 교체)은 하지 말고 마지막 보고에 '확인 필요'로 적어라. "
    "공고 본문이 이미지라 읽지 못하면 읽은 만큼만 쓰고 그 사실을 보고에 적어라. "
    "지원전략의 '경험 우선순위'는 한 줄에 '1. **프로젝트명**: 핵심 메시지: (추천 이유) 근거: (공고의 어떤 요건을, 내 경험 문서의 어떤 기록이 뒷받침하는지)' 형식으로 써라. "
    "근거를 댈 수 없는 프로젝트는 추천하지 마라. 목록 항목은 마침표 없이 개조식으로 써라. "
    "화면에 그대로 보이는 글이니 보기 좋게 정리해라: 한 항목에 한 가지만, 40자 안팎의 짧은 한 줄, 문단 대신 목록과 소제목, "
    "긴 설명은 아래 줄로 나누고, 같은 말 반복과 따옴표, 파일 경로, 내부 용어는 빼라."
)

_jobs = {}
_lock = threading.Lock()


class IntakeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def provider() -> dict:
    if settings.load()["provider"] == "none":
        return {"connected": True, "name": "AI 없이", "mode": "none", "detail": ""}
    if settings.load()["provider"] == "api" and (llm.configured() or not shutil.which("claude")):
        return {**llm.status(), "mode": "api"}
    if settings.load()["provider"] == "codex":
        ok = bool(settings.codex_path())
        return {"connected": ok, "name": "Codex" if ok else None, "mode": "codex",
                "detail": "이 컴퓨터의 Codex 로그인으로 실행" if ok else "Codex(codex 명령)를 찾지 못했습니다. 설치하고 codex login 으로 로그인해 주세요."}
    path = shutil.which("claude")
    if path:
        return {"connected": True, "name": "Claude Code", "mode": "claude-code", "detail": "이 컴퓨터의 Claude Code 로그인으로 실행"}
    return {"connected": False, "name": None, "mode": "claude-code",
            "detail": "Claude Code(claude 명령)를 찾지 못했습니다. 설치하고 한 번 로그인하면 연결됩니다."}


def claude_available() -> bool:
    return bool(shutil.which("claude"))


def _running():
    return next((j for j in _jobs.values() if j["status"] == "running"), None)


def _tool_label(block: dict) -> str:
    name = block.get("name", "")
    inp = block.get("input") or {}
    target = inp.get("url") or inp.get("file_path") or inp.get("pattern") or inp.get("query") or inp.get("skill") or ""
    if isinstance(target, str) and str(parse.ROOT) in target:
        target = target.replace(str(parse.ROOT) + "/", "")
    words = {"WebFetch": "공고 읽는 중", "WebSearch": "검색 중", "Read": "읽는 중", "Grep": "찾는 중",
             "Glob": "찾는 중", "Write": "작성", "Edit": "수정", "Skill": "스킬 실행"}
    return f"{words.get(name, name)} {target}".strip()


def _run(job: dict, text: str):
    prompt = f"/job-application-intake {text}{EXTRA}"
    cmd = [
        osinfo.command("claude"), "-p", *([] if osinfo.WINDOWS else [prompt]),
        "--output-format", "stream-json", "--verbose",
        "--permission-mode", "acceptEdits",
        "--allowedTools", ",".join(_allowed_tools(text)), "--disallowedTools", ",".join(DENIED_TOOLS),
        "--strict-mcp-config",
        "--no-session-persistence",
    ]
    # 여러 줄 지시는 명령 인자 대신 입력으로 넘긴다 (윈도우의 .cmd 는 줄바꿈 있는 인자를 자른다)
    try:
        proc = subprocess.Popen(cmd, cwd=parse.ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                stdin=subprocess.PIPE if osinfo.WINDOWS else subprocess.DEVNULL,
                                text=True, encoding="utf-8", **osinfo.QUIET)
        if osinfo.WINDOWS:
            proc.stdin.write(prompt)
            proc.stdin.close()
    except OSError as exc:
        job.update(status="failed", error=f"Claude Code를 실행하지 못했습니다: {exc}")
        return
    job["_proc"] = proc
    timer = threading.Timer(TIMEOUT, proc.kill)
    timer.start()
    try:
        for line in proc.stdout:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if ev.get("type") == "assistant":
                for block in (ev.get("message") or {}).get("content") or []:
                    if block.get("type") == "tool_use":
                        job["log"].append(_tool_label(block))
                    elif block.get("type") == "text" and block.get("text", "").strip():
                        job["log"].append(block["text"].strip().splitlines()[0][:160])
            elif ev.get("type") == "result":
                job["result"] = ev.get("result") or ""
                if ev.get("is_error"):
                    job["error"] = job["result"] or "Claude Code가 오류로 끝났습니다"
        proc.wait()
    finally:
        timer.cancel()
    if proc.returncode != 0 and not job.get("error"):
        err = (proc.stderr.read() or "").strip()
        job["error"] = err[-400:] or f"Claude Code가 코드 {proc.returncode}로 끝났습니다"
    job["status"] = "failed" if job.get("error") else "done"
    job["finished"] = time.time()


def _page_text(url: str) -> str:
    try:
        raw = plain.fetch(url)  # 내부망 주소는 여기서 막힌다
    except plain.PlainError as e:
        raise llm.LLMError(e.status, str(e))
    raw = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", raw)
    text = re.sub(r"\s+", " ", re.sub(r"(?s)<[^>]+>", " ", raw)).strip()
    if len(text) < 200:
        raise llm.LLMError(422, "페이지에서 공고 본문을 읽지 못했어요(로그인이 필요하거나 이미지 공고일 수 있어요). 본문을 붙여 넣어 주세요")
    return text


def _run_api(job: dict, text: str):
    try:
        url = text if re.match(r"https?://\S+$", text) else None
        if url:
            job["log"].append("공고 페이지 읽는 중")
            text = _page_text(url)
        job["log"].append("AI가 마감·회사·직무를 뽑는 중")
        f = llm.extract_posting(text)
        rec = {k: f.get(k) for k in ("company", "role", "deadline_date", "deadline_time", "rolling", "employment",
                                      "location", "stack", "summary", "next")}
        rec["url"] = url
        p = store.add(rec)
        dl = f.get("deadline_date") or ("수시채용" if f.get("rolling") else "마감 확인 필요")
        job["result"] = f"{p['company']} · {p['role']}\n마감: {dl}{' ' + f['deadline_time'] if f.get('deadline_time') else ''}\n{f.get('summary') or ''}"
        if f.get("confidence") == "low":
            job["result"] += "\n(AI가 확신하지 못했어요. 마감일을 한 번 확인해 주세요)"
        if settings.load()["autoDeep"] and claude_available():
            quick = job["result"]
            job["log"].append("등록 완료 · Claude Code로 직무분석·지원전략 작성 중")
            _run(job, url or f"{p['company']} {p['role']} 공고. 요약: {f.get('summary') or ''}")
            if not job.get("error"):
                job["result"] = quick + "\n\n" + (job.get("result") or "")
            return
        job["status"] = "done"
    except (llm.LLMError, store.StoreError) as e:
        job["error"], job["status"] = str(e), "error"
    except Exception as e:
        job["error"], job["status"] = f"{type(e).__name__}: {e}", "error"
    job["finished"] = time.time()


def start(body: dict) -> dict:
    text = str(body.get("text", "")).strip()
    if not text:
        raise IntakeError(400, "공고 URL이나 JD 원문을 넣어 주세요")
    deep = bool(body.get("deep"))
    if provider()["mode"] == "none" and not deep:
        raise IntakeError(400, "AI 없이 모드는 화면에서 바로 확인하고 등록해요")
    if deep:
        if not claude_available():
            raise IntakeError(409, "Claude Code(claude 명령)를 찾지 못했어요. 설치하고 한 번 로그인해 주세요")
    elif not provider()["connected"]:
        raise IntakeError(409, provider()["detail"])
    with _lock:
        if _running():
            raise IntakeError(409, "이미 분석 중인 공고가 있습니다. 끝난 뒤에 넣어 주세요")
        job = {"id": uuid.uuid4().hex[:12], "status": "running", "input": text[:200], "log": [],
               "result": "", "error": "", "started": time.time(), "finished": None}
        _jobs[job["id"]] = job
    threading.Thread(target=_run if deep or provider()["mode"] == "claude-code" else _run_api, args=(job, text), daemon=True).start()
    return {"id": job["id"]}


def status(job_id: str) -> dict:
    job = _jobs.get(job_id)
    if job is None:
        raise IntakeError(404, "이 분석 기록을 찾지 못했습니다(서버를 다시 켰다면 사라집니다)")
    return {k: v for k, v in job.items() if not k.startswith("_")}


def state() -> dict:
    """화면이 처음 열릴 때: 연결 상태와 진행 중인 분석."""
    run = _running()
    return {"provider": provider(), "deepAvailable": claude_available(), "running": status(run["id"]) if run else None}
