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


def _osa(script: str) -> str:
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def _alert(msg: str):
    _osa(f'display dialog "{msg}" with title "{APP}" buttons {{"확인"}} default button 1')


def _pick_root():
    out = _osa('POSIX path of (choose folder with prompt "취준 문서 폴더를 골라 주세요 (00_마스터_현황 폴더가 들어 있는 곳)")')
    return Path(out) if out else None


def _root() -> Path:
    if CONFIG.is_file():
        try:
            root = Path(json.loads(CONFIG.read_text(encoding="utf-8"))["root"])
            if (root / DASH_REL).is_file():
                return root
        except (KeyError, ValueError, OSError):
            pass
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
    root = _root()
    data = SUPPORT / "data"
    data.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    import serve  # 앱으로 묶을 때 함께 들어가도록 여기서 가져온다
    argv = ["--port", str(port), "--md", str(root / DASH_REL), "--root", str(root), "--data-dir", str(data)]
    threading.Thread(target=serve.main, args=(argv,), daemon=True).start()
    url = f"http://127.0.0.1:{port}/"
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1).read(1)
            break
        except OSError:
            time.sleep(0.1)
    webview.create_window("취업 대시보드", url, width=1360, height=880, min_size=(980, 640))
    webview.start()


if __name__ == "__main__":
    main()
