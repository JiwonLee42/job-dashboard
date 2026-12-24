"""서류 버전: 제출할 때 제출한 파일을 남기고(스냅샷), 어떤 버전을 어디에 냈는지 모아 보고, 두 md 를 비교한다.

- 스냅샷 규칙은 scripts/snapshot_submission.py 와 같다: 공고폴더/제출본/YYYY-MM-DD/ 에 복사 + 제출정보.md
- 버전 = 파일 내용의 sha256 앞 7자리. 제출·결과 기록 표의 이력서·포트폴리오 칸에 `파일명#해시` 로 남는다
"""
import base64
import difflib
import hashlib
import json
import os
import re
import shutil
import subprocess
import unicodedata
import zipfile
from datetime import date, datetime
from pathlib import Path

import edit
import osinfo
import parse

KINDS = {
    "resume": ("이력서", re.compile(r"이력서|resume|\bcv\b", re.I)),
    "portfolio": ("포트폴리오", re.compile(r"포트폴리오|portfolio", re.I)),
    "career": ("경력기술서", re.compile(r"경력기술서|career", re.I)),
    "essay": ("자소서", re.compile(r"자소서|자기소개서|최종제출본|문항", re.I)),
}
KIND_LABEL = {k: v[0] for k, v in KINDS.items()}
LABEL_KIND = {v[0]: k for k, v in KINDS.items()}
TAILOR = ("범용", "부분", "완전")
DOC_EXT = {".md", ".pdf", ".docx", ".hwp", ".hwpx", ".html", ".txt"}
TEXT_EXT = {".md", ".txt", ".html"}
ESSAY_SKIP = re.compile(r"샘플|가이드|개요|색인|분석|^자소서_?문항$", re.I)
SKIP_NAME = re.compile(r"분석|전략|방향|개요|구조|체크|면접|README|가이드|컨설팅|실험|작전|로드맵|재구성|측정|소재", re.I)
# 기본본: 공고마다 고쳐 쓰는 원본. 없으면 그냥 빠진다
BASES = ["01_portfolio/마스터_이력서.md", 
         "01_portfolio/마스터_포트폴리오.md", "01_portfolio/마스터_경력기술서.md", "02_applications/마스터_자소서/마스터_자소서.md"]


class VersionError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


def _root() -> Path:
    return parse.ROOT


def _apps() -> Path:
    return parse.ROOT / "02_applications" / "공고별_지원"


def _rel(p: Path) -> str:
    return p.resolve().relative_to(_root().resolve()).as_posix()


def _inside(rel: str) -> Path:
    p = (_root() / rel).resolve()
    if _root().resolve() not in p.parents or not p.is_file():
        raise VersionError(404, f"파일이 없습니다: {rel}")
    return p


def short_hash(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:7]


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)  # macOS 파일 이름은 한글이 풀어 쓴(NFD) 꼴일 수 있다


def kind_of(name: str):
    name = nfc(name)
    for k, (_, pat) in KINDS.items():
        if pat.search(name):
            return k
    return None


def _info(p: Path, kind=None) -> dict:
    st = p.stat()
    return {"path": _rel(p), "name": nfc(p.name), "kind": kind or kind_of(p.name), "ext": p.suffix.lower(),
            "modified": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"), "hash": short_hash(p),
            "text": p.suffix.lower() in TEXT_EXT}


def _posting_folder(doc_rel: str) -> Path:
    apps = _apps().resolve()
    path = (_root() / (doc_rel or "")).resolve()
    if apps not in path.parents or not path.exists():
        raise VersionError(404, "공고 전용 폴더가 없어 제출본을 남길 수 없습니다. 파일을 공고별_지원/<공고>/ 에 두면 쓸 수 있어요")
    folder = path if path.is_dir() else path.parent
    while folder.parent != apps and apps in folder.parents:
        folder = folder.parent
    return folder


def _tailored(folder: Path):
    """공고 폴더 안의 맞춤본(이력서·포트폴리오·자소서로 보이는 파일). 제출본 폴더와 분석 문서는 뺀다."""
    out = []
    for p in sorted(folder.rglob("*")):
        if not p.is_file() or p.suffix.lower() not in DOC_EXT or "제출본" in p.relative_to(folder).parts:
            continue
        k, stem = kind_of(p.name), nfc(p.stem)
        if k and not (SKIP_NAME.search(stem) if k != "essay" else ESSAY_SKIP.search(stem)):
            out.append(_info(p, k))
    return out


