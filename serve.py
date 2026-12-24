#!/usr/bin/env python3
"""취준기록 대시보드 로컬 서버.

    python3 04_tools/dashboard/serve.py [--port 4174]   (기본 포트는 PORT 환경변수, 없으면 4174)

화면(홈·취준·공부·캘린더·계획)이 읽는 원본은 모두 옵시디언 볼트 안의 마크다운이다.
  취준  00_마스터_현황/대시보드.md          (parse.py · edit.py — 제출 완료/안 함/안 할 거임 처리)
  공부  공부/study-archive                  (study.py — 읽기 위주. 오늘 일지 만들기와 ‘공부한 것’ 항목 추가·삭제만 쓴다)
  계획  계획/위클리먼슬리계획               (plan.py — 할 일 추가·삭제·체크, 새 주간/월간 계획 만들기)
  루틴  루틴                              (routine.py — 매일 반복 습관 체크·추가·삭제)
127.0.0.1 에만 바인딩하므로 같은 네트워크의 다른 기기에서는 접근할 수 없다.
쓰기 요청은 이 서버가 띄운 화면(같은 출처)에서 보낸 것만 받는다.

    --md PATH          다른 대시보드 md로 실행. 기본은 00_마스터_현황/대시보드.md
    --root PATH        문서 링크의 기준 폴더(작업공간 루트). 기본은 이 도구의 두 단계 위, --md 만 주면 md의 상위 폴더
    --study-dir PATH   공부 아카이브 폴더. 기본은 볼트의 공부/study-archive
    --plan-dir PATH    위클리·먼슬리 계획 폴더. 기본은 볼트의 계획/위클리먼슬리계획
    --data-dir PATH    백업·처리 기록 폴더. 기본은 04_tools/dashboard/.data
    --vault-name NAME  옵시디언 볼트 이름(기본: 볼트 폴더 이름)
    --static PATH      화면 파일 폴더. 기본은 04_tools/dashboard/static
"""
import argparse
import json
import mimetypes
import secrets
import os
import sys
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import edit
import essay
import intake
import plain
import relay
import llm
import settings
import store
import update
import intern
import parse
import portfolio
import posting
import routine
import plan
import study
import bank
import alerts
import blockify
import blocks
import vault
import versions

# 영어 윈도우 콘솔은 한글을 못 찍어 멈추므로, 못 찍는 글자는 바꿔서 내보낸다
if sys.stdout:
    sys.stdout.reconfigure(errors="replace")

STATIC = (Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)) / "static").resolve()  # 앱으로 묶으면 _MEIPASS 안에 있다
DOC_ROOTS = [parse.ROOT / "00_마스터_현황", parse.ROOT / "01_portfolio", parse.ROOT / "02_applications"]
MAX_BODY = 1_048_576  # 긴 공고 본문과 문단을 많이 고친 자소서도 한 번에 받는다
TOKEN = ""  # app.py 가 실행할 때마다 새로 만든다
COOKIE = "cb_token"


def _job():
    data = parse.build()
    data["undoable"] = edit.undoable_ids()
    return data


def _add_posting(b: dict) -> dict:
    """공고를 등록한다. 공고에 적힌 자소서 문항은 자소서 화면에도 넣는다."""
    fields = {k: b.get(k) for k in ("company", "role", "deadline_date", "deadline_time", "rolling", "employment", "location", "stack", "summary", "next", "url") if k in b}
    for k in ("duties", "qualifications", "preferred", "expected_questions"):
        if isinstance(b.get(k), list) and b[k]:
            fields[k] = [str(x).strip()[:300] for x in b[k][:6] if str(x).strip()]
    p = store.add(fields)
    qs = b.get("questions")
    if isinstance(qs, list) and qs:
        essay.save({"key": f"q:{p['id']}", "questions": [str(q)[:essay.MAX_QUESTION] for q in qs[:essay.MAX_QUESTIONS]]})
    return p


