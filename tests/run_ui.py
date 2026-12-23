#!/usr/bin/env python3
"""화면 테스트 실행: 데모 서버를 띄우고 ui.mjs 를 돌린다. Node 20 이상과 Chrome 이 필요하다."""
import os
import subprocess
import sys
from pathlib import Path

from harness import demo_server

with demo_server() as (url, _, data):
    sys.exit(subprocess.run(["node", "--experimental-websocket", str(Path(__file__).with_name("ui.mjs"))],
                            env={**os.environ, "APP_URL": url, "DATA_DIR": str(data), "RELEASE_FILE": str(data.parent / "release.json")}).returncode)
