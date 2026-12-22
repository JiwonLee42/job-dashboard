"""job-dashboard 데스크톱 앱 실행기. 서버를 안에서 띄우고 앱 창(WebView)으로 보여 준다.

첫 실행에 취준 문서 폴더(00_마스터_현황/대시보드.md 가 있는 폴더)를 한 번 고른다.
설정과 처리 기록은 ~/Library/Application Support/job-dashboard/ 에 둔다.
폴더를 바꾸려면 그 안의 config.json 을 지우고 다시 실행한다.
"""
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import webview

APP = "job-dashboard"
SUPPORT = Path.home() / "Library" / "Application Support" / APP
CONFIG = SUPPORT / "config.json"
DASH_REL = Path("00_마스터_현황") / "대시보드.md"
OBSIDIAN_CONFIG = Path.home() / "Library" / "Application Support" / "obsidian" / "obsidian.json"
DEMO_ROOT = Path(__file__).resolve().parent / "demo" / "vault" / "취준"
DEMO_PLAN = Path(__file__).resolve().parent / "demo" / "vault" / "계획" / "위클리먼슬리계획"


def _osa(script: str) -> str:
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def _alert(msg: str):
    _osa(f'display dialog "{msg}" with title "{APP}" buttons {{"확인"}} default button 1')


def _pick_root():
    out = _osa('POSIX path of (choose folder with prompt "취준 문서 폴더를 골라 주세요 (00_마스터_현황 폴더가 들어 있는 곳)")')
    return Path(out) if out else None


def _find_obsidian_root():
    """최근에 열었던 옵시디언 Vault 중 대시보드가 있는 곳을 자동으로 찾는다."""
    try:
        data = json.loads(OBSIDIAN_CONFIG.read_text(encoding="utf-8"))
        vaults = sorted((data.get("vaults") or {}).values(), key=lambda v: (not v.get("open", False), -v.get("ts", 0)))
        for item in vaults:
            root = Path(item.get("path", "")).expanduser()
            # 기존 Vault는 취준 자료를 portfolios 아래에 둔 구조도 지원한다.
            for candidate in (root, root / "portfolios"):
                if (candidate / DASH_REL).is_file():
                    return candidate
    except (OSError, ValueError, TypeError):
        pass
    return None


def _root() -> Path:
    if CONFIG.is_file():
        try:
            root = Path(json.loads(CONFIG.read_text(encoding="utf-8"))["root"])
            if (root / DASH_REL).is_file():
                return root
        except (KeyError, ValueError, OSError):
            pass
    auto = _find_obsidian_root()
    if auto:
        SUPPORT.mkdir(parents=True, exist_ok=True)
        CONFIG.write_text(json.dumps({"root": str(auto)}, ensure_ascii=False), encoding="utf-8")
        return auto
    if (DEMO_ROOT / DASH_REL).is_file():
        SUPPORT.mkdir(parents=True, exist_ok=True)
        CONFIG.write_text(json.dumps({"root": str(DEMO_ROOT), "demo": True}, ensure_ascii=False), encoding="utf-8")
        return DEMO_ROOT
    while True:
        root = _pick_root()
        if root is None:
            sys.exit(0)
        if (root / DASH_REL).is_file():
            SUPPORT.mkdir(parents=True, exist_ok=True)
            CONFIG.write_text(json.dumps({"root": str(root)}, ensure_ascii=False), encoding="utf-8")
            return root
        _alert("이 폴더에는 00_마스터_현황/대시보드.md 가 없어요. 다른 폴더를 골라 주세요.")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main():
    # Finder에서 열면 셸 PATH가 없어 claude 명령을 못 찾는다
    os.environ["PATH"] = os.pathsep.join([os.environ.get("PATH", ""), str(Path.home() / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"])
    if "--test-notification" in sys.argv:  # 묶은 앱에서 알림이 되는지 확인할 때 쓴다
        import notify_mac
        SUPPORT.mkdir(parents=True, exist_ok=True)
        import contextlib
        with open(SUPPORT / "notify-test.log", "w", encoding="utf-8") as log, contextlib.redirect_stdout(log):
            print("sent" if notify_mac.send("마감 알림 테스트", "이 알림이 보이면 설정이 끝난 거예요") else "failed")
        return
    root = _root()
    data = SUPPORT / "data"
    data.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    import serve  # 앱으로 묶을 때 함께 들어가도록 여기서 가져온다
    argv = ["--port", str(port), "--md", str(root / DASH_REL), "--root", str(root), "--data-dir", str(data)]
    if root == DEMO_ROOT and DEMO_PLAN.is_dir():
        argv += ["--plan-dir", str(DEMO_PLAN)]
    threading.Thread(target=serve.main, args=(argv,), daemon=True).start()
    url = f"http://127.0.0.1:{port}/"
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1).read(1)
            break
        except OSError:
            time.sleep(0.1)
    import alerts
    import notify_mac
    alerts.start(notify_mac.send)
    webview.create_window("커리어보드", url, width=1360, height=880, min_size=(980, 640))
    webview.start()


if __name__ == "__main__":
    main()