def _reanalyze(b: dict) -> str:
    """링크로 공고를 다시 읽어 업무·자격·문항을 채운다. 직접 고친 회사·직무·마감일은 건드리지 않는다."""
    pid = str(b.get("id"))
    p = next((x for x in store.load() if x["id"] == pid), None)
    if p is None or not p.get("url"):
        raise store.StoreError(400, "공고 링크가 없어서 다시 분석할 수 없어요")
    out = relay.parse(p["url"])
    fields = {k: out[k] for k in ("duties", "qualifications", "preferred", "expected_questions") if out.get(k)}
    if not fields and not out.get("questions"):
        raise store.StoreError(502, out.get("notice") or "링크에서 공고 내용을 읽지 못했어요")
    fields.update({k: out[k] for k in ("summary", "stack", "location", "employment") if out.get(k) and not p.get(k)})
    if fields:
        store.update(pid, fields)
    key = f"q:{pid}"
    if out.get("questions") and not essay.get({"key": key}).get("questions"):  # 직접 넣은 문항은 덮어쓰지 않는다
        essay.save({"key": key, "questions": [str(q)[:essay.MAX_QUESTION] for q in out["questions"][:essay.MAX_QUESTIONS]]})
    return "분석 내용을 저장했어요"


GET_API = {"/api/update": lambda: update.check(), "/api/settings": settings.public, "/api/alerts": alerts.options, "/api/free": lambda: {"left": relay.state().get("left")}, "/api/intake": lambda: {**intake.state(), **relay.state()}, "/api/data": _job, "/api/job": _job, "/api/study": lambda: study.scan(), "/api/plan": lambda: plan.scan(), "/api/portfolio": lambda: portfolio.scan(), "/api/routine": lambda: routine.scan(), "/api/intern": lambda: intern.scan()}


# 쿼리를 받는 읽기 전용 API: 서류 버전 · 경험/문항 은행 · 누적 리포트
QUERY_API = {
    "/api/versions": lambda q: versions.overview(parse.build()["postings"]),
    "/api/versions/candidates": lambda q: versions.candidates(q.get("doc", "")),
    "/api/versions/history": lambda q: versions.history(q.get("doc", "")),
    "/api/posting/page": lambda q: plain.page(q.get("url", "")),
    "/api/docs/list": lambda q: versions.viewables(q.get("doc", "")),
    "/api/blocks": lambda q: blocks.scan(q.get("question", "")),
    "/api/versions/diff": lambda q: versions.diff(q.get("a", ""), q.get("b", "")),
    "/api/bank": lambda q: bank.build(parse.build()["postings"]),
}


def _status(b):
    if str(b["id"]).startswith("db:"):
        return {"message": store.set_state(str(b["id"]), str(b["action"]))}
    expect = b.get("expect")
    if str(b["action"]) == "undo":
        return {"message": edit.undo(str(b["id"]))}
    return {"message": edit.set_status(str(b["id"]), str(b["action"]), "" if expect is None else str(expect))}


def _plan_toggle(b):
    return {"message": plan.toggle_item(str(b["path"]), str(b.get("day", "")), str(b.get("cat", "")), str(b["task"]), bool(b["done"]))}


def _plan_add(b):
    tasks = [str(t) for t in b["tasks"]] if isinstance(b.get("tasks"), list) else [str(b["task"])]
    return plan.add_items(b.get("date") or None, str(b.get("cat", "")), tasks, bool(b.get("done", False)), str(b.get("note", "")))


def _plan_remove(b):
    return {"message": plan.remove_item(str(b["path"]), str(b.get("day", "")), str(b.get("cat", "")), str(b["task"]), bool(b["done"]))}


def _submit(b):
    """제출 완료 + 제출본 스냅샷. 파일을 하나도 고르지 않으면 기록만 남긴다."""
    files = b.get("files") or {}
    cells = None
    if any(files.get(k) for k in ("resume", "portfolio", "career", "essay")):
        snap = versions.snapshot(str(b.get("doc") or ""), files, str(b.get("tailor", "")), name=str(b.get("name") or ""))
        cells = [snap["resume"], snap["portfolio"], snap["tailor"]]
    elif b.get("tailor") in versions.TAILOR:
        cells = ["-", "-", str(b["tailor"])]
    if str(b["id"]).startswith("db:"):
        msg = store.set_state(str(b["id"]), "submitted", cells)
    else:
        msg = edit.set_status(str(b["id"]), "submitted", str(b.get("expect") or ""), cells)
    return {"message": msg + (" · 제출본을 남겼습니다" if cells and cells[0:2] != ["-", "-"] else "")}


