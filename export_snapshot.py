#!/usr/bin/env python3
"""대시보드를 읽기 전용 정적 스냅샷으로 뽑는다(폰·Claude 아티팩트 게시용).

python3 04_tools/dashboard/export_snapshot.py [출력폴더]

static/ 을 그대로 복사하고, /api/* 응답을 data/*.json 으로 굳힌 뒤 경로를 상대경로로 바꾼다.
쓰기 API 는 막고 읽기 전용 안내를 띄운다. 네오둥근모 폰트는 캐시해서 함께 넣는다.
"""
import json
import re
import shutil
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import serve  # noqa: E402

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / ".data" / "snapshot"
FONT_URL = "https://cdn.jsdelivr.net/gh/neodgm/neodgm-webfont@latest/neodgm/neodgm.woff2"
KEYS = ["job", "study", "plan", "portfolio", "routine"]

if OUT.exists():
    shutil.rmtree(OUT)
shutil.copytree(HERE / "static", OUT)

(OUT / "data").mkdir()
for k in KEYS:
    data = serve.GET_API[f"/api/{k}"]()
    (OUT / "data" / f"{k}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

font_cache = HERE / ".data" / "neodgm.woff2"
if not font_cache.exists():
    font_cache.parent.mkdir(exist_ok=True)
    font_cache.write_bytes(urllib.request.urlopen(FONT_URL, timeout=30).read())
(OUT / "assets").mkdir(exist_ok=True)
shutil.copy(font_cache, OUT / "assets" / "neodgm.woff2")

# index.html: 절대경로 → 상대경로, 막히는 외부 스타일시트 제거
html = (OUT / "index.html").read_text(encoding="utf-8")
html = re.sub(r'\s*<link rel="preconnect"[^>]*>', "", html)
html = re.sub(r'\s*<link rel="stylesheet" href="https://cdn\.jsdelivr\.net[^>]*>', "", html)
html = html.replace('"/style.css"', '"style.css"').replace('"/js/', '"js/').replace('"/assets/', '"assets/')
html = html.replace("url(/assets/", "url(assets/")
(OUT / "index.html").write_text(html, encoding="utf-8")

# style.css: 폰트 선언 추가, 자산 경로 상대화
css = (OUT / "style.css").read_text(encoding="utf-8")
css = css.replace("url(/assets/", "url(../assets/").replace('url("/assets/', 'url("../assets/')
css = "@font-face{font-family:'NeoDunggeunmo';font-weight:normal;font-style:normal;font-display:swap;src:url('assets/neodgm.woff2') format('woff2');}\n" + css
css = css.replace("../assets/", "assets/")
(OUT / "style.css").write_text(css, encoding="utf-8")

# main.js: 엔드포인트를 굳은 JSON 으로, 자동 새로고침은 그대로 두어도 무해
main = (OUT / "js" / "main.js").read_text(encoding="utf-8")
main = re.sub(r'"/api/(\w+)"', r'"data/\1.json"', main)
(OUT / "js" / "main.js").write_text(main, encoding="utf-8")

# core.js: 쓰기 차단, 문서 링크는 열 수 없으므로 그대로 둔다
core = (OUT / "js" / "core.js").read_text(encoding="utf-8")
core = core.replace('const a = "/assets/";', 'const a = "assets/";')
core = core.replace(
    'async function api(path, body) {',
    'async function api(path, body) {\n  throw new Error("폰에서 보는 스냅샷은 읽기 전용입니다. 수정은 맥의 대시보드에서 하세요.");',
    1,
)
(OUT / "js" / "core.js").write_text(core, encoding="utf-8")

files = sorted(str(p.relative_to(OUT)) for p in OUT.rglob("*") if p.is_file())
print(f"{OUT} ({len(files)} files)")
