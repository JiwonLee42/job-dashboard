"""DeepSeek 연결. OpenAI 호환 API 라서 표준 라이브러리(urllib)만으로 부른다.

키는 코드나 화면에 두지 않는다. 아래 둘 중 하나에 직접 넣는다(먼저 찾은 것을 쓴다).
  1) 환경변수 DEEPSEEK_API_KEY
  2) 이 폴더의 `.env` 파일 한 줄:  DEEPSEEK_API_KEY=sk-...   (.gitignore 에 들어 있다)
모델은 설정에서 고른다(DeepSeek 기본 deepseek-flash). 공고 한 건은 입력 몇천 토큰이라 비용은 거의 들지 않는다.
공고 분석에는 공고 본문만 보낸다. 자소서 문단은 조립 창에서 'AI로 잇기'를 누를 때만, 고른 것만 보낸다.
"""
import json
import os
import re
import subprocess
import tempfile
import urllib.error
import urllib.request
from datetime import date, datetime
from pathlib import Path

import edit
import osinfo
import settings

HERE = Path(__file__).resolve().parent
# 가격은 바뀔 수 있어 화면에는 '대략'으로만 쓴다. 100만 토큰당 달러(캐시 미적중 기준 근사치).
PRICE_IN, PRICE_OUT = 0.28, 0.42


class LLMError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _preset() -> dict:
    return settings.PRESETS[settings.load()["api"]["preset"]]


def _key() -> str:
    s = settings.load()
    k = settings.key_for(s)
    if k:
        return k
    if _preset().get("nokey"):
        return "none"  # Ollama 같은 내 컴퓨터 서버는 키가 필요 없다
    env = HERE / ".env"  # DeepSeek 키는 DeepSeek 주소로만 보낸다
    if base_url() == settings.PRESETS["deepseek"]["base_url"] and env.is_file():
        for line in env.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*DEEPSEEK_API_KEY\s*=\s*(.+?)\s*$", line)
            if m:
                return m.group(1).strip("'\"")
    return ""


def models(preset: str) -> list:
    """업체가 지금 받는 모델 이름. 저장해 둔 키를 그 업체 주소로만 보낸다. 못 받으면 빈 목록."""
    p = settings.PRESETS.get(preset)
    if not p:
        return []
    s = settings.load()
    base = (p["base_url"] or (s["api"]["base_url"] if s["api"]["preset"] == preset else "")).rstrip("/")
    key = s["api"]["keys"].get(preset) or (os.environ.get(p["env"], "") if p["env"] else "")
    if not base or not (key or p.get("nokey")):
        return []
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    if preset == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{base}/models", headers=headers), timeout=8) as r:
            names = [str(m["id"]).removeprefix("models/") for m in json.loads(r.read())["data"]]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    return sorted(n for n in names if not re.search(r"embed|whisper|tts|audio|image|dall|moderation|rerank", n))


def model() -> str:
    return settings.load()["api"]["model"]


def base_url() -> str:
    return settings.load()["api"]["base_url"].rstrip("/")


def configured() -> bool:
    return bool(_key())


def status() -> dict:
    u = usage()
    label = settings.PRESETS.get(settings.load()["api"]["preset"], {}).get("label", "API")
    return {"connected": configured(), "name": f"{label} ({model()})", "preset": settings.load()["api"]["preset"],
            "detail": "" if configured() else "API 키가 없어요. 설정(톱니바퀴)에서 키를 넣어 주세요.",
            "usage": u}


def _usage_file() -> Path:
    return edit.DATA_DIR / "llm-usage.json"


