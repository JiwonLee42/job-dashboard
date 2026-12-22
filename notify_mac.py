"""알림 보내기. 윈도우는 PowerShell 로, 맥은 알림 센터로 보낸다.

맥: pywebview 가 이미 쓰는 pyobjc 로 UserNotifications 를 불러온다.

앱 이름으로 뜨려면 .app 이 Apple 개발자 인증서로 서명돼 있어야 한다. 서명이 없는 빌드는 macOS 가 거절해서,
그때는 osascript 로 보낸다(알림이 '스크립트 편집기' 이름으로 뜬다).
"""
import os
import subprocess
import threading
import uuid

import osinfo

if not osinfo.WINDOWS:
    import objc
    from Foundation import NSBundle, NSObject

_BLOCK_BOOL_ERR = {"retval": {"type": b"v"}, "arguments": {0: {"type": b"^v"}, 1: {"type": b"Z"}, 2: {"type": b"@"}}}
_BLOCK_ERR = {"retval": {"type": b"v"}, "arguments": {0: {"type": b"^v"}, 1: {"type": b"@"}}}
_BLOCK_OPTS = {"retval": {"type": b"v"}, "arguments": {0: {"type": b"^v"}, 1: {"type": b"Q"}}}
SHOW = (1 << 4) | (1 << 3) | (1 << 1)  # 배너, 알림 목록, 소리

_center = None
_delegate = None


def _load():
    global _center, _delegate
    if _center is not None:
        return _center
    if NSBundle.mainBundle().bundleIdentifier() is None:
        return None
    objc.loadBundle("UserNotifications", globals(), bundle_path="/System/Library/Frameworks/UserNotifications.framework")
    objc.registerMetaDataForSelector(b"UNUserNotificationCenter", b"requestAuthorizationWithOptions:completionHandler:",
                                     {"arguments": {3: {"callable": _BLOCK_BOOL_ERR}}})
    objc.registerMetaDataForSelector(b"UNUserNotificationCenter", b"addNotificationRequest:withCompletionHandler:",
                                     {"arguments": {3: {"callable": _BLOCK_ERR}}})
    objc.registerMetaDataForSelector(b"NSObject", b"userNotificationCenter:willPresentNotification:withCompletionHandler:",
                                     {"arguments": {4: {"type": b"@?", "callable": _BLOCK_OPTS}}})

    class AlertDelegate(NSObject):
        # 앱을 보고 있을 때도 배너가 뜨게 한다
        def userNotificationCenter_willPresentNotification_withCompletionHandler_(self, center, notification, handler):
            handler(SHOW)

    _center = objc.lookUpClass("UNUserNotificationCenter").currentNotificationCenter()
    _delegate = AlertDelegate.alloc().init()
    _center.setDelegate_(_delegate)
    return _center


def send(title: str, body: str, wait: float = 60) -> bool:
    if osinfo.WINDOWS:
        return _send_windows(title, body)
    return _send_native(title, body, wait) or _send_script(title, body)


def _send_windows(title: str, body: str) -> bool:
    # 글은 환경 변수로 넘겨서, 공고의 따옴표가 스크립트로 읽히지 않게 한다
    script = ("Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
              "$n = New-Object System.Windows.Forms.NotifyIcon;"
              "$n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true;"
              "$n.ShowBalloonTip(10000, $env:NOTE_TITLE, $env:NOTE_BODY, 'Info');"
              "Start-Sleep -Seconds 6; $n.Dispose()")
    try:
        return subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, timeout=30,
                              env={**os.environ, "NOTE_TITLE": title, "NOTE_BODY": body}, **osinfo.QUIET).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def _send_script(title: str, body: str) -> bool:
    # 글은 인자로 넘겨서, 공고의 따옴표가 스크립트로 읽히지 않게 한다
    script = ["-e", "on run argv", "-e", 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', "-e", "end run"]
    try:
        ok = subprocess.run(["osascript", *script, title, body], capture_output=True, timeout=20).returncode == 0
        print("osascript 로 보냈어요" if ok else "osascript 전송 실패")
        return ok
    except (OSError, subprocess.TimeoutExpired):
        return False


def _send_native(title: str, body: str, wait: float) -> bool:
    """보냈으면 True. 처음에는 macOS 가 허용할지 물어보고, 그 답을 기다린다."""
    try:
        center = _load()
        if center is None:
            return False
        done, result = threading.Event(), {"ok": False}

        def added(error):
            result["ok"] = error is None
            if error is not None:
                print(f"알림 전송 실패: {error.localizedDescription()}")
            done.set()

        def allowed(granted, error):
            if not granted:
                print(f"알림이 허용되지 않았어요: {error.localizedDescription() if error is not None else '거부됨'}")
                done.set()
                return
            content = objc.lookUpClass("UNMutableNotificationContent").alloc().init()
            content.setTitle_(title)
            content.setBody_(body)
            content.setSound_(objc.lookUpClass("UNNotificationSound").defaultSound())
            request = objc.lookUpClass("UNNotificationRequest").requestWithIdentifier_content_trigger_(str(uuid.uuid4()), content, None)
            center.addNotificationRequest_withCompletionHandler_(request, added)

        center.requestAuthorizationWithOptions_completionHandler_(1 << 2 | 1 << 1, allowed)  # 알림, 소리
        done.wait(wait)
        return result["ok"]
    except Exception as exc:
        print(f"알림 전송 실패: {exc}")
        return False
