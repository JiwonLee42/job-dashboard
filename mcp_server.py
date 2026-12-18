#!/usr/bin/env python3
"""job-dashboard MCP 서버: Claude Code 같은 에이전트가 이 앱의 공고·마감·서류 버전을 도구로 쓰게 한다.

앱 서버가 꺼져 있어도 같은 파일을 직접 읽고 쓰므로 언제든 쓸 수 있다. 앱을 열면 바로 반영된다.
AI 판단은 에이전트(그 사람의 Claude 로그인)가 하고, 이 서버는 저장과 조회만 한다. 그래서 API 키가 필요 없다.

연결(한 번만):
  claude mcp add job-dashboard -- python3 /경로/mcp_server.py --md <대시보드.md> --root <작업공간> --data-dir <데이터폴더>
(설정 창의 '에이전트 연동'에 내 경로가 채워진 명령이 나온다.)

표준 라이브러리만 쓰고, JSON-RPC 2.0 을 한 줄에 한 메시지씩 주고받는다(MCP stdio).
"""
import argparse
import json
import sys
from datetime import date, datetime
from pathlib import Path

import edit
import parse
import plain
import store
import versions

TOOLS = [
    {"name": "list_postings", "description": "지원 공고 목록(마감·상태·다음 단계). 마감 임박 순으로 정렬한다.",
     "inputSchema": {"type": "object", "properties": {
         "open_only": {"type": "boolean", "description": "제출·탈락·제외한 공고를 빼고 본다(기본 true)"},
         "within_days": {"type": "integer", "description": "오늘부터 N일 안에 마감하는 공고만"}}}},
    {"name": "add_posting", "description": "새 공고를 등록한다. 공고 본문을 읽고 사실만 채운다(없는 값은 비운다). 같은 회사·직무가 있으면 거부한다.",
     "inputSchema": {"type": "object", "required": ["company", "role"], "properties": {
         "company": {"type": "string"}, "role": {"type": "string", "description": "직무명(공고 제목 그대로 짧게)"},
         "deadline_date": {"type": "string", "description": "YYYY-MM-DD, 모르면 생략"}, "deadline_time": {"type": "string", "description": "HH:MM"},
         "rolling": {"type": "boolean", "description": "상시·수시채용이면 true"}, "employment": {"type": "string", "description": "신입|경력|인턴|기타"},
         "location": {"type": "string"}, "stack": {"type": "array", "items": {"type": "string"}},
         "summary": {"type": "string", "description": "한 줄 요약 60자 이내"}, "next": {"type": "string", "description": "다음 한 단계 30자 이내"},
         "url": {"type": "string"}}}},
    {"name": "update_posting", "description": "앱에 등록된 공고(id가 db: 로 시작)의 값을 고친다. 마감일 정정 등에 쓴다.",
     "inputSchema": {"type": "object", "required": ["id"], "properties": {
         "id": {"type": "string"}, "company": {"type": "string"}, "role": {"type": "string"}, "deadline_date": {"type": "string"},
         "deadline_time": {"type": "string"}, "rolling": {"type": "boolean"}, "summary": {"type": "string"}, "next": {"type": "string"}, "url": {"type": "string"}}}},
    {"name": "set_posting_state", "description": "공고 상태를 바꾼다: submitted(제출), passed(서류 합격), rejected(탈락), dropped(지원 제외), skipped(지원 안 함), none(되돌리기).",
     "inputSchema": {"type": "object", "required": ["id", "state"], "properties": {
         "id": {"type": "string"}, "state": {"type": "string", "enum": ["submitted", "passed", "rejected", "dropped", "skipped", "none"]}}}},
    {"name": "remove_posting", "description": "앱에 등록된 공고(id가 db: 로 시작)를 지운다. 사용자가 지워 달라고 했을 때만 쓴다.",
     "inputSchema": {"type": "object", "required": ["id"], "properties": {"id": {"type": "string"}}}},
    {"name": "parse_posting_text", "description": "AI 없이 규칙만으로 링크나 공고 본문에서 회사·직무·마감일을 뽑아 본다. 참고용이니 본문을 직접 읽고 판단하는 편이 정확하다.",
     "inputSchema": {"type": "object", "required": ["text"], "properties": {"text": {"type": "string", "description": "공고 URL 또는 본문"}}}},
    {"name": "save_version", "description": "서류(이력서·포트폴리오 등)의 지금 상태를 버전으로 저장한다. 고치기 전에 호출해 두면 되돌릴 수 있다.",
     "inputSchema": {"type": "object", "required": ["doc"], "properties": {
         "doc": {"type": "string", "description": "작업공간 기준 상대 경로. 예: 01_portfolio/마스터_이력서.md"}, "note": {"type": "string"}}}},
    {"name": "list_versions", "description": "서류의 저장된 버전 기록과 저장 안 된 변경이 있는지를 본다.",
     "inputSchema": {"type": "object", "required": ["doc"], "properties": {"doc": {"type": "string"}}}},
]