UPLOADABLE = ("resume", "portfolio", "career")
UPLOAD_EXT = (".pdf", ".docx", ".hwp", ".hwpx", ".md", ".txt")
UPLOAD_MAX = 20 * 1024 * 1024


def _picked_file() -> Path:
    return edit.DATA_DIR / "base-files.json"


def _picked() -> dict:
    """앱에서 마지막으로 올리거나 고친 기본본의 형식. {확장자 뺀 경로: 확장자}"""
    try:
        d = json.loads(_picked_file().read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _pick(p: Path) -> None:
    d = {**_picked(), nfc(_rel(p.with_suffix(""))): p.suffix}
    f = _picked_file()
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, f)


def _base_paths():
    """기본본 파일. 형식이 여럿이면 앱에서 마지막으로 고른 것을 쓰고, 기록이 없을 때만 최근에 바꾼 것을 쓴다.

    수정 시각만 보면 옛 파일을 복사하거나 동기화했을 때 그 파일로 되돌아간다.
    """
    picked = _picked()
    out = []
    for rel in BASES:
        p = _root() / rel
        found = [p.with_suffix(e) for e in UPLOAD_EXT] if kind_of(p.name) in UPLOADABLE else [p]
        found = [x for x in found if x.is_file()]
        if found:
            last = picked.get(nfc(Path(rel).with_suffix("").as_posix()))
            out.append(next((x for x in found if x.suffix == last), None) or max(found, key=lambda x: x.stat().st_mtime))
    return out


def _blank(p: Path) -> bool:
    """제목만 있는 빈 양식은 아직 서류가 없는 것으로 본다."""
    if p.suffix.lower() not in (".md", ".txt"):
        return False
    lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
    return all(not line.strip() or line.lstrip().startswith("#") for line in lines)


def _bases():
    return [_info(p) for p in _base_paths() if not _blank(p)]


def save_text(doc_rel: str, text: str) -> dict:
    """원본 md·txt 를 앱에서 고친다. 고치기 전 내용은 버전으로 남는다."""
    p = next((b for b in _base_paths() if nfc(_rel(b)) == nfc(doc_rel)), None)
    if p is None or p.suffix.lower() not in (".md", ".txt"):
        raise VersionError(400, "PDF나 워드는 여기서 고칠 수 없어요. 고친 파일을 다시 올려 주세요")
    if not text.strip():
        raise VersionError(400, "내용이 비어 있어요")
    before = _lines(p)
    today = date.today()
    day = f"{today.year}년 {today.month}월 {today.day}일"
    items = _hist_index(p)
    # 오늘 앱에서 자동으로 남긴 버전은 새로 만들지 않고 갈아 끼운다
    replace = bool(items and items[0].get("auto") and items[0].get("note", "").startswith(day) and items[0]["hash"] == short_hash(p))
    if not replace:
        save_version(_rel(p), "고치기 전")
    p.write_text(text, encoding="utf-8")
    _pick(p)
    changed = summarize(before, _lines(p))
    if replace:
        items = _hist_index(p)
        (_hist_dir(p) / items[0]["file"]).unlink(missing_ok=True)
        _hist_write(p, items[1:])
    taken = any(i.get("note") == f"{day} 버전" for i in _hist_index(p))
    if not save_version(_rel(p), f"{day} {'수정' if taken else '버전'}")["same"]:
        _mark_auto(p)
        _note_change(p, changed)
    return {"message": changed}


def _lines(p: Path):
    """바뀐 곳을 말해 주려고 글만 뽑는다. PDF·한글은 읽지 못하므로 None."""
    if p.suffix.lower() in (".md", ".txt"):
        return p.read_text(encoding="utf-8", errors="replace").splitlines()
    if p.suffix.lower() == ".docx":
        try:
            with zipfile.ZipFile(p) as z:
                xml = z.read("word/document.xml").decode("utf-8", "replace")
        except (zipfile.BadZipFile, KeyError):
            return None
        return ["".join(re.findall(r"<w:t(?: [^>]*)?>([^<]*)</w:t>", para)) for para in xml.split("</w:p>")]
    return None


