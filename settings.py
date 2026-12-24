"""설정: 공고 넣기에 쓸 AI를 고른다.

- claude-code : 이 컴퓨터의 Claude Code 로그인으로 직무분석·지원전략까지 만든다(구독 사용량, 몇 분).
- codex       : 이 컴퓨터의 Codex 로그인으로 공고를 읽고 자소서 문단을 잇는다(구독 사용량). 깊은 분석은 Claude Code 몫.
- api         : OpenAI 호환 API로 공고에서 마감·회사·직무만 뽑는다(몇 초, 거의 무료).
  아래 PRESETS 중 하나를 고르거나 '직접 입력'으로 주소와 모델을 넣는다.
키는 `<data-dir>/settings.json` 에 업체별로 저장하고 화면에는 끝 4자리만 돌려준다.
윈도우는 파일 권한(600)이 통하지 않아서 키를 DPAPI 로 암호화해 둔다. 그 윈도우 계정만 풀 수 있다.
맥·리눅스는 암호화하지 않고 내 계정만 읽는 권한(600)으로 둔다.
모델 이름은 업체가 바꿀 수 있어서 기본값은 참고용이다. 안 맞으면 설정에서 고치면 된다.
"""
import base64
import json
import os
import shutil
import subprocess
import sys

import shlex
from pathlib import Path
from urllib.parse import urlparse

import edit
import parse

