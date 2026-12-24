"""AI 없이 공고 읽기: 링크나 공고 본문에서 회사·직무·마감일을 규칙으로 뽑는다.

정확하지 않을 수 있어서 결과는 바로 저장하지 않고 화면에서 사용자가 확인·수정한 뒤 등록한다.
1) 페이지의 구조화 데이터(JSON-LD JobPosting)가 있으면 가장 먼저 쓴다.
2) 없으면 제목(og:title, title)과 본문에서 '마감·접수·~ 날짜' 패턴을 찾는다.
"""
import html as _html
import ipaddress
import json
import re
import socket
import urllib.parse
import urllib.request
from datetime import date


class PlainError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def fetch(url: str) -> str:
    _check_public(url)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 job-dashboard"})
    try:
        with urllib.request.build_opener(_Redirect).open(req, timeout=20) as r:
            return r.read(2_000_000).decode(r.headers.get_content_charset() or "utf-8", errors="replace")
    except PlainError:
        raise
    except Exception:
        raise PlainError(502, "링크를 열지 못했어요. 공고 본문을 붙여 넣거나 직접 입력해 주세요")


def _jsonld(raw: str):
    for m in re.finditer(r'(?is)<script[^>]+application/ld\+json[^>]*>(.*?)</script>', raw):
        try:
            data = json.loads(m.group(1).strip())
        except ValueError:
            continue
        for d in (data if isinstance(data, list) else [data]):
            if isinstance(d, dict) and d.get("@type") == "JobPosting":
                return d
    return None


def _meta(raw: str, prop: str) -> str:
    m = re.search(r'(?is)<meta[^>]+(?:property|name)=["\']%s["\'][^>]+content=["\'](.*?)["\']' % re.escape(prop), raw)
    return _html.unescape(m.group(1)).strip() if m else ""


def _text(raw: str) -> str:
    raw = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", raw)
    return re.sub(r"\s+", " ", _html.unescape(re.sub(r"(?s)<[^>]+>", " ", raw))).strip()


def _check_public(url: str):
    """http(s) 공개 주소만 연다. 내 컴퓨터나 사내망 주소는 막는다."""
    u = urllib.parse.urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise PlainError(400, "http 또는 https 주소만 열 수 있어요")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80))
    except OSError:
        raise PlainError(502, "주소를 찾지 못했어요")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast:
            raise PlainError(400, "내부 주소는 열지 않아요")


class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def page(url: str) -> dict:
    """공고 페이지를 옆 화면에 띄울 수 있는지 확인하고, 못 띄우면 보여 줄 본문 텍스트를 같이 준다."""
    url = (url or "").strip()
    _check_public(url)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 job-dashboard"})
    try:
        with urllib.request.build_opener(_Redirect).open(req, timeout=15) as r:
            head = r.headers
            raw = r.read(2_000_000).decode(head.get_content_charset() or "utf-8", errors="replace")
            final = r.geturl()
    except PlainError:
        raise
    except Exception:
        raise PlainError(502, "페이지를 열지 못했어요")
    xfo = (head.get("X-Frame-Options") or "").lower()
    fa = re.search(r"frame-ancestors([^;]*)", head.get("Content-Security-Policy") or "", re.I)
    blocked = "deny" in xfo or "sameorigin" in xfo or bool(fa and "*" not in fa.group(1))
    t = re.search(r"(?is)<title[^>]*>(.*?)</title>", raw)
    title = _meta(raw, "og:title") or (_html.unescape(t.group(1)).strip() if t else "")
    text = re.sub(r"(?is)<(script|style|noscript|nav|footer|header)[^>]*>.*?</\1>", " ", raw)
    text = re.sub(r"(?i)<(br|/p|/div|/li|/h[1-6]|/tr)[^>]*>", "\n", text)
    text = _html.unescape(re.sub(r"(?s)<[^>]+>", " ", text))
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    return {"url": final, "host": urllib.parse.urlparse(final).hostname or "", "embeddable": not blocked,
            "title": title, "text": text[:20000]}


DATE = r"(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?"
SHORT = r"(\d{1,2})\s*[./월]\s*(\d{1,2})\s*일?"


