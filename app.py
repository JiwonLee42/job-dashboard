"""job-dashboard 데스크톱 앱 실행기. 서버를 안에서 띄우고 앱 창(WebView)으로 보여 준다.

첫 실행에 문서 폴더(~/Documents/커리어보드)를 새로 만들거나 기존 폴더를 한 번 고른다.
설정과 처리 기록은 맥은 ~/Library/Application Support/job-dashboard/, 윈도우는 %APPDATA%\\job-dashboard\\ 에 둔다.
폴더를 바꾸려면 그 안의 config.json 을 지우고 다시 실행한다.
"""
import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import webview

import osinfo

APP = "job-dashboard"
SUPPORT = osinfo.support_dir(APP)
CONFIG = SUPPORT / "config.json"
DASH_REL = Path("00_마스터_현황") / "대시보드.md"
WORKSPACE = Path.home() / "Documents" / "커리어보드"
STARTER = """# 지원 현황

## 지원 우선순위

### 다가오는 마감

| 날짜 | 회사 / 직무 | 포트폴리오/자소서 | 남은 준비 |
| --- | --- | --- | --- |

### 마감 미정·수시채용

| 회사 / 직무 | 상태 | 비고 |
| --- | --- | --- |

## 지금 할 일 — 최대 3개

## 공고별 진행 현황

| 회사 / 직무 | 분석 | 자소서 | 포트폴리오 | 제출 | 다음 한 단계 | 연결 |
| --- | --- | --- | --- | --- | --- | --- |

## 전형 일정

| 일시 | 회사 / 직무 | 전형 | 비고 |
| --- | --- | --- | --- |

## 제출·결과 기록

| 날짜 | 회사 / 직무 | 이벤트 | 결과 / 다음 행동 | 이력서 | 포트폴리오 | 맞춤 정도 |
|---|---|---|---|---|---|---|
"""
DEMO_ROOT = Path(__file__).resolve().parent / "demo" / "vault" / "취준"
DEMO_PLAN = Path(__file__).resolve().parent / "demo" / "vault" / "계획" / "위클리먼슬리계획"


def _osa(script: str) -> str:
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def _alert(msg: str):
    if osinfo.WINDOWS:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, msg, APP, 0x30)
        return
    _osa(f'display dialog "{msg}" with title "{APP}" buttons {{"확인"}} default button 1')


def _ask_fresh() -> bool:
    """새로 시작하면 True, 기존 폴더를 고르겠다면 False."""
    if osinfo.WINDOWS:
        import ctypes
        text = "문서 폴더에 커리어보드 폴더를 새로 만들까요?\n아니요를 누르면 기존 폴더를 고릅니다."
        return ctypes.windll.user32.MessageBoxW(None, text, APP, 0x24) == 6
    answer = _osa(f'button returned of (display dialog "새로 시작하면 문서 폴더에 커리어보드 폴더를 만들어요." with title "{APP}" buttons {{"기존 폴더 고르기", "새로 시작"}} default button "새로 시작")')
    return answer != "기존 폴더 고르기"


def _pick_root():
    if osinfo.WINDOWS:
        import tkinter
        from tkinter import filedialog
        win = tkinter.Tk()
        win.withdraw()
        out = filedialog.askdirectory(title="문서 폴더를 골라 주세요 (00_마스터_현황 폴더가 들어 있는 곳)")
        win.destroy()
        return Path(out) if out else None
    out = _osa('POSIX path of (choose folder with prompt "문서 폴더를 골라 주세요 (00_마스터_현황 폴더가 들어 있는 곳)")')
    return Path(out) if out else None


def _new_workspace() -> Path:
    """처음 쓰는 사람을 위한 빈 작업 폴더. 이미 있으면 그대로 쓴다."""
    root = WORKSPACE
    dash = root / DASH_REL
    if not dash.is_file():
        dash.parent.mkdir(parents=True, exist_ok=True)
        dash.write_text(STARTER, encoding="utf-8")
    return root


def _remember(root: Path):
    SUPPORT.mkdir(parents=True, exist_ok=True)
    CONFIG.write_text(json.dumps({"root": str(root)}, ensure_ascii=False), encoding="utf-8")