# json: True 면 response_format=json_object 를 보낸다(지원하지 않는 곳은 프롬프트로만 JSON 을 요구한다).
PRESETS = {
    "deepseek": {"label": "DeepSeek", "base_url": "https://api.deepseek.com", "model": "deepseek-flash", "models": ["deepseek-flash", "deepseek-v4-pro"], "json": True, "env": "DEEPSEEK_API_KEY", "note": "저렴하고 빠름", "price": [0.3, 1.2]},
    "openai": {"label": "OpenAI", "base_url": "https://api.openai.com/v1", "model": "gpt-4o-mini", "json": True, "env": "OPENAI_API_KEY", "note": "GPT 계열"},
    "anthropic": {"label": "Anthropic (Claude API)", "base_url": "https://api.anthropic.com/v1", "model": "claude-haiku-5-5", "json": False, "env": "ANTHROPIC_API_KEY", "note": "Claude 모델을 API 키로"},
    "gemini": {"label": "Google Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "model": "gemini-2.0-flash", "json": True, "env": "GEMINI_API_KEY", "note": "무료 구간 있음"},
    "groq": {"label": "Groq", "base_url": "https://api.groq.com/openai/v1", "model": "llama-3.3-70b-versatile", "json": True, "env": "GROQ_API_KEY", "note": "아주 빠름"},
    "openrouter": {"label": "OpenRouter", "base_url": "https://openrouter.ai/api/v1", "model": "deepseek/deepseek-chat", "json": False, "env": "OPENROUTER_API_KEY", "note": "여러 업체 모델을 한 키로"},
    "mistral": {"label": "Mistral", "base_url": "https://api.mistral.ai/v1", "model": "mistral-small-latest", "json": True, "env": "MISTRAL_API_KEY", "note": ""},
    "xai": {"label": "xAI (Grok)", "base_url": "https://api.x.ai/v1", "model": "grok-3-mini", "json": True, "env": "XAI_API_KEY", "note": ""},
    "qwen": {"label": "Alibaba Qwen", "base_url": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", "model": "qwen-plus", "json": True, "env": "DASHSCOPE_API_KEY", "note": ""},
    "moonshot": {"label": "Moonshot (Kimi)", "base_url": "https://api.moonshot.ai/v1", "model": "kimi-k2-0905-preview", "json": False, "env": "MOONSHOT_API_KEY", "note": ""},
    "zhipu": {"label": "Zhipu (GLM)", "base_url": "https://open.bigmodel.cn/api/paas/v4", "model": "glm-4-flash", "json": False, "env": "ZHIPUAI_API_KEY", "note": "무료 모델 있음"},
    "ollama": {"label": "Ollama (내 컴퓨터)", "base_url": "http://localhost:11434/v1", "model": "llama3.2", "json": False, "env": "", "note": "키 필요 없음, 완전 로컬", "nokey": True},
    "custom": {"label": "직접 입력 (OpenAI 호환)", "base_url": "", "model": "", "json": False, "env": "", "note": "주소와 모델을 직접"},
}
DEFAULT_PRESET = "deepseek"


class SettingsError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _file():
    return edit.DATA_DIR / "settings.json"


SEALED = "dpapi:"


def _dpapi(data: bytes, seal: bool) -> bytes:
    """윈도우 DPAPI. 실패하면 OSError."""
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]

    buf = ctypes.create_string_buffer(data, len(data))
    src, out = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    call = crypt.CryptProtectData if seal else crypt.CryptUnprotectData
    if not call(ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(out)):  # 0x1: 창을 띄우지 않는다
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        free = ctypes.WinDLL("kernel32").LocalFree
        free.argtypes = [ctypes.c_void_p]
        free(out.data)


def _seal(key: str) -> str:
    if sys.platform != "win32" or not key or key.startswith(SEALED):
        return key
    return SEALED + base64.b64encode(_dpapi(key.encode("utf-8"), True)).decode("ascii")


def _reveal(value: str) -> str:
    if not value.startswith(SEALED):
        return value
    try:
        return _dpapi(base64.b64decode(value[len(SEALED):]), False).decode("utf-8")
    except (OSError, ValueError, AttributeError):  # 다른 컴퓨터에서 옮겨 온 파일 등: 다시 넣게 한다
        return ""


def _write(s: dict):
    """키를 암호화해서 쓴다. 받은 값은 바꾸지 않는다."""
    api = {**s["api"], "keys": {k: _seal(v) for k, v in s["api"]["keys"].items()}}
    edit.DATA_DIR.mkdir(parents=True, exist_ok=True)
    f = _file()
    if f.is_file():
        try:
            json.loads(f.read_text(encoding="utf-8"))
        except ValueError:  # 깨진 파일은 덮어쓰기 전에 남겨 둔다
            os.replace(f, f.with_suffix(".broken"))
    tmp = f.with_suffix(".tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
        out.write(json.dumps({**s, "api": api}, ensure_ascii=False, indent=1))
    os.replace(tmp, f)


def load() -> dict:
    try:
        d = json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    old = d.get("api") or {}
    preset = old.get("preset") if old.get("preset") in PRESETS else DEFAULT_PRESET
    p = PRESETS[preset]
    keys = dict(old.get("keys") or {})
    if old.get("key") and preset not in keys:  # 예전 형식(키 하나)을 옮긴다
        keys[preset] = old["key"]
    plain = [k for k in keys.values() if k and not k.startswith(SEALED)]
    keys = {k: r for k, v in keys.items() if (r := _reveal(v))}
    name = old.get("model") or p["model"]
    if preset == "deepseek" and name in ("deepseek-chat", "deepseek-reasoner"):  # 2026-07-24 에 종료하기로 한 옛 이름
        name = p["model"]
    api = {"preset": preset, "base_url": old.get("base_url") or p["base_url"], "model": name, "keys": keys}
    provider = d.get("provider")
    if not provider:  # 고른 적이 없고 API 키도 없으면, 설치된 Claude Code 를 바로 쓴다
        has_key = keys.get(preset) or os.environ.get(p["env"] or "", "")
        provider = "claude-code" if not has_key and shutil.which("claude") else "api"
        if provider == "api" and not has_key and __import__("relay").url():
            provider = "free"
    s = {"provider": provider, "autoDeep": bool(d.get("autoDeep")), "api": api}
    if plain and sys.platform == "win32":  # 예전 버전이 그대로 적어 둔 키는 처음 읽을 때 암호화한다
        try:
            _write(s)
        except OSError:
            pass
    return s


def key_for(s: dict) -> str:
    a = s["api"]
    p = PRESETS[a["preset"]]
    return (a["keys"].get(a["preset"]) or (os.environ.get(p["env"], "") if p["env"] else "")).strip()


def public() -> dict:
    s = load()
    tails = {}
    for pid, p in PRESETS.items():
        k = s["api"]["keys"].get(pid) or (os.environ.get(p["env"], "") if p["env"] else "")
        tails[pid] = {"hasKey": bool(k) or bool(p.get("nokey")), "tail": k[-4:] if k else "", "fromEnv": not s["api"]["keys"].get(pid) and bool(k)}
    presets = {pid: {k: v for k, v in p.items() if k not in ("env", "price")} for pid, p in PRESETS.items()}
    import update
    return {"version": update.VERSION, "store": update.from_store(), "provider": s["provider"], "autoDeep": s["autoDeep"], "claudeCode": bool(shutil.which("claude")), "codex": bool(codex_path()),
            "mcp": mcp_command(), "free": bool(__import__("relay").url()), "mcpCodex": mcp_command().replace("claude mcp add", "codex mcp add", 1), "presets": presets, "keys": tails, "api": {"preset": s["api"]["preset"], "base_url": s["api"]["base_url"], "model": s["api"]["model"]}}


def codex_path() -> str:
    """codex 명령 위치. 실행 프로그램은 셸 PATH 가 없어서 노드 버전 관리자 폴더도 찾아본다."""
    found = shutil.which("codex")
    if found:
        return found
    home = Path.home()
    for pattern in (".local/share/mise/installs/node/*/bin/codex", ".nvm/versions/node/*/bin/codex", ".volta/bin/codex"):
        hits = sorted(home.glob(pattern))
        if hits:
            return str(hits[-1])
    return ""


def mcp_command() -> str:
    if getattr(sys, "frozen", False):  # 설치한 앱에는 .py 파일이 없어서 앱 자신을 서버로 띄운다
        run = [sys.executable, "--mcp"]
    else:
        run = ["python" if sys.platform == "win32" else "python3", str(Path(__file__).resolve().parent / "mcp_server.py")]
    parts = ["claude", "mcp", "add", "job-dashboard", "--", *run,
             "--md", str(parse.DASHBOARD), "--root", str(parse.ROOT), "--data-dir", str(edit.DATA_DIR)]
    if sys.platform == "win32":  # 윈도우 명령 창은 작은따옴표를 모른다
        return subprocess.list2cmdline(parts)
    return " ".join(shlex.quote(x) for x in parts)


def _valid_url(u: str) -> bool:
    try:
        p = urlparse(u)
    except ValueError:
        return False
    if p.username or p.password or not p.hostname:
        return False
    return p.scheme == "https" or (p.scheme == "http" and p.hostname in ("localhost", "127.0.0.1", "::1"))


def save(body: dict) -> dict:
    s = load()
    prov = str(body.get("provider", s["provider"]))
    if prov not in ("free", "claude-code", "codex", "api", "none"):
        raise SettingsError(400, "알 수 없는 연결 방식이에요")
    s["provider"] = prov
    if "autoDeep" in body:
        s["autoDeep"] = bool(body["autoDeep"])
    a = body.get("api") or {}
    if a:
        preset = str(a.get("preset", s["api"]["preset"]))
        if preset not in PRESETS:
            raise SettingsError(400, "알 수 없는 API 종류예요")
        s["api"]["preset"] = preset
        base = str(a.get("base_url") or PRESETS[preset]["base_url"]).strip().rstrip("/")
        if not _valid_url(base):
            raise SettingsError(400, "주소는 https:// 로 시작해야 해요(내 컴퓨터의 localhost 는 http 도 돼요)")
        s["api"]["base_url"] = base
        s["api"]["model"] = str(a.get("model") or PRESETS[preset]["model"]).strip()
        if a.get("key"):  # 비워 두면 기존 키를 그대로 둔다
            s["api"]["keys"][preset] = str(a["key"]).strip()
        if a.get("clearKey"):
            s["api"]["keys"].pop(preset, None)
    try:
        _write(s)
    except OSError:
        raise SettingsError(500, "키를 안전하게 저장하지 못했어요")
    return public()