def _deadline(text: str):
    """'마감'·'접수'·'~' 근처의 날짜를 찾는다. (날짜, 시각, 수시채용 여부)"""
    if re.search(r"상시\s*채용|수시\s*채용|채용\s*시\s*(까지|마감)", text):
        rolling = True
    else:
        rolling = False
    today = date.today()
    best = None
    for m in re.finditer(r"(마감|접수\s*기간|지원\s*기간|모집\s*기간|지원\s*마감|~|까지)", text):
        seg = text[max(0, m.start() - 40): m.end() + 70]
        # 기간이면 끝 날짜(마지막 날짜)를 마감으로 본다
        ds = [(int(a), int(b), int(c)) for a, b, c in re.findall(DATE, seg)]
        if not ds:
            for a, b in re.findall(SHORT, seg):
                a, b = int(a), int(b)
                if 1 <= a <= 12 and 1 <= b <= 31:
                    y = today.year if (a, b) >= (today.month, today.day) else today.year + 1
                    ds.append((y, a, b))
        if ds:
            y, mo, d = ds[-1]
            try:
                cand = date(y, mo, d)
            except ValueError:
                continue
            tm = re.search(r"(오전|오후|낮|밤|[AaPp][Mm])?\s*(\d{1,2})\s*[:시]\s*(\d{2})?\s*분?\s*([AaPp][Mm])?", seg[seg.find(str(d)):] if str(d) in seg else seg)
            hhmm = None
            if tm and 0 <= int(tm.group(2)) <= 24:
                hour, minute = int(tm.group(2)), int(tm.group(3) or 0)
                half = (tm.group(1) or tm.group(4) or "").lower()
                if half in ("오후", "밤", "pm") and hour < 12 or half == "낮" and hour < 6:
                    hour += 12
                elif half in ("오전", "am") and hour == 12:
                    hour = 0
                elif half == "밤" and hour == 12:
                    hour = 24
                hhmm = "23:59" if hour == 24 else f"{hour:02d}:{minute:02d}"
            if best is None or cand >= today:
                best = (cand.isoformat(), hhmm)
                if cand >= today:
                    break
    return (best[0], best[1], rolling) if best else (None, None, rolling)


def _split_title(title: str):
    """'[회사] 직무 | 사이트' 같은 제목에서 회사와 직무를 나눈다."""
    t = re.sub(r"\s*[|\-–—·]\s*(사람인|잡코리아|원티드|wanted|링크드인|LinkedIn|잡플래닛|점핏|프로그래머스|캐치|인크루트).*$", "", title, flags=re.I).strip()
    m = re.match(r"^\[([^\]]+)\]\s*(.+)$", t)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    m = re.match(r"^(.+?)\s*[\-–—:]\s*(.+)$", t)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    return "", t


def _embedded(raw: str, key: str) -> str:
    """화면을 그리려고 페이지 안에 심어 둔 데이터에서 값 하나를 꺼낸다(따옴표가 이스케이프돼 있어도)."""
    m = re.search(r'\\?"%s\\?"\s*:\s*\\?"([^"\\]+)' % re.escape(key), raw)
    return _html.unescape(m.group(1)).strip() if m else ""


def _stated_deadline(raw: str):
    """사이트가 스스로 적어 둔 마감일. 본문에서 날짜를 짐작하는 것보다 믿을 수 있다."""
    m = re.search(r"마감일\s*:\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?", _meta(raw, "description"))  # 사람인
    if m:
        return m.group(1), m.group(2)
    for key in ("closedAt", "due_time"):  # 점핏, 원티드
        m = re.match(r"(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?", _embedded(raw, key))
        if m:
            return m.group(1), m.group(2)
    return None, None


def parse(text: str) -> dict:
    text = text.strip()
    url = text if re.match(r"https?://\S+$", text) else None
    raw = fetch(url) if url else text
    out = {"company": "", "role": "", "deadline_date": None, "deadline_time": None, "rolling": False,
           "employment": None, "location": None, "stack": [], "summary": "", "next": "이력서 확인 후 지원서 작성", "url": url}
    ld = _jsonld(raw) if url else None
    body = _text(raw) if url else re.sub(r"\s+", " ", raw)
    if ld:
        org = ld.get("hiringOrganization")
        out["company"] = (org.get("name") if isinstance(org, dict) else org) or ""
        out["role"] = ld.get("title") or ""
        vt = str(ld.get("validThrough") or "")
        m = re.match(r"(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?", vt)
        if m:
            out["deadline_date"], out["deadline_time"] = m.group(1), m.group(2)
    if not out["company"] or not out["role"]:
        title = (_meta(raw, "og:title") or (re.search(r"(?is)<title[^>]*>(.*?)</title>", raw).group(1).strip() if url and re.search(r"(?is)<title", raw) else "")) if url else ""
        if not url:  # 붙여 넣은 본문이면 첫 줄을 제목으로
            title = next((l.strip() for l in text.splitlines() if l.strip()), "")[:80]
        title = re.sub(r"^점핏\s*\|\s*", "", _html.unescape(title))
        if url:
            out["company"] = out["company"] or _embedded(raw, "companyName")
        c, r = _split_title(title) if not (url and out["company"]) else ("", title)
        out["company"] = out["company"] or c
        out["role"] = out["role"] or r
    if url and not out["deadline_date"]:
        out["deadline_date"], out["deadline_time"] = _stated_deadline(raw)
    if not out["deadline_date"]:
        out["deadline_date"], out["deadline_time"], out["rolling"] = _deadline(body)
    else:
        out["rolling"] = False
    if out["deadline_time"] == "00:00":  # 시각 없이 날짜만 적은 값이라, 자정 마감으로 보이지 않게 비운다
        out["deadline_time"] = None
    out["role"] = re.sub(r"\s*\(D-\d+\)$", "", str(out["role"]))
    out["summary"] = (_meta(raw, "og:description") if url else "")[:60]
    out["found"] = {k: bool(out[k]) for k in ("company", "role", "deadline_date")}
    return out
