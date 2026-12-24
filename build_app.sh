#!/bin/sh
# macOS 앱(.app) 만들기. 결과: dist/job-dashboard.app
# 처음 한 번: python3 -m venv .venv && .venv/bin/pip install pywebview pyinstaller
set -e
cd "$(dirname "$0")"
.venv/bin/pyinstaller --noconfirm --windowed --name job-dashboard \
  --icon assets/icon.icns \
  --osx-bundle-identifier io.github.job-dashboard \
  --add-data "static:static" \
  --add-data "skills:skills" \
  app.py
echo "완료: dist/job-dashboard.app"
