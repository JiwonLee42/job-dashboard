"use strict";
/* 부팅: 데이터 읽기 · 화면 그리기 · 검색 · 알림 · 사이드바 · 단축키 */

const App = (() => {
  const ENDPOINTS = { job: "/api/job", study: "/api/study", plan: "/api/plan", portfolio: "/api/portfolio", routine: "/api/routine", intern: "/api/intern" };
  const NAMES = { job: "공고", study: "공부 아카이브", plan: "계획 폴더", portfolio: "포트폴리오", routine: "루틴", intern: "인턴관리(업무 폴더)" };

  const NO_SERVER = "서버에 연결할 수 없습니다";
  const RAW = {}; // 마지막으로 받은 응답 원문. 같으면 다시 그리지 않는다
  let lastSync = null, syncing = false;

  // 바뀌었으면 true. 안 바뀌었으면 state 를 그대로 둔다(화면이 계산해 둔 값을 지키기 위해)
  async function fetchOne(key) {
    try {
      const res = await fetch(ENDPOINTS[key], { cache: "no-store" });
      const text = await res.text();
      const body = JSON.parse(text);
      if (!res.ok) throw new Error(body.error || res.statusText);
      const changed = RAW[key] !== text || key in state.errors;
      if (changed) { RAW[key] = text; state[key] = body; delete state.errors[key]; }
      return changed;
    } catch (err) {
      const msg = err instanceof TypeError ? NO_SERVER : err.message; // fetch 자체가 실패 = 서버에 닿지 않음
      const changed = state.errors[key] !== msg;
      state.errors[key] = msg;
      return changed;
    }
  }

  function showErrors() {
    const box = $("#error"), bad = Object.keys(state.errors);
    const notice = (state.job && state.job.notice) || "";
    box.hidden = bad.length === 0 && !notice;
    if (bad.length && bad.every((k) => state.errors[k] === NO_SERVER)) {
      box.textContent = `${NO_SERVER}. 터미널에서 serve.py 가 켜져 있는지, 주소(포트)가 맞는지 확인하세요. 켜져 있다면 동기화 버튼으로 다시 읽습니다.`;
      return;
    }
    box.textContent = bad.map((k) => `${NAMES[k]}를 읽지 못했습니다: ${state.errors[k]}`).join(" / ") + (bad.length ? " — 파일 형식을 확인하고 다시 읽어주세요." : notice);
  }

  function renderAll() {
    state.now = new Date();
    for (const p of ["job", "study", "plan", "portfolio", "intern"]) if (state[p] && Pages[p]) safe(() => Pages[p].render());
    safe(() => Focus.render());
    // 화면 사이 의존이 있으니 공부·취준·계획 다음에 캘린더·홈을 그린다
    safe(() => Pages.calendar.render());
    safe(() => Pages.home.render());
    safe(() => Study.renderStreakCard());
    safe(renderBell);
    applyRoute();
  }

  function safe(fn) {
    try { fn(); } catch (err) { console.error(err); state.errors.render = err.message; showErrors(); }
  }

  let inflight = null;

  // 자동 동기화는 이미 읽는 중이면 건너뛰지만, 사용자가 직접 한 조작(추가·체크 뒤 다시 읽기)은 끝나길 기다렸다가 반드시 다시 읽는다
  async function reload(which, { auto = false } = {}) {
    if (inflight) {
      if (auto) return false;
      await inflight.catch(() => {});
    }
    const run = (async () => {
      syncing = true;
      paintSync();
      try {
        state.now = new Date();
        const changed = (await Promise.all((which ? [which] : ["job", "study", "plan", "portfolio", "routine", "intern"]).map(fetchOne))).some(Boolean);
        lastSync = new Date();
        if (auto && !changed) return false;
        delete state.errors.render;
        showErrors();
        renderAll();
        return true;
      } finally {
        syncing = false;
        paintSync();
      }
    })();
    inflight = run;
    try { return await run; } finally { if (inflight === run) inflight = null; }
  }

  /* ---------- 동기화: 버튼 + 자동 ---------- */

  const ago = () => {
    if (!lastSync) return "";
    const s = Math.round((Date.now() - lastSync) / 1000);
    return s < 10 ? "방금" : s < 60 ? `${s}초 전` : `${Math.round(s / 60)}분 전`;
  };

  function paintSync() {
    const btn = $("#syncBtn");
    if (!btn) return;
    btn.classList.toggle("spin", syncing);
    btn.disabled = syncing;
    $("#syncTime").textContent = syncing ? "읽는 중…" : ago();
    btn.title = lastSync ? `파일에서 고친 내용을 다시 읽어와요 · 마지막 동기화 ${lastSync.toLocaleTimeString("ko-KR")}` : "파일에서 고친 내용을 다시 읽어와요";
  }

  // 입력하던 중에 화면이 바뀌면 안 되므로, 아래 중 하나라도 해당하면 자동 동기화는 건너뛴다
  function busy() {
    const a = document.activeElement;
    return document.hidden || syncing || $$("dialog").some((d) => d.open) || document.body.classList.contains("dragging")
      || (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") && a.id !== "q")
      || $$("#page-plan input, #page-plan textarea, #page-home input").some((i) => i.value && i.type !== "date" && i.type !== "checkbox") // 계획의 목표·주요일정 입력, 홈의 새 루틴 입력처럼 페이지에 그대로 있는 입력칸에 쓰다 만 글이 있으면 건너뛴다
      || $$(".pop, .menu").some((p) => !p.hidden) || !!$("#q").value;
  }

  const autoSync = () => { if (!busy() && (!lastSync || Date.now() - lastSync > 4000)) reload(null, { auto: true }); };
  setInterval(autoSync, 20000);
  setInterval(paintSync, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) autoSync(); });
  window.addEventListener("focus", autoSync);
  $("#syncBtn").addEventListener("click", () => reload());

  /* ---------- 알림(마감 D-3) ---------- */

  function renderBell() {
    const groups = state.job ? Job.groups().filter((g) => g.days <= 3) : [];
    const n = groups.reduce((s, g) => s + g.items.length, 0);
    $("#bellDot").hidden = n === 0;
    const pop = $("#bellPop");
    pop.replaceChildren(h("p", { class: "pop-title" }, n ? `마감이 3일 안에 있는 공고 ${n}건` : "임박한 마감이 없어요"),
      ...groups.flatMap((g) => g.items.map((p) => h("a", { class: "pop-row", href: "#/job/ledger", onclick: (e) => { e.preventDefault(); closePops(); Job.jumpTo(p); } },
        h("span", { class: "pop-tag" }, Job.whenWord(g.days)), h("span", null, h("b", null, p.company), h("small", null, `${p.role} · ${p.deadline.time || "시각 미확인"}`))))),
      h("a", { class: "pop-row", href: "#/job/schedule", style: "color:var(--primary-text)", onclick: closePops }, h("span"), h("span", null, "마감 일정 전체 보기")));
  }

  /* ---------- 팝업 ---------- */

  const POPS = [["#themeBtn", "#themeMenu"], ["#bellBtn", "#bellPop"]];
  function closePops(except) {
    for (const [btn, pop] of POPS) if (pop !== except) { $(pop).hidden = true; $(btn).setAttribute("aria-expanded", "false"); }
    if (except !== "#searchPop") $("#searchPop").hidden = true;
  }
  POPS.forEach(([btn, pop]) => {
    $(btn).addEventListener("click", (e) => { e.stopPropagation(); const open = $(pop).hidden; closePops(pop); $(pop).hidden = !open; $(btn).setAttribute("aria-expanded", String(open)); });
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".theme-wrap, .bell-wrap, .gsearch-wrap")) closePops(); });
  $$("[data-theme-set]").forEach((b) => b.addEventListener("click", () => { setTheme(b.dataset.themeSet); closePops(); }));

  /* ---------- 전체 검색 ---------- */

  function results(q) {
    q = q.trim().toLowerCase();
    if (!q) return Focus.commands();  // 비어 있으면 명령 목록을 보여준다
    const hit = (...xs) => xs.join(" ").toLowerCase().includes(q), out = Focus.commands().filter((c) => hit(c.title, c.sub));
    if (state.job) for (const p of Job.postings()) if (p._stage !== Job.DROPPED && hit(p.company, p.role, p.next)) out.push({ tag: "취업", title: p.company, sub: `${p.role} · ${Job.stageLabel(p._stage)}`, go: () => Job.jumpTo(p) });
    // 공부·프로젝트 검색은 화면을 숨기면서 뺐다
    return out.slice(0, 14);
  }

  const input = $("#q"), pop = $("#searchPop");
  function paintSearch() {
    const rs = results(input.value);
    pop.replaceChildren(...(rs.length ? rs.map((r, i) => h("a", { class: `pop-row${r.keys ? " cmd" : ""}${i === 0 ? " active" : ""}`, href: "#", onclick: (e) => { e.preventDefault(); closePops(); input.value = ""; input.blur(); r.go(); } },
      h("span", { class: "pop-tag" }, r.tag), h("span", null, h("b", null, r.title), r.sub ? h("small", null, r.sub) : null), r.keys ? h("kbd", null, r.keys) : null)) : [h("p", { class: "pop-empty" }, "검색 결과가 없습니다")]));
    pop.hidden = false;
  }
  input.addEventListener("input", paintSearch);
  input.addEventListener("focus", paintSearch);
  input.addEventListener("keydown", (e) => {   // 위아래로 고르고 Enter 로 실행
    const rows = $$(".pop-row", pop);
    if (!rows.length || pop.hidden) return;
    const i = rows.findIndex((r) => r.classList.contains("active"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[i]?.classList.remove("active");
      const n = rows[(i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length];
      n.classList.add("active"); n.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); (rows[i] || rows[0]).click(); }
  });

  /* ---------- 사이드바 · 단축키 ---------- */

  function setNav(open) { document.body.classList.toggle("nav-open", open); $("#menuBtn").setAttribute("aria-expanded", String(open)); }
  $("#menuBtn").addEventListener("click", () => setNav(!document.body.classList.contains("nav-open")));
  $("#scrim").addEventListener("click", () => setNav(false));
  $(".sidebar").addEventListener("click", (e) => { if (e.target.closest("button, a")) setNav(false); });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.focus(); input.select(); }
    if (e.key === "Escape") { setNav(false); closePops(); }
  });
  window.addEventListener("hashchange", applyRoute);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintTheme);

  paintTheme();
  reload();

  // 새 버전이 있으면 위에 한 줄로 알린다
  fetch("/api/update").then((r) => r.json()).then((u) => {
    if (!u.version) return;
    const box = $("#update"), link = document.createElement("a");
    link.href = u.url; link.target = "_blank"; link.rel = "noopener"; link.textContent = "받기";
    box.replaceChildren(`새 버전 ${u.version}이 나왔어요 `, link);
    box.hidden = false;
  }).catch(() => {});

  return { reload, renderAll };
})();
