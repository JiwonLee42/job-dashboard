"""맥과 윈도우가 다른 부분을 한곳에 모은다."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

WINDOWS = sys.platform == "win32"
# 창 없는 앱에서 명령을 부를 때 검은 콘솔 창이 뜨지 않게 한다
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}


def support_dir(app: str) -> Path:
    """설정과 기록을 두는 폴더."""
    if WINDOWS:
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / app
    return Path.home() / "Library" / "Application Support" / app


def command(name: str) -> str:
    """윈도우는 claude.cmd 같은 파일을 이름만으로 실행하지 못해 전체 경로를 찾아 준다."""
    return shutil.which(name) or name


def extra_paths() -> list:
    home = Path.home()
    if WINDOWS:
        return [str(home / ".local" / "bin"), str(Path(os.environ.get("APPDATA", "")) / "npm")]
    # Finder에서 열면 셸 PATH가 없어 claude 명령을 못 찾는다
    return [str(home / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]