def _dl(p: dict) -> str:
    d = p.get("deadline") or {}
    if d.get("date"):
        return f"{d['date']}{' ' + d['time'] if d.get('time') else ''}"
    return d.get("label") or ("수시·상시채용" if d.get("kind") == "rolling" else "마감 미정")


def list_postings(a):
    today = date.today()
    out = []
    for p in parse.build()["postings"]:
        if a.get("open_only", True) and p.get("submitState") in ("submitted", "passed", "rejected", "dropped", "skipped"):
            continue
        d = (p.get("deadline") or {}).get("date")
        days = (date.fromisoformat(d) - today).days if d else None
        if a.get("within_days") is not None and (days is None or days < 0 or days > int(a["within_days"])):
            continue
        out.append({"id": p["id"], "company": p["company"], "role": p["role"], "deadline": _dl(p), "days_left": days,
                    "state": p.get("submitState"), "next": p.get("next") or "", "url": p.get("url")})
    out.sort(key=lambda x: (x["days_left"] is None or x["days_left"] < 0, x["days_left"] if x["days_left"] is not None else 9999))
    return out


def add_posting(a):
    f = {k: a[k] for k in ("company", "role", "deadline_date", "deadline_time", "rolling", "employment", "location", "stack", "summary", "next", "url") if k in a}
    if not str(f.get("company", "")).strip() or not str(f.get("role", "")).strip():
        raise ValueError("company 와 role 은 꼭 필요해요")
    p = store.add(f)
    return {"id": p["id"], "message": f"{p['company']} · {p['role']} 공고를 등록했어요"}


def update_posting(a):
    return {"message": store.update(str(a["id"]), {k: v for k, v in a.items() if k != "id"})}


def set_posting_state(a):
    pid, state = str(a["id"]), str(a["state"])
    if pid.startswith("db:"):
        return {"message": store.set_state(pid, state)}
    return {"message": edit.set_status(pid, state, "")}


def remove_posting(a):
    return {"message": store.remove(str(a["id"]))}


def parse_posting_text(a):
    r = plain.parse(str(a["text"]))
    r.pop("found", None)
    return r


def save_version(a):
    return versions.save_version(str(a["doc"]), str(a.get("note", "")))


def list_versions(a):
    h = versions.history(str(a["doc"]))
    return {"doc": h["doc"]["name"], "unsaved_changes": h["dirty"],
            "versions": [{"at": i["at"], "hash": i["hash"], "note": i["note"], "delta": i["delta"], "current": i["current"]} for i in h["items"]]}


HANDLERS = {t["name"]: globals()[t["name"]] for t in TOOLS}
KNOWN_ERRORS = (store.StoreError, plain.PlainError, versions.VersionError, edit.EditError, ValueError, KeyError)


def call(name: str, args: dict):
    if name not in HANDLERS:
        return {"content": [{"type": "text", "text": f"알 수 없는 도구: {name}"}], "isError": True}
    try:
        res = HANDLERS[name](args or {})
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=1)}]}
    except KNOWN_ERRORS as e:
        return {"content": [{"type": "text", "text": f"실패: {e}"}], "isError": True}
    except Exception as e:  # 에이전트가 원인을 볼 수 있게 한다
        return {"content": [{"type": "text", "text": f"오류 {type(e).__name__}: {e}"}], "isError": True}


def handle(msg: dict):
    mid, method = msg.get("id"), msg.get("method")
    if method == "initialize":
        ver = (msg.get("params") or {}).get("protocolVersion") or "2024-11-05"
        return {"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": ver, "capabilities": {"tools": {}},
                "serverInfo": {"name": "job-dashboard", "version": "1.0.0"},
                "instructions": "취업 공고·마감·서류 버전을 관리하는 앱의 도구다. 공고를 등록할 땐 본문을 읽고 확실한 사실만 채우고, 모르는 값은 비워라. 상태 변경·삭제는 사용자가 요청했을 때만 한다."}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        p = msg.get("params") or {}
        return {"jsonrpc": "2.0", "id": mid, "result": call(p.get("name", ""), p.get("arguments") or {})}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if mid is None:  # 알림(initialized 등)은 답하지 않는다
        return None
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"지원하지 않는 요청: {method}"}}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--md", type=Path, help="대시보드 md")
    ap.add_argument("--root", type=Path, help="작업공간 루트")
    ap.add_argument("--data-dir", type=Path, help="데이터 폴더(공고 저장소·설정이 있는 곳)")
    a = ap.parse_args()
    if a.md:
        parse.DASHBOARD = a.md.resolve()
    if a.root or a.md:
        parse.ROOT = (a.root or parse.DASHBOARD.parent.parent).resolve()
    if a.data_dir:
        edit.DATA_DIR = a.data_dir.resolve()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        try:
            res = handle(msg)
        except Exception as e:
            print(f"[job-dashboard-mcp] {type(e).__name__}: {e}", file=sys.stderr)
            res = {"jsonrpc": "2.0", "id": msg.get("id"), "error": {"code": -32603, "message": str(e)}} if msg.get("id") is not None else None
        if res is not None:
            sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