def _plan_status(b):
    if str(b.get("id", "")).startswith("auto:"):
        return {"message": plan.set_auto_status(str(b["id"]), str(b["to"]))}
    return {"message": plan.set_status(str(b["path"]), str(b.get("day", "")), str(b.get("cat", "")), str(b["task"]), str(b["expect"]), str(b["to"]))}


def _plan_auto(b):
    return {"message": plan.set_auto_done(str(b["id"]), bool(b["done"]))}


def _plan_auto_hide(b):
    return {"message": plan.set_auto_hidden(str(b["id"]), bool(b["hidden"]))}


def _goal_add(b):
    return plan.add_goal(str(b["kind"]), str(b["key"]), str(b["text"]), bool(b.get("done", False)))


def _goal_toggle(b):
    return {"message": plan.toggle_goal(str(b["path"]), str(b["text"]), bool(b["done"]))}


def _goal_remove(b):
    return {"message": plan.remove_goal(str(b["path"]), str(b["text"]), bool(b["done"]))}


def _week_goal(b):
    return {"message": plan.set_week_goal(str(b["path"]), str(b["week"]), str(b.get("text", "")), str(b.get("expect", "")))}


def _week_done(b):
    return {"message": plan.toggle_week_done(str(b["path"]), str(b["week"]), bool(b["done"]))}


def _event_add(b):
    return plan.add_event(str(b["key"]), str(b["date"]), str(b["title"]), str(b.get("cat", "")))


def _event_remove(b):
    return {"message": plan.remove_event(str(b["path"]), str(b.get("raw", "")), str(b["title"]), str(b.get("cat", "")))}


def _plan_new(b):
    return plan.create_note(str(b["kind"]), str(b["key"]))


def _sync_work_log(date):
    """같은 날짜의 업무 일지(업무/일지)도 함께 만든다. 업무 폴더가 없으면 건너뛴다."""
    try:
        return intern.create_log(date)
    except ValueError:
        return None


def _study_today(b):
    try:
        r = study.create_daily(str(b["date"]))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))
    work = _sync_work_log(str(b["date"]))
    return {**r, "workCreated": bool(work and work["created"])}


def _study_topic(b):
    try:
        return study.create_topic(str(b["category"]), str(b["title"]))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))


def _study_log(b):
    try:
        return study.add_log(str(b["date"]), [str(t) for t in b["items"]], str(b.get("section", "공부")))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))


def _project_note(b):
    try:
        return study.create_project_note(str(b["project"]), [str(t) for t in b["items"]], str(b["date"]))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))


def _research_new(b):
    try:
        return portfolio.create_research_note(str(b["project"]), str(b["title"]), str(b["date"]))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))


def _study_log_remove(b):
    try:
        return {"message": study.remove_log(str(b["date"]), [str(t) for t in b["items"]], str(b.get("section", "공부")))}
    except ValueError as exc:
        raise plan.PlanError(409, str(exc))


def _intern_log(b):
    try:
        r = intern.create_log(str(b["date"]))
    except ValueError as exc:
        raise plan.PlanError(400, str(exc))
    try:  # 같은 날짜의 공부 데일리도 함께 만든다
        d = study.create_daily(str(b["date"]))
    except ValueError:
        d = None
    return {**r, "studyCreated": bool(d and d["created"])}


def _routine_add(b):
    return routine.add_routine(str(b["name"]))


def _routine_remove(b):
    return {"message": routine.remove_routine(str(b["name"]))}


def _routine_toggle(b):
    return {"message": routine.toggle(str(b["name"]), str(b["date"]), bool(b["done"]))}