def summarize(before, after) -> str:
    """'경력, 프로젝트 부분을 수정했어요' 처럼 바뀐 제목을 말한다."""
    if before is None or after is None:
        return "새 파일로 바꿨어요"
    head = re.compile(r"^#{1,6}\s+(.*)")
    names, count = [], 0
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        lines, at, end = (after, j1, j2) if j2 > j1 else (before, i1, i2)
        changed = [x for x in lines[at:end] if x.strip()]
        if not changed:
            continue
        count += len(changed)
        title = next((m.group(1).strip() for m in (head.match(x) for x in reversed(lines[:at + 1])) if m), "")
        if title and title not in names:
            names.append(title)
    if not count:
        return "내용은 그대로예요"
    if not names:
        return f"{count}줄을 수정했어요"
    more = f" 외 {len(names) - 2}곳" if len(names) > 2 else ""
    return f"{', '.join(names[:2])}{more} 부분을 수정했어요"


def _note_change(p: Path, text: str) -> None:
    items = _hist_index(p)
    if items:
        items[0]["changed"] = text
        _hist_write(p, items)


def _mark_auto(p: Path):
    items = _hist_index(p)
    items[0]["auto"] = True
    _hist_write(p, items)


def upload(kind: str, filename: str, data: str, label: str = "", auto: bool = False) -> dict:
    """처음 올리거나 새 파일로 바꾼다. 같은 형식이 이미 있으면 버전으로 남긴 뒤 덮는다."""
    base = next((b for b in BASES if kind in UPLOADABLE and kind_of(Path(b).name) == kind), None)
    ext = Path(filename).suffix.lower()
    if base is None or ext not in UPLOAD_EXT:
        raise VersionError(400, "이력서, 포트폴리오, 경력기술서를 PDF, 워드, 한글 파일로 올려 주세요")
    try:
        raw = base64.b64decode(data, validate=True)
    except ValueError:
        raise VersionError(400, "파일을 읽지 못했어요")
    if not raw or len(raw) > UPLOAD_MAX:
        raise VersionError(400, "20MB 이하의 파일을 올려 주세요")
    p = (_root() / base).with_suffix(ext)
    p.parent.mkdir(parents=True, exist_ok=True)
    had = next((x for x in _base_paths() if kind_of(x.name) == kind), None)
    before = _lines(had) if had else None
    if had:
        save_version(_rel(had), "새 파일 올리기 전")
    p.write_bytes(raw)
    _pick(p)
    today = date.today()
    name = label.strip()[:80]
    if not name:
        name = f"{today.year}년 {today.month}월 {today.day}일 버전"
        taken = {i.get("note") for i in _hist_index(p)}
        n, first = 2, name
        while name in taken:
            name, n = f"{first} {n}", n + 1
    if save_version(_rel(p), name)["same"] and label.strip():
        rename_version(_rel(p), _hist_index(p)[0]["file"], name)
    if auto and not had:
        _mark_auto(p)
    changed = summarize(before, _lines(p)) if had else ""
    _note_change(p, changed)
    return {"message": changed or f"{KIND_LABEL[kind]}를 올렸어요", "path": _rel(p), "file": _hist_index(p)[0]["file"], "name": _hist_index(p)[0]["note"]}


def rename_version(doc_rel: str, file: str, name: str) -> dict:
    p = _inside(doc_rel)
    name = name.strip()[:80]
    items = _hist_index(p)
    found = next((i for i in items if i["file"] == file), None)
    if not found or not name:
        raise VersionError(400, "버전 이름을 적어 주세요")
    found["note"] = name
    found.pop("auto", None)
    _hist_write(p, items)
    return {"message": "이름을 저장했어요"}


def candidates(doc_rel: str) -> dict:
    """제출 창에 보여 줄 후보: 이 공고 폴더의 맞춤본 + 기본본."""
    folder = _posting_folder(doc_rel) if doc_rel else None  # 폴더가 없는 공고는 기본본만 고른다
    return {"folder": _rel(folder) if folder else "", "tailored": _tailored(folder) if folder else [], "bases": _bases(), "today": date.today().isoformat()}


def viewables(doc_rel: str) -> dict:
    """공고 상세 옆에 띄울 이력서·포트폴리오. 이 공고 맞춤본이 먼저, 그다음 기본본."""
    try:
        tailored = _tailored(_posting_folder(doc_rel))
    except VersionError:
        tailored = []
    found = [dict(f, mine=True) for f in tailored] + [dict(f, mine=False) for f in _bases()]
    return {kind: [f for f in found if f["kind"] == kind] for kind in UPLOADABLE}