def _root() -> Path:
    if CONFIG.is_file():
        try:
            root = Path(json.loads(CONFIG.read_text(encoding="utf-8"))["root"])
            if (root / DASH_REL).is_file():
                return root
        except (KeyError, ValueError, OSError):
            pass
    if (DEMO_ROOT / DASH_REL).is_file():  # 저장소에서 바로 실행하면 가짜 데이터를 보여 준다
        _remember(DEMO_ROOT)
        return DEMO_ROOT
    if _ask_fresh():
        root = _new_workspace()
        _remember(root)
        return root
    while True:
        root = _pick_root()
        if root is None:
            sys.exit(0)
        if (root / DASH_REL).is_file():
            _remember(root)
            return root
        _alert("이 폴더에는 00_마스터_현황/대시보드.md 가 없어요. 다른 폴더를 골라 주세요.")


PORT = 47613  # 화면 설정은 주소(포트)별로 저장되므로 되도록 같은 포트를 쓴다


def _free_port() -> int:
    for port in (PORT, 0):
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
            except OSError:
                continue
            return s.getsockname()[1]
    raise OSError("빈 포트가 없어요")


WEBVIEW2 = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
WEBVIEW2_PAGE = "https://developer.microsoft.com/microsoft-edge/webview2/"


def _has_webview2() -> bool:
    """윈도우 11과 최근 윈도우 10에는 들어 있다. 없으면 옛 브라우저 엔진으로 열려 화면이 깨진다."""
    import winreg
    for hive, base in ((winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\"), (winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\"), (winreg.HKEY_CURRENT_USER, "Software\\")):
        try:
            with winreg.OpenKey(hive, base + WEBVIEW2) as key:
                if winreg.QueryValueEx(key, "pv")[0] not in ("", "0.0.0.0"):
                    return True
        except OSError:
            continue
    return False


def main():
    # 배포한 맥 앱의 파이썬은 빌드한 컴퓨터의 인증서 경로를 본다. 링크를 읽을 수 있게 macOS 기본 인증서를 쓴다
    if sys.platform == "darwin" and getattr(sys, "frozen", False):
        os.environ.setdefault("SSL_CERT_FILE", "/etc/ssl/cert.pem")
    # 창 없는 윈도우 앱은 출력 통로가 없어 print 가 멈춘다
    sys.stdout = sys.stdout or open(os.devnull, "w", encoding="utf-8")
    sys.stderr = sys.stderr or open(os.devnull, "w", encoding="utf-8")
    if "--mcp" in sys.argv:  # 설치한 앱을 Claude Code, Codex 의 MCP 서버로 실행한다
        sys.argv.remove("--mcp")
        import mcp_server
        # 창 없는 앱은 표준 입출력이 비어 있을 수 있어서 통로 번호로 직접 연다
        sys.stdin = open(0, encoding="utf-8", closefd=False)
        sys.stdout = open(1, "w", encoding="utf-8", newline="\n", closefd=False)
        mcp_server.main()
        return
    os.environ["PATH"] = os.pathsep.join([os.environ.get("PATH", ""), *osinfo.extra_paths()])
    if "--test-notification" in sys.argv:  # 묶은 앱에서 알림이 되는지 확인할 때 쓴다
        import notify_mac
        SUPPORT.mkdir(parents=True, exist_ok=True)
        import contextlib
        with open(SUPPORT / "notify-test.log", "w", encoding="utf-8") as log, contextlib.redirect_stdout(log):
            print("sent" if notify_mac.send("마감 알림 테스트", "이 알림이 보이면 설정이 끝난 거예요") else "failed")
        return
    if osinfo.WINDOWS and not _has_webview2():
        _alert("Microsoft Edge WebView2 런타임이 필요해요.\n확인을 누르면 설치 페이지를 열어요. 설치한 뒤 앱을 다시 켜 주세요.")
        import webbrowser
        webbrowser.open(WEBVIEW2_PAGE)
        return
    root = _root()
    data = SUPPORT / "data"
    data.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    import serve  # 앱으로 묶을 때 함께 들어가도록 여기서 가져온다
    argv = ["--port", str(port), "--md", str(root / DASH_REL), "--root", str(root), "--data-dir", str(data)]
    if root == DEMO_ROOT and DEMO_PLAN.is_dir():
        argv += ["--plan-dir", str(DEMO_PLAN)]
    serve.TOKEN = secrets.token_urlsafe(32)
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
    screen = webview.screens[0]  # 윈도우 배율 125~150% 노트북은 화면이 기본 창보다 작다
    w, h = min(1360, screen.width - 20), min(880, screen.height - 60)
    webview.create_window("커리어보드", f"{url}?t={serve.TOKEN}", width=w, height=h, min_size=(min(980, w), min(640, h)))
    webview.start(private_mode=False, storage_path=str(SUPPORT / "webview"))


if __name__ == "__main__":
    main()