POST_API = {
    "/api/docs/open": lambda b: versions.open_file(str(b.get("path", ""))),
    "/api/docs/save": lambda b: versions.save_text(str(b.get("path", "")), str(b.get("text", ""))),
    "/api/docs/upload": lambda b: versions.upload(str(b.get("kind", "")), str(b.get("name", "")), str(b.get("data", "")), str(b.get("label", "")), bool(b.get("auto"))),
    "/api/versions/rename": lambda b: versions.rename_version(str(b.get("doc", "")), str(b.get("file", "")), str(b.get("name", ""))),
    "/api/llm/models": lambda b: {"models": llm.models(str(b.get("preset", "")))},
    "/api/posting/parse": lambda b: relay.parse(intake.fits(str(b.get("text", "")))),
    "/api/posting/update": lambda b: {"message": store.update(str(b["id"]), {k: b.get(k) for k in ("company", "role", "deadline_date", "deadline_time", "rolling", "url") if k in b})},
    "/api/posting/add": lambda b: {"posting": _add_posting(b)},
    "/api/posting/reanalyze": lambda b: {"message": _reanalyze(b)},
    "/api/settings/save": settings.save,
    "/api/update/check": lambda b: update.check_now(),
    "/api/alerts/save": alerts.save, "/api/alerts/test": alerts.test,
    "/api/process/add": lambda b: {"message": edit.add_process(str(b["id"]), str(b.get("label", "")), str(b.get("kind", "")), str(b.get("date", "")), str(b.get("time", "")), str(b.get("note", "")))},
    "/api/posting/remove": lambda b: {"message": store.remove(str(b["id"]))},
    "/api/versions/save": lambda b: versions.save_version(str(b.get("doc", "")), str(b.get("note", ""))),
    "/api/versions/restore": lambda b: versions.restore(str(b.get("doc", "")), str(b.get("file", ""))),
    "/api/status": _status, "/api/submit": _submit,
    "/api/blockify/start": blockify.start, "/api/blockify/get": blockify.get,
    "/api/essay/get": essay.get, "/api/essay/save": essay.save, "/api/essay/start": essay.start,
    "/api/intake/start": intake.start,
    "/api/intake/answers": intake.answers,
    "/api/intake/status": lambda b: intake.status(str(b["id"])),
    "/api/plan/toggle": _plan_toggle, "/api/plan/add": _plan_add, "/api/plan/remove": _plan_remove,
    "/api/plan/auto": _plan_auto, "/api/plan/status": _plan_status, "/api/plan/auto/hide": _plan_auto_hide, "/api/plan/new": _plan_new, "/api/study/today": _study_today, "/api/study/topic": _study_topic,
    "/api/study/log": _study_log, "/api/study/project-note": _project_note, "/api/study/log/remove": _study_log_remove,
    "/api/plan/goal/add": _goal_add, "/api/plan/goal/toggle": _goal_toggle, "/api/plan/goal/remove": _goal_remove,
    "/api/plan/month/goal": _week_goal, "/api/plan/month/done": _week_done,
    "/api/plan/month/event/add": _event_add, "/api/plan/month/event/remove": _event_remove,
    "/api/portfolio/research": _research_new,
    "/api/intern/log": _intern_log,
    "/api/routine/add": _routine_add, "/api/routine/remove": _routine_remove, "/api/routine/toggle": _routine_toggle,
}


def _hide(exc: Exception) -> str:
    """원인은 로그에 남기고, 화면에는 경로 없는 안내만 보낸다."""
    print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
    return "처리하지 못했어요. 앱을 껐다가 다시 켜 주세요"


