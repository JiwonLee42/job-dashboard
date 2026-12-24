"""자소서 조립: 고른 문단을 기억하고, 연결된 AI로 문단 사이를 이어 준다.

- 고른 문단과 AI 결과는 문항별로 `.data/essays.json` 에 둔다. 원본 마크다운은 고치지 않는다.
- 사용자가 버튼을 누를 때만 보낸다. 보내는 것은 화면의 프롬프트(문항, 공고 요약, 고른 문단, 규칙)뿐이다.
- Claude Code 는 도구 없이 빈 폴더에서 돌려 내 문서를 읽거나 고칠 수 없게 한다.
"""
import hashlib
import json
import os
import subprocess
import tempfile
import threading
import time

import edit
import intake
import llm
import osinfo

TIMEOUT = 5 * 60
# 저장 한도. 넘으면 자르지 않고 저장을 거절한다
MAX_QUESTIONS, MAX_QUESTION = 30, 2000
MAX_PICKED, MAX_TEXTS, MAX_TEXT = 30, 60, 5000
SYSTEM = "너는 지원자가 직접 쓴 자소서 문단을 매끄럽게 이어 주는 편집자다. 없는 경험, 수치, 성과를 만들지 않는다. 완성된 본문만 출력한다."

_lock = threading.Lock()
_jobs = {}  # key -> {"status", "error", "started"}


class EssayError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _file():
    return edit.DATA_DIR / "essays.json"


def _read() -> dict:
    try:
        return json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def started() -> set:
    """자소서를 쓰기 시작한 공고의 id. 키는 `공고id|문항` 이다."""
    return {k.split("|", 1)[0] for k, v in _read().items() if "|" in k and (v.get("ids") or v.get("texts") or v.get("result"))}


def _update(key: str, values: dict):
    with _lock:
        data = _read()
        data[key] = {**data.get(key, {}), **values}
        edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp = _file().with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, _file())


def _key(body: dict) -> str:
    key = str(body.get("key", "")).strip()
    if not key:
        raise EssayError(400, "어느 문항인지 알 수 없어요")
    if len(key) > 400:  # 잘라 쓰면 앞부분이 같은 긴 문항끼리 덮어쓴다
        key = key[:350] + "#" + hashlib.sha1(key.encode()).hexdigest()
    return key


def get(body: dict) -> dict:
    key = _key(body)
    saved = _read()
    d, job = saved.get(key) or saved.get(str(body.get("key", "")).strip()[:400], {}), _jobs.get(key, {})  # 예전에 잘라서 저장한 것도 읽는다
    return {"ids": d.get("ids"), "texts": d.get("texts", {}), "result": d.get("result", ""), "source": d.get("source", ""),
            "status": job.get("status", ""), "error": job.get("error", ""), "questions": d.get("questions", []),
            "seconds": round(time.time() - job["started"]) if job else 0}


def save(body: dict) -> dict:
    if isinstance(body.get("questions"), list):  # 지원 화면에서 복사해 온 문항
        questions = [str(q).strip() for q in body["questions"] if str(q).strip()]
        if len(questions) > MAX_QUESTIONS:
            raise EssayError(400, f"문항은 {MAX_QUESTIONS}개까지 저장할 수 있어요")
        for n, q in enumerate(questions, 1):
            if len(q) > MAX_QUESTION:
                raise EssayError(400, f"{n}번 문항이 {MAX_QUESTION}자를 넘어요")
        _update(_key(body), {"questions": questions})
        return {}
    values = {"ids": [str(i) for i in body.get("ids") or []]}
    if len(values["ids"]) > MAX_PICKED:
        raise EssayError(400, f"문단은 {MAX_PICKED}개까지 담을 수 있어요")
    if isinstance(body.get("texts"), dict):  # 블록을 고친 글. 원본과 같은 것은 화면이 보내지 않는다
        values["texts"] = {str(k): str(v) for k, v in body["texts"].items()}
        if len(values["texts"]) > MAX_TEXTS:
            raise EssayError(400, f"고친 문단은 {MAX_TEXTS}개까지 저장할 수 있어요")
        if any(len(v) > MAX_TEXT for v in values["texts"].values()):
            raise EssayError(400, f"한 문단은 {MAX_TEXT}자까지 저장할 수 있어요")
    _update(_key(body), values)
    return {}


def _claude(prompt: str) -> str:
    cmd = [osinfo.command("claude"), "-p", "--tools", "", "--disable-slash-commands", "--strict-mcp-config",
           "--no-session-persistence", "--system-prompt", SYSTEM]
    with tempfile.TemporaryDirectory() as empty:
        try:
            r = subprocess.run(cmd, input=prompt, cwd=empty, capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT, **osinfo.QUIET)
        except subprocess.TimeoutExpired:
            raise EssayError(504, "시간이 너무 오래 걸려 멈췄어요. 다시 시도해 주세요")
        except OSError as exc:
            raise EssayError(502, f"Claude Code를 실행하지 못했어요: {exc}")
    if r.returncode != 0:
        raise EssayError(502, (r.stderr or r.stdout).strip()[-300:] or "Claude Code가 오류로 끝났어요")
    return r.stdout


def _run(key: str, prompt: str, source: str, mode: str):
    job = _jobs[key]
    try:
        text = (llm.chat_text(SYSTEM, prompt) if mode in ("api", "codex") else _claude(prompt)).strip()
        if not text:
            raise EssayError(502, "AI가 빈 답을 보냈어요. 다시 시도해 주세요")
        _update(key, {"result": text, "source": source})
        job["status"] = "done"
    except Exception as exc:  # 스레드 안의 오류는 화면에 그대로 알린다
        job.update(status="failed", error=str(exc))


def start(body: dict) -> dict:
    key, prompt = _key(body), str(body.get("prompt", "")).strip()
    if not prompt:
        raise EssayError(400, "문단을 먼저 골라 주세요")
    p = intake.provider()
    if p["mode"] == "none" or not p["connected"]:
        raise EssayError(409, "AI를 먼저 연결해 주세요")
    with _lock:
        if _jobs.get(key, {}).get("status") == "running":
            raise EssayError(409, "이미 만들고 있어요")
        _jobs[key] = {"status": "running", "error": "", "started": time.time()}
    threading.Thread(target=_run, args=(key, prompt, str(body.get("source", "")), p["mode"]), daemon=True).start()
    return {}