def viewable(rel: str) -> Path:
    """옆 미리보기가 열 수 있는 파일인지 확인한다: 기본본이거나 공고 폴더의 이력서·포트폴리오만."""
    p = _inside(rel)
    if nfc(rel) in [nfc(_rel(b)) for b in _base_paths()]:
        return p
    if _apps().resolve() in p.parents and p.suffix.lower() in DOC_EXT and kind_of(p.name) in UPLOADABLE:
        return p
    if p.parent.parent.name == "버전기록" and any(p.parent.parent.parent == b.parent.resolve() and p.parent.name == b.stem for b in _base_paths()):
        return p
    raise VersionError(404, "열 수 없는 파일입니다")


def open_file(rel: str) -> dict:
    """워드·한글 파일처럼 화면에 못 띄우는 것은 컴퓨터의 기본 프로그램으로 연다."""
    p = viewable(rel)
    if p.suffix.lower() not in DOC_EXT:
        raise VersionError(400, "열 수 없는 파일입니다")
    if osinfo.WINDOWS:
        os.startfile(p)
    else:
        subprocess.run(["open", str(p)], check=False)
    return {"message": "파일을 열었어요"}


def snapshot(doc_rel: str, files: dict, tailor: str, day: str = "", name: str = "") -> dict:
    """files = {"resume": [rel...], "portfolio": [...], "essay": [...]} 를 제출본/날짜/ 로 복사하고 제출정보.md 를 쓴다."""
    if tailor not in TAILOR:
        raise VersionError(400, "맞춤 정도는 범용·부분·완전 중 하나여야 합니다")
    day = day or date.today().isoformat()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        raise VersionError(400, "날짜 형식이 올바르지 않습니다")
    picked = {k: [_inside(r) for r in (files.get(k) or [])] for k in KINDS}
    if not any(picked.values()):
        raise VersionError(400, "제출한 파일을 하나 이상 골라 주세요")
    if doc_rel or not name:
        folder = _posting_folder(doc_rel)
    else:  # 폴더가 없는 공고는 회사와 직무 이름으로 만든다
        folder = _apps() / (" ".join(re.sub(r'[\\/:*?"<>|.\x00-\x1f]+', " ", name).split())[:60] or "공고")
    dest = folder / "제출본" / day
    dest.mkdir(parents=True, exist_ok=True)
    rows, cells = [], {}
    for k, paths in picked.items():
        parts = []
        for src in paths:
            h = short_hash(src)
            target, n = dest / src.name, 2
            while target.exists() and target.resolve() != src.resolve() and short_hash(target) != h:
                target, n = dest / f"{src.stem} ({n}){src.suffix}", n + 1  # 이름만 같은 다른 파일은 따로 남긴다
            if not target.exists():
                shutil.copy2(src, target)
            rows.append(f"| {KIND_LABEL[k]} | {target.name} | {_rel(src)} | "
                        f"{datetime.fromtimestamp(src.stat().st_mtime).strftime('%Y-%m-%d %H:%M')} | {h} |")
            parts.append(f"{target.name}#{h}")
        cells[k] = ", ".join(parts) or "-"
    info = dest / "제출정보.md"
    head = [f"# 제출 정보 ({day})", "", f"- 맞춤 정도: {tailor}", "", "| 종류 | 파일 | 원본 | 원본 수정일 | 해시 |", "|---|---|---|---|---|"]
    if info.exists():  # 같은 날 두 번 내면 표에 줄을 더하고 맞춤 정도는 마지막 것으로 바꾼다
        text = re.sub(r"(?m)^- 맞춤 정도:.*$", f"- 맞춤 정도: {tailor}", info.read_text(encoding="utf-8"), count=1)
        old = text.rstrip("\n").splitlines()
        info.write_text("\n".join(old + [r for r in rows if r not in old]) + "\n", encoding="utf-8")
    else:
        info.write_text("\n".join(head + rows) + "\n", encoding="utf-8")
    return {"dir": _rel(dest), "resume": cells["resume"], "portfolio": cells["portfolio"], "essay": cells["essay"], "tailor": tailor}


