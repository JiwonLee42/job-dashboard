"""테스트용 서버: 데모 자료를 임시 폴더에 복사해 띄운다. 실제 자료와 저장소의 demo/ 는 건드리지 않는다."""
import contextlib
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@contextlib.contextmanager
def demo_server():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        shutil.copytree(ROOT / "demo" / "vault", tmp / "vault")
        ws = tmp / "vault" / "취준"
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        proc = subprocess.Popen(
            [sys.executable, str(ROOT / "serve.py"), "--port", str(port), "--md", str(ws / "00_마스터_현황" / "대시보드.md"),
             "--root", str(ws), "--plan-dir", str(tmp / "vault" / "계획" / "위클리먼슬리계획"), "--data-dir", str(tmp / "data")],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            # 새 버전 확인은 인터넷에 나가지 않는다. 파일이 있으면 그걸 읽는다
            # 무료 분석 서버도 부르지 않는다(빈 값이면 꺼진다)
            env={**os.environ, "JOB_DASHBOARD_RELEASES": (tmp / "release.json").as_uri(), "CAREERBOARD_RELAY": ""})
        url = f"http://127.0.0.1:{port}"
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen(url, timeout=1).read(1)
                    break
                except OSError:
                    time.sleep(0.1)
            yield url, ws, tmp / "data"
        finally:
            proc.terminate()
            proc.wait(timeout=10)