def usage() -> dict:
    month = datetime.now().strftime("%Y-%m")
    try:
        d = json.loads(_usage_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    m = d.get(month, {"calls": 0, "in": 0, "out": 0})
    price = _preset().get("price")  # 가격을 아는 업체만 달러로 보여 주고, 나머지는 토큰 수만 보여 준다
    return {"month": month, "calls": m["calls"], "tokens": m["in"] + m["out"],
            "usd": round(m["in"] / 1e6 * price[0] + m["out"] / 1e6 * price[1], 4) if price else None}


def _count(tin: int, tout: int):
    month = datetime.now().strftime("%Y-%m")
    try:
        d = json.loads(_usage_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    m = d.setdefault(month, {"calls": 0, "in": 0, "out": 0})
    m["calls"] += 1
    m["in"] += tin
    m["out"] += tout
    edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
    _usage_file().write_text(json.dumps(d), encoding="utf-8")


# 공고 본문은 믿을 수 없는 글이라, Codex 가 명령 실행·파일 읽기·웹 접속 같은 도구를 쓰지 못하게 끄고 부른다.
CODEX_OFF = ("shell_tool", "unified_exec", "apps", "plugins", "hooks", "multi_agent", "browser_use", "browser_use_external",
             "in_app_browser", "computer_use", "image_generation", "skill_search", "tool_suggest")


def _codex(prompt: str, timeout: int) -> str:
    path = settings.codex_path()
    if not path:
        raise LLMError(409, "Codex(codex 명령)를 찾지 못했어요. 설치하고 codex login 으로 로그인해 주세요")
    with tempfile.TemporaryDirectory(prefix="jd-codex-") as tmp:
        out = Path(tmp) / "answer.txt"
        cmd = [path, "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules",
               "--sandbox", "read-only", "--color", "never", "-C", tmp, "-c", 'web_search="disabled"', "-o", str(out)]
        for feature in CODEX_OFF:
            cmd += ["--disable", feature]
        env = {**os.environ, "PATH": os.pathsep.join([str(Path(path).parent), os.environ.get("PATH", "")])}  # codex 는 node 가 필요하다
        try:
            done = subprocess.run(cmd + ["-"], input=prompt, capture_output=True, text=True, encoding="utf-8", timeout=timeout, env=env, **osinfo.QUIET)
        except subprocess.TimeoutExpired:
            raise LLMError(502, "Codex 응답이 너무 오래 걸렸어요. 다시 시도해 주세요")
        except OSError as e:
            raise LLMError(502, f"Codex를 실행하지 못했어요: {e}")
        text = out.read_text(encoding="utf-8").strip() if out.is_file() else ""
        if done.returncode != 0 or not text:
            tail = (done.stderr or done.stdout or "").strip().splitlines()
            raise LLMError(502, f"Codex가 답하지 못했어요. codex login 상태를 확인해 주세요. {tail[-1][:200] if tail else ''}".strip())
        return text


def chat_text(system: str, user: str, max_tokens: int = 4000, as_json: bool = False, timeout: int = 180) -> str:
    if settings.load()["provider"] == "codex":
        return _codex(f"{system}\n\n아래 내용만 보고 답해라. 도구를 쓰지 말고 답만 출력해라.\n\n---\n{user}", max(timeout, 180))
    key = _key()
    if not key:
        raise LLMError(409, status()["detail"])
    body = {"model": model(), "temperature": 0, "max_tokens": max_tokens,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
    if settings.load()["api"]["preset"] == "deepseek":  # 생각하기가 기본이라 끈다. 켜 두면 느리고 답이 잘린다
        body["thinking"] = {"type": "disabled"}
    if as_json and _preset().get("json"):
        body["response_format"] = {"type": "json_object"}
    req = urllib.request.Request(f"{base_url()}/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            res = json.loads(r.read())
    except urllib.error.HTTPError as e:
        who = _preset()["label"]
        hint = {401: "키가 올바르지 않아요", 402: f"{who} 잔액이 부족해요", 404: "주소나 모델 이름이 맞지 않아요. 설정에서 확인해 주세요",
                429: "요청이 너무 많거나 한도를 넘었어요. 잠시 뒤에 다시 해 주세요"}.get(e.code, f"{who} 오류 {e.code}")
        raise LLMError(502, hint)
    except (urllib.error.URLError, TimeoutError):
        raise LLMError(502, f"{_preset()['label']}에 연결하지 못했어요. 인터넷과 주소를 확인해 주세요")
    u = res.get("usage") or {}
    _count(int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0)))
    try:
        return res["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError):
        raise LLMError(502, "AI 답변을 읽지 못했어요. 다시 시도해 주세요")


def chat_json(system: str, user: str, max_tokens: int = 900) -> dict:
    content = chat_text(system, user, max_tokens, as_json=True, timeout=60)
    try:
        return json.loads(content)
    except ValueError:  # JSON 모드가 없는 업체는 코드블록이나 설명이 붙어 올 수 있어 첫 JSON 객체만 꺼낸다
        m = re.search(r"\{.*\}", content, re.S)
        try:
            return json.loads(m.group(0)) if m else (_ for _ in ()).throw(ValueError())
        except ValueError:
            raise LLMError(502, "AI 답변을 읽지 못했어요. 모델을 바꾸거나 다시 시도해 주세요")


SYSTEM = """너는 채용공고에서 지원 관리에 필요한 사실만 뽑는 도우미다. 공고에 없는 내용은 추측하지 말고 null 로 둔다.
오늘 날짜는 {today} 이다. 마감 연도가 없으면 오늘 이후 가장 가까운 날짜로 본다.
반드시 아래 키만 가진 JSON 객체 하나로 답한다.
{{"company": "회사명", "role": "직무명(공고 제목 그대로 짧게)", "deadline_date": "YYYY-MM-DD 또는 null",
 "deadline_time": "HH:MM 또는 null", "rolling": 상시·수시채용이면 true, "employment": "신입|경력|인턴|기타 중 하나 또는 null",
 "location": "근무지 또는 null", "stack": ["요구·우대 기술 최대 6개"], "summary": "공고 한 줄 요약 60자 이내",
 "next": "지원하려면 지금 할 다음 한 단계를 30자 이내로(예: 이력서 확인 후 지원서 작성)", "confidence": "high|medium|low"}}
summary 와 next 는 화면에 그대로 보인다. 마침표, 따옴표 없이 짧고 깔끔한 말로 쓴다.
마감이 '채용 시 마감'이면 rolling 을 true 로, 마감일은 null 로 둔다."""


def extract_posting(text: str) -> dict:
    out = chat_json(SYSTEM.format(today=date.today().isoformat()), text[:14000])
    out["company"] = str(out.get("company") or "").strip()
    out["role"] = str(out.get("role") or "").strip()
    if not out["company"]:
        raise LLMError(422, "회사명을 찾지 못했어요. 공고 본문을 더 넣어 주세요")
    return out