class Handler(BaseHTTPRequestHandler):
    def _token_ok(self) -> bool:
        """앱이 띄운 화면만 데이터를 읽고 쓴다. 토큰 없이 켠 서버(개발, 테스트)는 검사하지 않는다."""
        if not TOKEN:
            return True
        got = SimpleCookie(self.headers.get("Cookie", "")).get(COOKIE)
        return bool(got) and secrets.compare_digest(got.value.encode(), TOKEN.encode())

    def _send(self, status: int, body: bytes, ctype: str, cache: str = "no-store"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, payload: dict):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _hosts(self):
        port = self.server.server_address[1]
        return {f"127.0.0.1:{port}", f"localhost:{port}"}

    def _host_ok(self) -> bool:
        """DNS rebinding 방지: 우리가 연 주소로 들어온 요청만 처리한다."""
        return self.headers.get("Host", "") in self._hosts()

    def do_GET(self):
        if not self._host_ok():
            return self._send(421, "허용되지 않은 주소입니다.".encode("utf-8"), "text/plain; charset=utf-8")
        url = urlparse(self.path)
        given = parse_qs(url.query).get("t", [""])[0]
        if TOKEN and url.path == "/" and given and secrets.compare_digest(given.encode(), TOKEN.encode()):
            # 첫 접속에서 토큰을 쿠키로 바꾸고 주소에서는 지운다
            self.send_response(302)
            self.send_header("Set-Cookie", f"{COOKIE}={TOKEN}; Path=/; HttpOnly; SameSite=Strict")
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if url.path.startswith("/api/") or url.path == "/doc":
            if not self._token_ok():
                return self._json(403, {"error": "앱 화면에서만 열 수 있어요"})
        if url.path in GET_API:
            try:
                return self._json(200, GET_API[url.path]())
            except Exception as exc:  # 원본이 깨졌을 때 화면에서 원인을 볼 수 있게 한다. 한 영역의 오류가 다른 화면을 막지 않는다
                return self._json(500, {"error": _hide(exc)})

        if url.path in QUERY_API:
            try:
                q = {k: v[0] for k, v in parse_qs(url.query).items()}
                return self._json(200, QUERY_API[url.path](q))
            except (versions.VersionError, posting.PostingError, plain.PlainError) as exc:
                return self._json(exc.status, {"error": str(exc)})
            except Exception as exc:
                return self._json(500, {"error": _hide(exc)})

        if url.path == "/api/docs/file":
            try:
                target = versions.viewable(parse_qs(url.query).get("p", [""])[0])
            except versions.VersionError as exc:
                return self._json(exc.status, {"error": str(exc)})
            # HTML 문서도 글자로만 보낸다(안의 스크립트가 앱 화면에서 돌지 않게)
            ctype = "application/pdf" if target.suffix.lower() == ".pdf" else "text/plain; charset=utf-8"
            return self._send(200, target.read_bytes(), ctype)

        if url.path == "/api/posting":
            try:
                return self._json(200, posting.detail(parse_qs(url.query).get("doc", [""])[0]))
            except posting.PostingError as exc:
                return self._json(exc.status, {"error": str(exc)})
            except Exception as exc:
                return self._json(500, {"error": _hide(exc)})

        if url.path == "/doc":
            q = parse_qs(url.query)
            return self._doc(q.get("p", [""])[0], q.get("area", ["job"])[0])

        rel = "index.html" if url.path == "/" else url.path.lstrip("/")
        target = (STATIC / rel).resolve()
        if STATIC not in target.parents or not target.is_file():
            return self._send(404, (STATIC / "404.html").read_bytes(), "text/html; charset=utf-8")
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)

    def do_POST(self):
        if not self._host_ok():
            return self._send(421, "허용되지 않은 주소입니다.".encode("utf-8"), "text/plain; charset=utf-8")
        if not self._token_ok():
            return self._json(403, {"ok": False, "error": "앱 화면에서만 열 수 있어요"})
        route = POST_API.get(urlparse(self.path).path)
        if route is None:
            return self._json(404, {"ok": False, "error": "찾을 수 없습니다"})

        # 다른 웹사이트가 로컬 서버로 몰래 보내는 요청을 막는다: 같은 출처 + 브라우저가 교차 출처에서 못 붙이는 헤더
        origin = self.headers.get("Origin")
        if origin and origin not in {f"http://{h}" for h in self._hosts()}:
            return self._json(403, {"ok": False, "error": "허용되지 않은 출처입니다"})
        if self.headers.get("X-Dashboard") != "1" or "application/json" not in self.headers.get("Content-Type", ""):
            return self._json(403, {"ok": False, "error": "허용되지 않은 요청입니다"})

        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        limit = versions.UPLOAD_MAX * 4 // 3 + 1024 if urlparse(self.path).path == "/api/docs/upload" else MAX_BODY  # 파일은 base64 로 온다
        if length > limit:
            return self._json(413, {"ok": False, "error": "내용이 너무 길어요. 필요한 부분만 남겨서 다시 넣어 주세요"})
        if not 0 < length:
            return self._json(400, {"ok": False, "error": "요청 형식이 올바르지 않습니다"})
        try:
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise TypeError
            result = route(body)
        except (ValueError, KeyError, TypeError):
            return self._json(400, {"ok": False, "error": "요청 형식이 올바르지 않습니다"})
        except (alerts.AlertError, edit.EditError, plan.PlanError, routine.RoutineError, intake.IntakeError, essay.EssayError, blockify.BlockifyError, versions.VersionError, settings.SettingsError, store.StoreError, llm.LLMError, plain.PlainError) as exc:
            return self._json(exc.status, {"ok": False, "error": str(exc)})
        except OSError as exc:
            return self._json(500, {"ok": False, "error": f"파일을 쓰지 못했습니다: {exc}"})
        except Exception as exc:  # 예상하지 못한 오류도 연결을 끊지 않고 안내를 보낸다
            return self._json(500, {"ok": False, "error": _hide(exc)})
        self._json(200, {"ok": True, **result})

    def _doc(self, rel: str, area: str):
        """노트(.md)를 텍스트로 보여준다(옵시디언으로 열 수 없을 때의 대체 수단). 지정한 영역 밖의 파일은 열지 않는다."""
        if area == "study":
            base, roots = study.STUDY_DIR, [study.STUDY_DIR]
        elif area == "plan":
            base, roots = plan.PLAN_DIR, [plan.PLAN_DIR]
        elif area == "routine":
            base, roots = routine.ROUTINE_DIR, [routine.ROUTINE_DIR]
        else:
            base, roots = parse.ROOT, DOC_ROOTS
        target = (base / rel).resolve() if base else None
        allowed = target and target.suffix == ".md" and target.is_file() and any(r and r.resolve() in target.parents for r in roots)
        if not allowed:
            return self._send(404, "열 수 없는 문서입니다.".encode("utf-8"), "text/plain; charset=utf-8")
        self._send(200, target.read_bytes(), "text/plain; charset=utf-8")

    def log_message(self, fmt, *args):
        pass


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 4174)))
    ap.add_argument("--md", type=Path, help="다른 대시보드 md로 실행")
    ap.add_argument("--root", type=Path, help="문서 링크의 기준 폴더(작업공간 루트)")
    ap.add_argument("--study-dir", type=Path, help="공부 아카이브 폴더")
    ap.add_argument("--plan-dir", type=Path, help="위클리·먼슬리 계획 폴더")
    ap.add_argument("--routine-dir", type=Path, help="루틴 폴더")
    ap.add_argument("--data-dir", type=Path, help="백업·처리 기록 폴더")
    ap.add_argument("--vault-name", help="옵시디언 볼트 이름")
    ap.add_argument("--static", type=Path, help="화면 파일 폴더(소개용 데모 화면 등). 기본은 static/")
    args = ap.parse_args(argv)
    if args.md:
        parse.DASHBOARD = args.md.resolve()
    if args.root or args.md:
        new_root = (args.root or parse.DASHBOARD.parent.parent).resolve()
        if new_root != parse.ROOT:  # 기본 구성이면 문서 허용 범위(3개 폴더)를 그대로 둔다
            parse.ROOT = new_root
            DOC_ROOTS[:] = [new_root]
            intern.WORK_DIR = vault.default_dir("업무")  # 볼트 위치가 루트에 따라 달라지므로 다시 계산한다
            study.STUDY_DIR = vault.default_dir("공부", "study-archive")
    if args.static:
        global STATIC
        STATIC = args.static.resolve()
    if args.vault_name:
        parse.VAULT_NAME = args.vault_name
        vault.VAULT_NAME = args.vault_name
    if args.study_dir:
        study.STUDY_DIR = args.study_dir.resolve()
    if args.plan_dir:
        plan.PLAN_DIR = args.plan_dir.resolve()
    if args.routine_dir:
        routine.ROUTINE_DIR = args.routine_dir.resolve()
        routine.ROUTINE_FILE = routine.ROUTINE_DIR / "루틴.md"
    if args.data_dir:
        edit.DATA_DIR = args.data_dir.resolve()
    if not plan.PLAN_DIR or not plan.PLAN_DIR.is_dir():  # 계획 폴더가 따로 없으면 앱 데이터 폴더에 둔다
        plan.PLAN_DIR = edit.DATA_DIR / "plan"
        plan.PLAN_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"취준기록 대시보드: http://127.0.0.1:{args.port}  (Ctrl+C로 종료)")
    print(f"취준 {parse.DASHBOARD}\n공부 {study.STUDY_DIR}\n계획 {plan.PLAN_DIR}\n루틴 {routine.ROUTINE_DIR}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
