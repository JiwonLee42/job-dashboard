"use strict";
/* 공통: 헬퍼 · 날짜 · 쓰기 API · 토스트 · 테마 · 라우터 · 노트 링크 · 차트. 다른 파일이 전역으로 가져다 쓴다. */

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
const WEEKDAY_MON = ["월", "화", "수", "목", "금", "토", "일"];

const state = { now: new Date(), job: null, study: null, plan: null, errors: {} };
const Pages = {}; // 각 화면이 { render(), show() } 를 등록한다

/* ---------- DOM ---------- */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("aria-") && typeof v === "boolean") { el.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, v);
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

function icon(name) {
  const s = svg("svg", { class: "ic", "aria-hidden": "true" });
  s.append(svg("use", { href: `#i-${name}` }));
  return s;
}

/* ---------- 날짜 ---------- */

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const parseDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / 864e5);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
const mdw = (d) => `${md(d)}(${WEEKDAY[d.getDay()]})`;
const mondayOf = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const todayIso = () => iso(state.now);

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const y = t.getUTCFullYear();
  return { year: y, week: Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7) };
}
const weekKey = (d) => { const w = isoWeek(d); return `${w.year}-W${String(w.week).padStart(2, "0")}`; };

/* ---------- 놓친 오류 ---------- */

/* 어디서도 처리하지 않은 오류는 창 하나로 알린다. 서버의 같은 안내와 연결 끊김도 여기로 온다 */
const CRASH = "처리하지 못했어요. 앱을 껐다가 다시 켜 주세요";
function crashed() {
  if (document.querySelector("dialog.dlg-crash")) return;
  const d = document.createElement("dialog");
  d.className = "dlg dlg-settings dlg-crash";
  d.setAttribute("role", "alertdialog");
  d.setAttribute("aria-label", "오류 안내");
  d.innerHTML = `<p>${CRASH}</p><div class="dlg-actions"><button type="button" class="btn btn-primary">확인</button></div>`;
  d.querySelector("button").onclick = () => d.close();
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}
const ignorable = (e) => /ResizeObserver/.test((e && e.message) || "") || (e && e.name === "AbortError");
window.addEventListener("error", (e) => { if (!ignorable(e)) crashed(); });
window.addEventListener("unhandledrejection", (e) => { if (!ignorable(e.reason)) crashed(); });

/* ---------- 서버에 쓰기 ---------- */

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard": "1" }, body: JSON.stringify(body || {}) });
  } catch (e) { throw new Error(CRASH); }
  let data = {};
  try { data = await res.json(); } catch (e) { /* 본문이 JSON이 아니면 상태 문구를 쓴다 */ }
  if (!res.ok) throw new Error(data.error || res.statusText || "요청에 실패했습니다");
  return data;
}

/* ---------- 토스트 ---------- */

let toastTimer;
function hideToast() { const el = $("#toast"); if (el) el.hidden = true; }

// actions: 되돌리기 말고도 눌러서 이동할 수 있는 단추들 — [{ label, onclick }]
/* 무료 분석을 다 쓴 건 지나가는 알림이 아니라 확인하고 닫는 창으로 알린다 */
function usedUp() {
  if (document.querySelector("dialog.dlg-usedup")) return;
  const d = h("dialog", { class: "dlg dlg-settings dlg-usedup", role: "alertdialog", "aria-label": "무료 분석 안내" },
    h("p", null, "오늘 무료 분석 3번을 다 썼어요. 내일 다시 하거나 설정에서 내 키를 넣어 주세요"),
    h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => d.close() }, "확인")));
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}

function toast(message, { error = false, undo = null, actions = [] } = {}) {
  if (error && /무료 분석.*다 썼/.test(message)) return usedUp();
  if (error && message === CRASH) return crashed();
  let el = $("#toast");
  if (!el) {
    el = h("div", { id: "toast", class: "toast", role: "status", "aria-live": "polite" });
    document.body.append(el);
  }
  el.className = `toast${error ? " error" : ""}`;
  delete el.dataset.mood;
  el.replaceChildren(...[
    h("span", { class: "toast-msg" }, message),
    ...actions.map((a) => h("button", { type: "button", class: "toast-undo", onclick: () => { hideToast(); a.onclick(); } }, a.label)),
    undo && h("button", { type: "button", class: "toast-undo", onclick: () => { hideToast(); undo(); } }, "되돌리기"),
    h("button", { type: "button", class: "toast-x", "aria-label": "닫기", onclick: hideToast }, "×")].filter(Boolean)); // replaceChildren 은 null 을 글자 "null" 로 붙인다
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, error ? 9000 : 10000);
}

/* ---------- 문서 링크: 화면에서 글로 연다 ---------- */

function noteLink(ref, area, path) {
  return { href: `/doc?area=${area}&p=${encodeURIComponent(path)}`, external: true, title: "새 탭에서 텍스트로 보기" };
}

function noteA(ref, area, path, props, ...kids) {
  const d = noteLink(ref, area, path);
  return h("a", { ...props, href: d.href, title: d.title, target: d.external ? "_blank" : null, rel: d.external ? "noopener" : null }, ...kids);
}