def _snapshots():
    out = []
    if not _apps().is_dir():
        return out
    for info in sorted(_apps().glob("*/제출본/*/제출정보.md")):
        folder, day = info.parent.parent.parent, info.parent.name
        text = info.read_text(encoding="utf-8")
        tailor = re.search(r"맞춤 정도:\s*(\S+)", text)
        for r in parse.table(text):
            if len(r) >= 5 and parse.clean(r[0]) in LABEL_KIND:
                out.append({"folder": folder.name, "date": day, "kind": LABEL_KIND[parse.clean(r[0])], "name": parse.clean(r[1]),
                            "source": parse.clean(r[2]), "hash": parse.clean(r[4]), "tailor": tailor.group(1) if tailor else None,
                            "copy": _rel(info.parent / parse.clean(r[1])) if (info.parent / parse.clean(r[1])).is_file() else None})
    return out


CELL_RE = re.compile(r"([^,#]+?)#([0-9a-f]{7})")


def overview(posts) -> dict:
    """버전 탭: 기본본, 공고별 맞춤본, 그리고 버전(해시)별로 어느 공고에 냈고 결과가 어땠는지."""
    posts = [{**p, "_log": p.get("log", [])} for p in posts]  # parse.outcome 은 _log 를 본다
    by_folder = {}
    for p in posts:
        m = re.search(r"공고별_지원/([^/]+)/", p.get("doc") or "")
        if m:
            by_folder[m.group(1)] = p
    used = {}  # (kind, hash) -> {name, posts: [...]}

    def add(kind, name, h, p, day, tailor, source=None):
        key = (kind, h)
        v = used.setdefault(key, {"kind": kind, "hash": h, "name": name, "source": source, "uses": []})
        v["source"] = v["source"] or source
        if p and any(u["id"] == p["id"] for u in v["uses"]):
            return
        o = parse.outcome(p) if p else {"doc": "waiting"}
        v["uses"].append({"id": p["id"] if p else None, "company": p["company"] if p else "?", "role": p.get("role") if p else "",
                          "date": day, "tailor": tailor, "result": o["doc"]})

    for s in _snapshots():
        add(s["kind"], s["name"], s["hash"], by_folder.get(s["folder"]), s["date"], s["tailor"], s["source"])
    for p in posts:
        for e in p.get("_log", []):
            for kind in ("resume", "portfolio"):
                for name, h in CELL_RE.findall(e.get(kind) or ""):
                    add(kind, name.strip(), h, p, e.get("date"), e.get("tailor"))

    versions = []
    for v in used.values():
        n = len(v["uses"])
        passed = sum(u["result"] == "passed" for u in v["uses"])
        decided = sum(u["result"] in ("passed", "rejected") for u in v["uses"])
        v.update(count=n, passed=passed, decided=decided, rate=round(passed / decided * 100) if decided else None)
        v["uses"].sort(key=lambda u: u["date"] or "", reverse=True)
        versions.append(v)
    versions.sort(key=lambda v: max((u["date"] or "" for u in v["uses"]), default=""), reverse=True)

    tailored = []
    if _apps().is_dir():
        for folder in sorted(p for p in _apps().iterdir() if p.is_dir()):
            files = [f for f in _tailored(folder) if f["kind"] in UPLOADABLE]  # 자소서는 자소서 화면에서 본다
            if files:
                p = by_folder.get(folder.name)
                tailored.append({"folder": folder.name, "company": p["company"] if p else folder.name, "role": p.get("role", "") if p else "",
                                 "id": p["id"] if p else None, "files": files})
    applied = [p for p in posts if parse.outcome(p)["applied"]]
    recorded = {u["id"] for v in versions for u in v["uses"] if u["id"]}
    return {"bases": _bases(), "versions": versions, "tailored": tailored,
            "missing": [{"id": p["id"], "company": p["company"], "role": p.get("role", "")} for p in applied if p["id"] not in recorded]}


def diff(a_rel: str, b_rel: str) -> dict:
    """두 텍스트 문서의 줄 단위 차이. PDF·docx 는 비교하지 않는다."""
    a, b = _inside(a_rel), _inside(b_rel)
    if a.suffix.lower() not in TEXT_EXT or b.suffix.lower() not in TEXT_EXT:
        raise VersionError(400, "md·txt 문서끼리만 비교할 수 있어요. PDF·docx 는 파일 정보만 보여 줍니다")
    al = a.read_text(encoding="utf-8", errors="replace").splitlines()
    bl = b.read_text(encoding="utf-8", errors="replace").splitlines()
    rows, add, rem = [], 0, 0
    for line in difflib.unified_diff(al, bl, lineterm="", n=2):
        if line.startswith(("---", "+++")):
            continue
        if line.startswith("@@"):
            rows.append({"t": "hunk", "s": line})
        elif line.startswith("+"):
            add += 1
            rows.append({"t": "add", "s": line[1:]})
        elif line.startswith("-"):
            rem += 1
            rows.append({"t": "del", "s": line[1:]})
        else:
            rows.append({"t": "ctx", "s": line[1:]})
    ratio = difflib.SequenceMatcher(None, "\n".join(al), "\n".join(bl), autojunk=False).quick_ratio()
    return {"a": _info(a), "b": _info(b), "added": add, "removed": rem, "same": round(ratio * 100),
            "rows": rows[:1500], "truncated": len(rows) > 1500}


# ---------- 버전 기록: 언제든 저장, 이전과 비교, 되돌리기 ----------
# 파일 옆 `버전기록/<파일이름>/` 폴더에 사본과 기록.json 을 둔다. 옵시디언에서도 그대로 보인다.
import json as _json


def _hist_dir(p: Path) -> Path:
    return p.parent / "버전기록" / p.stem


def _hist_index(p: Path) -> list:
    f = _hist_dir(p) / "기록.json"
    try:
        return _json.loads(f.read_text(encoding="utf-8")) if f.is_file() else []
    except ValueError:
        return []


def _hist_write(p: Path, items: list) -> None:
    d = _hist_dir(p)
    d.mkdir(parents=True, exist_ok=True)
    (d / "기록.json").write_text(_json.dumps(items, ensure_ascii=False, indent=1), encoding="utf-8")


def _line_delta(a: Path, b: Path):
    if a.suffix.lower() not in TEXT_EXT:
        return None
    al = a.read_text(encoding="utf-8", errors="replace").splitlines()
    bl = b.read_text(encoding="utf-8", errors="replace").splitlines()
    add = rem = 0
    for l in difflib.unified_diff(al, bl, lineterm="", n=0):
        if l.startswith(("---", "+++", "@@")):
            continue
        add += l.startswith("+")
        rem += l.startswith("-")
    return {"add": add, "rem": rem}


def save_version(doc_rel: str, note: str = "") -> dict:
    p = _inside(doc_rel)
    items = _hist_index(p)
    h = short_hash(p)
    if items and items[0]["hash"] == h:
        return {"same": True, "message": "저장된 마지막 버전과 같아서 새로 만들지 않았어요"}
    now = datetime.now()
    name = f"{now:%Y%m%d-%H%M%S}_{h}{p.suffix}"
    d = _hist_dir(p)
    d.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, d / name)
    items.insert(0, {"file": name, "hash": h, "note": note.strip()[:80], "at": now.strftime("%Y-%m-%d %H:%M")})
    _hist_write(p, items)
    return {"same": False, "message": "버전을 저장했어요", "hash": h}


def history(doc_rel: str) -> dict:
    p = _inside(doc_rel)
    items = _hist_index(p)
    cur = short_hash(p)
    d = _hist_dir(p)
    out = []
    for i, it in enumerate(items):
        f = d / it["file"]
        if not f.is_file():
            continue
        prev = d / items[i + 1]["file"] if i + 1 < len(items) else None
        out.append({**it, "path": _rel(f), "current": it["hash"] == cur,
                    "delta": _line_delta(prev, f) if prev and prev.is_file() else None})
    latest = out[0]["hash"] if out else None
    return {"doc": _info(p), "dirty": latest != cur, "items": out, "text": p.suffix.lower() in TEXT_EXT}


def restore(doc_rel: str, file: str) -> dict:
    p = _inside(doc_rel)
    src = (_hist_dir(p) / Path(file).name)
    if not src.is_file():
        raise VersionError(404, "그 버전을 찾을 수 없어요")
    items = _hist_index(p)
    if not items or items[0]["hash"] != short_hash(p):
        save_version(doc_rel, "되돌리기 전 자동 저장")
    p = p.with_suffix(src.suffix)  # 형식이 다른 옛 버전은 그 형식의 파일로 살린다
    p.write_bytes(src.read_bytes())
    _pick(p)  # 되돌린 파일이 지금 쓰는 파일이 된다
    return {"message": "되돌렸어요. 직전 상태는 기록에 남겨 두었어요"}