/* ---------- 테마 ---------- */

const THEME_LABEL = { system: "시스템 설정", light: "라이트모드", dark: "다크모드" };
const themeChoice = () => document.documentElement.dataset.theme || "system";

function paintTheme() {
  const c = themeChoice(), dark = c === "dark" || (c === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  $("#themeBtn").setAttribute("aria-label", `${THEME_LABEL[c]} · 눌러서 테마 고르기 (지금 ${dark ? "다크모드" : "라이트모드"})`);
  $("#navTheme span").textContent = dark ? "밝게" : "어둡게";
  $("#navTheme path").setAttribute("d", dark ? "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19" : "M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500Z");
  $("#navTheme").onclick = () => setTheme(dark ? "light" : "dark");
  $("#themeIcon use").setAttribute("href", dark ? "#i-moon" : "#i-sun");
  $$("[data-theme-set]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.themeSet === c)));
}

function setTheme(choice) {
  if (choice === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  try { localStorage.setItem("theme", choice); } catch (e) { /* 저장이 막혀도 이번 화면에는 적용된다 */ }
  paintTheme();
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}

/* ---------- 라우터 ---------- */

const ROUTES = ["home", "job", "study", "calendar", "plan", "portfolio", "intern"];
const TITLES = { home: "오늘의 공부", job: "취업", study: "공부", calendar: "캘린더", plan: "할 일", portfolio: "프로젝트", intern: "인턴관리" };
const LEGACY_JOB_ANCHORS = ["top", "schedule", "todo", "process", "ledger", "log"]; // 예전 #log 같은 주소는 취준 화면의 해당 위치로

// 취업만 남기고 숨긴 화면. 코드는 남겨 두었으니 이 목록에서 빼면 다시 보인다.
const HIDDEN_ROUTES = ["home", "study", "plan", "portfolio", "intern"];

let currentRoute = null;
let lastHash = null;

function parseHash() {
  const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  const [name, anchor] = raw.split("/");
  if (HIDDEN_ROUTES.includes(name)) return { route: "job", anchor: null };
  if (ROUTES.includes(name)) return { route: name, anchor: anchor || null };
  if (LEGACY_JOB_ANCHORS.includes(name)) return { route: "job", anchor: name };
  return { route: "job", anchor: null };
}

function goto(route, anchor) { location.hash = `#/${route}${anchor ? "/" + anchor : ""}`; }

function applyRoute() {
  const { route, anchor } = parseHash();
  const changed = route !== currentRoute;
  const hashChanged = location.hash !== lastHash; // 데이터를 다시 읽을 때마다 앵커로 튀지 않도록, 주소가 바뀔 때만 이동한다
  lastHash = location.hash;
  currentRoute = route;
  $$(".page").forEach((p) => { p.hidden = p.dataset.page !== route; });
  $$(".nav-item").forEach((a) => { const on = a.dataset.route === route && (!a.dataset.jobtab || typeof Job === "undefined" || a.dataset.jobtab === Job.tab()); a.classList.toggle("active", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  $("#pageTitle").textContent = TITLES[route];
  document.title = "커리어보드";
  document.body.classList.remove("nav-open");
  $("#menuBtn").setAttribute("aria-expanded", "false");
  if (Pages[route] && Pages[route].show) Pages[route].show(changed);
  const JOB_TABS = ["now", "posts", "docs", "essay", "report"];
  if (route === "job" && JOB_TABS.includes(anchor)) {
    if (changed || hashChanged) { Job.setTab(anchor); window.scrollTo({ top: 0, behavior: "auto" }); }
  } else if (anchor) {
    if (changed || hashChanged) {
      const el = document.getElementById(anchor === "top" ? "page-job" : anchor);
      const tab = el && el.closest("[data-tab]");
      if (tab && typeof Job !== "undefined") Job.setTab(tab.dataset.tab);
      const seg = el && el.closest(".dk-pane");
      if (seg && typeof Focus !== "undefined") Focus.showSeg(seg.dataset.seg);
      if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: "auto", block: "start" }));
    }
  } else if (changed) {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}

/* ---------- 차트 (의존성 없이 SVG로) ---------- */

function niceMax(v, minTicks = 4) {
  if (v <= minTicks) return minTicks;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function smoothPath(pts) { // Catmull-Rom → 베지어
  if (pts.length < 2) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function chartFrame({ width, height, labels, yMax, ticks = 4, pad }) {
  const p = { l: 34, r: 12, t: 12, b: 30, ...pad };
  const iw = width - p.l - p.r, ih = height - p.t - p.b;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", preserveAspectRatio: "xMidYMid meet" });
  const axis = svg("g", { class: "axis" });
  for (let i = 0; i <= ticks; i++) {
    const y = p.t + ih - (ih * i) / ticks;
    root.append(svg("line", { class: "grid-line", x1: p.l, x2: width - p.r, y1: y, y2: y }));
    axis.append(svg("text", { x: p.l - 8, y: y + 4, "text-anchor": "end" }, Math.round((yMax * i) / ticks * 10) / 10));
  }
  const step = iw / labels.length;
  const every = labels.length > 16 ? Math.ceil(labels.length / 12) : 1;
  labels.forEach((lb, i) => { if (i % every === 0) axis.append(svg("text", { x: p.l + step * i + step / 2, y: height - 8, "text-anchor": "middle" }, lb)); });
  root.append(axis);
  return { root, p, iw, ih, step };
}

// 막대 묶음 차트. series: [{name,color,values}]
function barChart({ labels, series, height = 260, width = 600, label = "" }) {
  const yMax = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const { root, p, ih, step } = chartFrame({ width, height, labels, yMax });
  const gap = 4, bw = Math.min(16, (step * 0.7 - gap * (series.length - 1)) / series.length);
  const groupW = bw * series.length + gap * (series.length - 1);
  labels.forEach((lb, i) => {
    series.forEach((s, j) => {
      const v = s.values[i] || 0;
      const x = p.l + step * i + (step - groupW) / 2 + j * (bw + gap);
      const bh = (ih * v) / yMax, y = p.t + ih - bh;
      const r = Math.min(4, bw / 2, bh);
      const d = bh <= 0 ? "" : `M${x},${y + bh} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${y + bh} Z`;
      if (d) root.append(svg("path", { d, fill: s.color, class: "bar-anim" }, svg("title", null, `${lb} · ${s.name} ${v}`)));
    });
  });
  root.setAttribute("aria-label", label || `${series.map((s) => s.name).join(", ")} 막대 차트`);
  return chartWrap(root, series);
}

// 선(영역) 차트
function lineChart({ labels, series, height = 260, width = 600, area = false, label = "", markers = false }) {
  const yMax = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const { root, p, iw, ih, step } = chartFrame({ width, height, labels, yMax });
  const defs = svg("defs");
  root.append(defs);
  series.forEach((s, k) => {
    const pts = s.values.map((v, i) => [p.l + step * i + step / 2, p.t + ih - (ih * (v || 0)) / yMax]);
    if (pts.length < 2) return;
    const path = smoothPath(pts);
    if (area) {
      const gid = `g${Math.random().toString(36).slice(2, 8)}${k}`;
      defs.append(svg("linearGradient", { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 },
        svg("stop", { offset: "0%", "stop-color": s.color, "stop-opacity": 0.28 }), svg("stop", { offset: "100%", "stop-color": s.color, "stop-opacity": 0 })));
      root.append(svg("path", { d: `${path} L${pts[pts.length - 1][0]},${p.t + ih} L${pts[0][0]},${p.t + ih} Z`, fill: `url(#${gid})` }));
    }
    root.append(svg("path", { d: path, fill: "none", stroke: s.color, "stroke-width": 3, "stroke-linecap": "round" }));
    pts.forEach(([x, y], i) => root.append(svg("circle", { cx: x, cy: y, r: markers ? 5 : 8, fill: markers ? s.color : "transparent", stroke: markers ? "var(--surface)" : "none", "stroke-width": 2 },
      svg("title", null, `${labels[i]} · ${s.name} ${s.values[i] || 0}`))));
  });
  root.setAttribute("aria-label", label || `${series.map((s) => s.name).join(", ")} 선 차트`);
  return chartWrap(root, series);
}

function chartWrap(root, series) {
  return h("div", { class: "chart" }, root,
    series.length > 1 || series[0].name ? h("div", { class: "legend-dots" }, series.map((s) => h("span", null, h("i", { style: `background:${s.color}` }), s.name))) : null);
}

/* ---------- 작은 공통 조각 ---------- */

function tileIcon(color) {
  const a = "/assets/";
  if (color === "orange") return h("span", { class: "tile-ic", "aria-hidden": "true" }, h("img", { class: "solo", src: `${a}tile-orange.svg`, alt: "" }));
  return h("span", { class: "tile-ic", "aria-hidden": "true" }, h("img", { class: "bg", src: `${a}tile-${color}-bg.svg`, alt: "" }), h("img", { class: "fg", src: `${a}tile-${color}-ic.svg`, alt: "" }));
}

function tile({ color, value, unit, label, delta, onclick }) {
  return h("button", { type: "button", class: `tile ${color}`, onclick },
    tileIcon(color),
    h("span", { class: "tile-value" }, value, unit && h("small", null, unit)),
    h("span", { class: "tile-label" }, label),
    delta && h("span", { class: "tile-delta" }, delta));
}

function card(title, sub, body, { actions, cls = "", id } = {}) {
  return h("section", { class: `card ${cls}`, id }, h("div", { class: "card-h" }, h("div", null, h("h2", null, title), sub && h("p", { class: "card-sub" }, sub)), actions), body);
}

// 여러 줄 입력의 한 줄 정리: 목록 기호(-, *, 1., [ ])와 표를 깨는 | 를 떼고 200자까지
function cleanLine(l) {
  let s = l.replace(/[\r|]+/g, " ").trim(), prev;
  do { prev = s; s = s.replace(/^(?:[-*•▪◦]|\d+[.)]|\[[ xX]\])\s+/, "").trim(); } while (s !== prev);
  return s.slice(0, 200);
}
