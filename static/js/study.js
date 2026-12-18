"use strict";
/* 공부: 공부/study-archive 의 일지(daily)와 섹션별 토픽 문서를 날짜별 활동으로 모아 보여준다. */

const Study = (() => {
  const S = { week: null, cat: "all", focus: null };  // focus: { type: "part", id } | { type: "proj", name } | null
  const PART_ORDER = ["cs", "coding-test", "backend", "android", "language", "ai", "infra", "velog"];
  const PART_COLOR = { cs: "--c-blue", "coding-test": "--c-red", backend: "--c-green", android: "--c-teal", language: "--c-purple", ai: "--c-yellow", infra: "--c-blue", velog: "--c-green" };
  let studyPrefix = "", studySection = "공부";  // 파트·프로젝트 화면에서 시작한 공부는 항목 앞에 [이름] 을 붙인다. S.week: 보고 있는 주의 월요일(Date)
  let IDX = { byDay: new Map(), topics: [] };

  const data = () => state.study;
  const ok = () => data() && data().exists;
  const catLabel = (id) => ([...(data().categories || []), ...(data().categoryOptions || [])].find((c) => c.id === id) || {}).label || id;

  /* ---------- 날짜별 색인 ---------- */

  function build() {
    const byDay = new Map();
    const slot = (d) => byDay.get(d) || byDay.set(d, { date: d, daily: null, created: [], updated: [] }).get(d);
    if (ok()) {
      data().daily.forEach((x) => { slot(x.date).daily = x; });
      data().topics.forEach((t) => { slot(t.created).created.push(t); if (t.updated !== t.created) slot(t.updated).updated.push(t); });
    }
    IDX = { byDay, topics: ok() ? data().topics : [] };
  }

  function dayInfo(isoDate) {
    const s = IDX.byDay.get(isoDate) || { date: isoDate, daily: null, created: [], updated: [] };
    const items = s.daily ? s.daily.items.length + s.daily.project.length : 0, reading = s.daily ? s.daily.reading.length : 0;
    const docs = s.created.length + s.updated.length;
    // 빈 템플릿(오늘 일지 만들기 직후)은 공부한 날로 세지 않는다: 항목·독서·느낀 점·링크 중 하나라도 적혀 있어야 한다
    const filled = !!s.daily && (items > 0 || reading > 0 || s.daily.project.length > 0 || s.daily.work.length > 0 || s.daily.reflection.length > 0 || s.daily.links.length > 0);
    const active = filled || docs > 0;
    return { ...s, items, reading, docs, score: items + reading + docs, active };
  }

  function level(score) { return score <= 0 ? 0 : score === 1 ? 1 : score <= 3 ? 2 : score <= 7 ? 3 : 4; }

  function streak() {
    let d = startOfDay(state.now), n = 0;
    const todayDone = dayInfo(iso(d)).active;
    if (!todayDone) d = addDays(d, -1); // 오늘 아직 안 했으면 어제까지 이어진 기록을 센다
    while (dayInfo(iso(d)).active) { n++; d = addDays(d, -1); }
    return { n, todayDone };
  }

  function weekDays(monday) {
    return Array.from({ length: 7 }, (_, i) => { const d = addDays(monday, i); return { d, iso: iso(d), ...dayInfo(iso(d)) }; });
  }

  function weekTotals(monday) {
    const days = weekDays(monday);
    return {
      days, items: days.reduce((n, x) => n + x.items, 0), reading: days.reduce((n, x) => n + x.reading, 0),
      docs: days.reduce((n, x) => n + x.docs, 0), activeDays: days.filter((x) => x.active).length,
    };
  }

  /* ---------- 오늘 일지 ---------- */

  // 클릭과 같은 틱에서 빈 탭을 먼저 열어둔다 — await 뒤에 window.open 을 부르면 브라우저가 팝업으로 보고 막아서,
  // 그동안은 파일이 만들어져도 안 열려서 매번 옵시디언에서 직접 찾아야 했다.
  async function openAfter(action) {
    const w = window.open("about:blank", "_blank");
    try {
      const r = await action();
      const d = noteLink(r.ref, "study", r.path);
      if (d.external) { if (w) w.location.href = d.href; else window.open(d.href, "_blank", "noopener"); }
      else { if (w) w.close(); location.href = d.href; }
      return r;
    } catch (err) {
      if (w) w.close();
      throw err;
    }
  }

  async function openToday() {
    try {
      const r = await openAfter(() => api("/api/study/today", { date: todayIso() }));
      if (r.created || r.workCreated) toast(`${[r.created && "공부 일지", r.workCreated && "업무 일지"].filter(Boolean).join("와 ")}를 만들었습니다`);
      await App.reload("study");
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  /* ---------- 새로운 공부 하기: 공부 계획 + 오늘 일지를 한 번에 ---------- */

  const sdlg = $("#studyDialog"), sTask = $("#studyTask"), sPlan = $("#studyPlan"), sDate = $("#studyPlanDate"), sLog = $("#studyLog");
  const sCatPicks = $("#studyCatPicks"), sCat = $("#studyCat");

  const paintStudyCats = () => Plan.paintCatsInto(sCatPicks, sCat);
  sCat.addEventListener("input", paintStudyCats);

  function openNew(opts) {
    studyPrefix = opts && typeof opts.prefix === "string" ? opts.prefix : "";
    studySection = opts && opts.projects ? "프로젝트" : "공부";
    const projNames = opts && opts.projects ? projects().map((p) => p.name) : [];
    if (projNames.length && !studyPrefix) studyPrefix = projNames.find((n) => [].includes(n)) || projNames[0];
    const paintProj = () => {
      $("#studyProjField").hidden = !projNames.length;
      $("#studyProjPicks").replaceChildren(...projNames.map((n) => h("button", { type: "button", class: "cat-pick", "aria-pressed": n === studyPrefix, onclick: () => { studyPrefix = n; paintProj(); paintTitle(); } }, n)));
    };
    const paintTitle = () => { $("#studyTitle").textContent = projNames.length ? `프로젝트하기 · ${studyPrefix}` : studyPrefix ? `공부하기 · ${studyPrefix}` : "공부하기"; };
    paintProj(); paintTitle();
    const planOk = Plan.ok(), logOk = ok();
    if (!planOk && !logOk) { toast("계획 폴더와 공부 아카이브를 모두 찾지 못했습니다", { error: true }); return; }
    sTask.value = "";
    sPlan.checked = planOk; sPlan.disabled = !planOk;
    sDate.value = todayIso(); sDate.disabled = !planOk;
    sCat.value = Plan.lastCat() ?? "공부"; sCat.disabled = !planOk; paintStudyCats();
    sLog.checked = logOk; sLog.disabled = !logOk;
    sdlg.showModal();
    sTask.focus();
  }

  sPlan.addEventListener("change", () => { sDate.disabled = sCat.disabled = !sPlan.checked; });
  $("#studyCancel").addEventListener("click", () => sdlg.close());
  sdlg.addEventListener("click", (e) => { if (e.target === sdlg) sdlg.close(); });
  sTask.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#studyForm").requestSubmit(); } });
  $("#studyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const lines = sTask.value.split("\n").map(cleanLine).filter(Boolean).map((l) => (studyPrefix && !l.startsWith("[") ? `[${studyPrefix}] ${l}` : l));
    if (!lines.length) { sTask.focus(); return; }
    if (!sPlan.checked && !sLog.checked) { toast("공부 계획이나 오늘 일지 중 하나는 골라주세요", { error: true }); return; }
    $("#studySubmit").disabled = true;
    const cat = sPlan.checked ? sCat.value.trim() || "공부" : "";
    try {
      // 프로젝트하기: 할 일마다 파일을 만들지 않고, 이 작업용 노트 하나를 만들어 바로 연다(데일리 프로젝트 칸·계획에도 같이 기록)
      let note = null;
      if (studySection === "프로젝트" && studyPrefix) { try { note = await api("/api/study/project-note", { project: studyPrefix, items: lines, date: todayIso() }); } catch (err) { toast(err.message, { error: true }); } }
      const log = await startNew(lines, { planDate: sPlan.checked ? sDate.value || todayIso() : null, journal: sLog.checked, cat }); sdlg.close();
      if (note) { const l = noteLink(note.ref, "study", note.path); if (l.external) window.open(l.href, "_blank", "noopener"); else location.href = l.href; }
      else if (log) { const l = noteLink(log.ref, "study", log.path); if (l.external) window.open(l.href, "_blank", "noopener"); else location.href = l.href; } }
    finally { $("#studySubmit").disabled = false; }
  });

  async function startNew(lines, { planDate, journal, cat }) {
    const today = todayIso(), section = studySection;
    let plan = null, log = null;
    try {
      if (planDate) plan = await Plan.addTask({ date: planDate, cat, tasks: lines }, { quiet: true });
      if (journal) log = await api("/api/study/log", { date: today, items: lines, section });
    } catch (err) {
      toast(plan ? `공부 계획에는 넣었지만 일지에는 못 넣었습니다: ${err.message}` : err.message, { error: true });
      await App.reload();
      return null;
    }
    if (plan && cat) Plan.saveCat(cat);
    await App.reload();
    const where = [plan && `${mdw(parseDate(planDate))} 공부 계획(${cat})`, log && (section === "프로젝트" ? "오늘 일지의 프로젝트 칸" : "오늘 일지")].filter(Boolean).join("과 ");
    toast(`${lines.length > 1 ? `${lines.length}개를` : `“${lines[0]}”을(를)`} ${where}에 넣었습니다`, {
      actions: [
        plan && { label: "계획으로 이동", onclick: () => Plan.jumpToDay(planDate) },
        log && { label: "일지 열기", onclick: () => { const l = noteLink(log.ref, "study", log.path); l.external ? window.open(l.href, "_blank", "noopener") : (location.href = l.href); } },
      ].filter(Boolean),
      undo: async () => {
        try {
          if (plan) for (const task of lines) await api("/api/plan/remove", { path: plan.path, day: WEEKDAY[parseDate(planDate).getDay()], cat, task, done: false });
          if (log) await api("/api/study/log/remove", { date: today, items: lines, section: section });
        } catch (err) { toast(err.message, { error: true }); }
        await App.reload();
      },
    });
    return log;
  }

  /* ---------- 새 정리 문서 만들기: 카테고리별로 topic 문서를 만든다 ---------- */

  const tdlg = $("#topicDialog"), tCatPicks = $("#topicCatPicks"), tName = $("#topicName");
  let topicCat = "";

  function paintTopicCats() {
    const opts = ok() ? (data().categoryOptions || []) : [];
    tCatPicks.replaceChildren(...opts.map((c) =>
      h("button", { type: "button", class: "cat-pick", "aria-pressed": c.id === topicCat, onclick: () => { topicCat = c.id; paintTopicCats(); } }, c.label)));
  }

  function openNewTopic(catId) {
    if (!ok()) { toast("공부 아카이브를 찾지 못했습니다", { error: true }); return; }
    tName.value = "";
    const opts = data().categoryOptions || [];
    topicCat = typeof catId === "string" && opts.some((c) => c.id === catId) ? catId : opts[0] ? opts[0].id : "";
    paintTopicCats();
    tdlg.showModal();
    tName.focus();
  }

  $("#topicCancel").addEventListener("click", () => tdlg.close());
  tdlg.addEventListener("click", (e) => { if (e.target === tdlg) tdlg.close(); });
  $("#topicForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = tName.value.trim();
    if (!title) { tName.focus(); return; }
    if (!topicCat) { toast("카테고리를 골라주세요", { error: true }); return; }
    $("#topicSubmit").disabled = true;
    try {
      const r = await openAfter(() => api("/api/study/topic", { category: topicCat, title }));
      toast(r.created ? `‘${title}’ 문서를 만들었습니다` : "이미 있는 문서라 그대로 열었습니다");
      await App.reload("study");
      tdlg.close();
    } catch (err) {
      toast(err.message, { error: true });
    } finally {
      $("#topicSubmit").disabled = false;
    }
  });

  const hasTodayNote = () => !!IDX.byDay.get(todayIso())?.daily;

  function renderStreakCard() {
    const box = $("#streakCard");
    if (!ok()) { box.hidden = true; return; }
    const { n, todayDone } = streak();
    box.hidden = false;
    box.replaceChildren(
      h("div", { class: "pro-badge", "aria-hidden": "true" }, "🔥"),
      h("b", null, n ? `연속 공부 ${n}일` : "오늘 시작해요"),
      h("small", null, todayDone ? "오늘 기록 완료!" : n ? "오늘 기록하면 이어져요" : "오늘 일지를 남겨보세요"),
      h("button", { type: "button", onclick: openToday }, hasTodayNote() ? "오늘 일지 열기" : "오늘 일지 만들기"));
  }

  /* ---------- 부품 ---------- */

  function docChip(t) {
    const link = noteLink(t.ref, "study", t.path || t.title);
    return h("a", { class: "doc-chip", href: link.href, title: `${link.title} · ${t.title}`, target: link.external ? "_blank" : null, rel: link.external ? "noopener" : null },
      t.category && h("em", null, catLabel(t.category)), h("span", null, t.title));
  }

  function dayLog(x) {
    const isToday = x.iso === todayIso();
    const list = h("ul", { class: "sd-items" });
    if (x.daily) {
      x.daily.items.slice(0, 8).forEach((t) => list.append(h("li", null, t)));
      if (x.daily.items.length > 8) list.append(h("li", { class: "sd-note" }, `… 외 ${x.daily.items.length - 8}개`));
      x.daily.reading.forEach((t) => list.append(h("li", { class: "read" }, h("span", { class: "cat-tag" }, "독서"), " ", t)));
    }
    const docs = [...(x.daily ? x.daily.links : []).map((l) => ({ ...l, path: l.title })), ...x.created, ...x.updated].filter((t, i, a) => a.findIndex((u) => u.title === t.title) === i);
    const empty = !x.daily && !docs.length;
    return h("div", { class: `study-day${isToday ? " today" : ""}` },
      h("div", { class: "sd-date" }, h("b", null, mdw(x.d)), h("small", null, isToday ? "오늘" : x.daily ? (x.daily.freeform ? `자유 형식 · ${x.daily.lines}줄` : "일지") : "")),
      h("div", null,
        empty ? h("p", { class: "sd-empty" }, "기록 없음") : null,
        x.daily && !x.daily.items.length && !x.daily.reading.length ? h("p", { class: "sd-empty" }, "일지는 있지만 적힌 항목이 없습니다") : list,
        docs.length ? h("div", { class: "sd-meta" }, docs.map(docChip)) : null,
        x.daily && x.daily.reflection.length ? h("p", { class: "sd-note" }, `느낀 점 · ${x.daily.reflection[0]}`) : null));
  }

  /* ---------- 파트별(CS·코테 …) · 프로젝트별 ---------- */

  const tagOf = (text) => { const m = /^\[([^\]]+)\]/.exec(text || ""); return m ? m[1] : ""; };

  // 계획의 공부 항목 중 이 이름(파트 라벨 또는 프로젝트명)이 붙은 것: "[CS] 네트워크 3계층" 처럼 앞에 붙이거나 이름이 들어 있으면 해당
  function plannedFor(name, { loose = false } = {}) {
    if (!Plan.ok()) return [];
    return Plan.tasks().filter((t) => !t.auto && t.cat === "공부" && (tagOf(t.task) === name || (loose && t.task.includes(name))));
  }

  function parts() {
    if (!ok()) return [];
    const from = iso(mondayOf(state.now));
    return PART_ORDER.map((id) => {
      const docs = data().topics.filter((t) => t.category === id);
      const label = catLabel(id), todo = plannedFor(label).filter((t) => !t.done);
      return {
        id, label, docs, count: docs.length, color: PART_COLOR[id] || "--c-blue", open: todo.length,
        week: docs.filter((t) => t.created >= from || t.updated >= from).length,
        last: docs.reduce((m, t) => (t.updated > m ? t.updated : m), ""),
      };
    });
  }

  function projects() {
    if (!ok() || !state.portfolio || !state.portfolio.exists) return [];
    const from = iso(mondayOf(state.now));
    return state.portfolio.projects.map((p) => {
      const docs = data().topics.filter((t) => t.title.includes(p.name));
      const logs = data().daily.filter((d) => d.items.some((i) => i.includes(p.name))).sort((a, b) => b.date.localeCompare(a.date));
      const todo = plannedFor(p.name, { loose: true }).filter((t) => !t.done);
      return {
        name: p.name, service: p.service, p, docs, logs, open: todo.length, deep: p.confirmed.length,
        week: docs.filter((t) => t.created >= from || t.updated >= from).length + logs.filter((d) => d.date >= from).length,
        last: [...docs.map((t) => t.updated), ...logs.map((d) => d.date)].reduce((m, x) => (x > m ? x : m), ""),
      };
    }).filter((x) => x.deep || x.docs.length || x.logs.length);
  }

  const shortDate = (d) => (d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : "");

  // 파트 폴더를 옵시디언에서 연다: README.md 가 있으면 그 노트, 없으면 그 폴더 경로로 검색
  function partHref(id) {
    const f = data().folder;
    if (!f) return null;
    if ((data().readmes || []).includes(id)) return `obsidian://open?vault=${encodeURIComponent(f.vault)}&file=${encodeURIComponent(`${f.dir}/${id}/README`)}`;
    return `obsidian://search?vault=${encodeURIComponent(f.vault)}&query=${encodeURIComponent(`path:"${f.dir}/${id}"`)}`;
  }

  function partTile(x) {
    const href = partHref(x.id);
    return h(href ? "a" : "button", href ? { class: "part-tile", href, style: `--c:var(${x.color})`, title: "옵시디언에서 폴더 열기" } : { type: "button", class: "part-tile", onclick: () => focusPart(x.id) },
      h("span", { class: "pt-head" }, h("i", { class: "pt-dot" }), h("b", null, x.label)),
      h("small", null, x.count ? `문서 ${x.count}개${x.week ? ` · 이번 주 +${x.week}` : ""}` : "문서 없음"),
      x.open ? h("small", { class: "pt-open" }, `남은 계획 ${x.open}개`) : null);
  }

  function projectTile(x) {
    const l = x.p.readme ? noteLink(x.p.readme.ref, "job", x.p.readme.path) : null;
    return h(l ? "a" : "button", l ? { class: "part-tile proj", href: l.href, title: "옵시디언에서 프로젝트 열기" } : { type: "button", class: "part-tile proj", onclick: () => focusProject(x.name) },
      h("span", { class: "pt-head" }, h("i", { class: "pt-dot", style: "background:var(--c-purple)" }), h("b", null, x.name)),
      h("small", null, `딥다이브 ${x.deep}${x.docs.length ? ` · 공부 ${x.docs.length}` : ""}`),
      x.open ? h("small", { class: "pt-open" }, `남은 계획 ${x.open}개`) : null);
  }

  function focusTo(f) {
    S.focus = f;
    render();
    if (location.hash !== "#/study") location.hash = "#/study"; else window.scrollTo({ top: 0, behavior: "auto" });
  }
  const focusPart = (id) => focusTo({ type: "part", id });
  const focusProject = (name) => focusTo({ type: "proj", name });

  const docRow = (t, tagText) => {
    const l = noteLink(t.ref, "study", t.path);
    return h("a", { class: "topic-row", href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null },
      h("span", { class: "cat-tag study" }, tagText), h("span", null, t.title), h("small", null, t.updated !== t.created ? `${t.updated} 수정` : t.created));
  };

  function planList(list, empty) {
    return list.length ? h("div", { class: "today-list" }, list.map((t) => Plan.taskRow(t, { showDate: true }))) : h("p", { class: "day-empty", style: "padding:10px var(--pad)" }, empty);
  }

  function backBtn() {
    return h("button", { type: "button", class: "btn", onclick: () => { S.focus = null; render(); window.scrollTo({ top: 0, behavior: "auto" }); } }, icon("chev-l"), "전체 보기");
  }

  function logList(days, nameForHighlight) {
    return days.length ? h("div", null, days.slice(0, 8).map((d) => h("div", { class: "study-day" },
      h("div", { class: "sd-date" }, h("b", null, mdw(parseDate(d.date)))),
      h("ul", { class: "sd-items" }, d.items.slice(0, 6).map((t) => h("li", { class: nameForHighlight && t.includes(nameForHighlight) ? "hl" : null }, t)))))) : h("p", { class: "day-empty", style: "padding:10px var(--pad)" }, "아직 일지에 적힌 기록이 없어요");
  }

  function focusView() {
    const f = S.focus;
    if (!f) return null;
    if (f.type === "part") {
      const x = parts().find((p) => p.id === f.id);
      if (!x) return null;
      const bySub = new Map();
      x.docs.slice().sort((a, b) => (b.updated + b.created).localeCompare(a.updated + a.created)).forEach((t) => { const k = t.sub || "(바로 아래)"; (bySub.get(k) || bySub.set(k, []).get(k)).push(t); });
      const days = data().daily.filter((d) => d.links.some((l) => l.category === x.id)).sort((a, b) => b.date.localeCompare(a.date));
      const head = h("section", { class: "card summary focus-head" },
        h("div", { class: "summary-head" }, h("div", null, h("h2", null, `${x.label} 공부`), h("p", { class: "card-sub" }, `정리 문서 ${x.count}개${x.week ? ` · 이번 주 ${x.week}개` : ""}${x.last ? ` · 최근 ${x.last}` : ""}`)),
          h("div", { class: "summary-actions" }, backBtn(),
            h("button", { type: "button", class: "btn", onclick: () => openNewTopic(x.id) }, icon("plus"), `${x.label} 정리 문서`),
            h("button", { type: "button", class: "btn btn-primary", onclick: () => openNew({ prefix: x.label }) }, icon("plus"), `${x.label} 공부 시작`))));
      const docs = h("div", null, [...bySub].map(([sub, list]) => h("div", null,
        h("p", { class: "today-group", style: "padding-top:12px" }, `${sub} · ${list.length}`), list.map((t) => docRow(t, sub === "(바로 아래)" ? x.label : sub)))));
      return [head,
        h("div", { class: "grid grid-3-2" },
          card("정리 문서", "폴더별 · 최근 수정순", x.count ? docs : h("p", { class: "empty-note" }, "아직 정리한 문서가 없어요. ‘정리 문서’ 버튼으로 첫 문서를 만들어보세요.")),
          h("div", null,
            card("남은 공부 계획", `계획에서 [${x.label}] 로 시작하는 항목`, planList(plannedFor(x.label).filter((t) => !t.done), `‘${x.label} 공부 시작’으로 계획을 넣어보세요`)),
            h("div", { style: "height:var(--gap,16px)" }),
            card("이 파트 최근 일지", "일지 링크가 이 파트 문서를 가리킨 날", logList(days)))),
      ];
    }
    const x = projects().find((p) => p.name === f.name);
    if (!x) return null;
    const head = h("section", { class: "card summary focus-head" },
      h("div", { class: "summary-head" }, h("div", null, h("h2", null, `${x.name} 공부`), h("p", { class: "card-sub" }, [x.service, `딥다이브 ${x.deep} · 공부 문서 ${x.docs.length} · 일지 ${x.logs.length}`].filter(Boolean).join(" · "))),
        h("div", { class: "summary-actions" }, backBtn(),
          h("button", { type: "button", class: "btn", onclick: () => Portfolio.jumpTo(x.p) }, icon("briefcase"), "포트폴리오에서 보기"),
          h("button", { type: "button", class: "btn btn-primary", onclick: () => openNew({ prefix: x.name }) }, icon("plus"), `${x.name} 공부 시작`))));
    const deep = h("div", { class: "pf-deep-grid", style: "padding:4px var(--pad) var(--pad)" }, x.p.confirmed.map((c) => {
      const l = noteLink(c.ref, "job", c.path);
      return h("a", { class: "pf-deep", href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null },
        c.num && h("span", { class: "pf-deep-num" }, c.num), h("span", { class: "pf-deep-body" }, h("b", null, c.title), c.summary ? h("small", null, c.summary) : null));
    }));
    return [head,
      h("div", { class: "grid grid-3-2" },
        h("div", null,
          card("딥다이브", "확정본 · 눌러서 옵시디언으로 열기", x.deep ? deep : h("p", { class: "empty-note" }, "아직 확정본 문서가 없어요")),
          h("div", { style: "height:var(--gap,16px)" }),
          card("공부 문서", `제목에 ‘${x.name}’ 이 들어간 정리 문서`, x.docs.length ? h("div", null, x.docs.sort((a, b) => b.updated.localeCompare(a.updated)).map((t) => docRow(t, catLabel(t.category)))) : h("p", { class: "empty-note" }, "아직 없어요"))),
        h("div", null,
          card("남은 공부 계획", `계획에서 [${x.name}] 로 시작하거나 이름이 들어간 항목`, planList(plannedFor(x.name, { loose: true }).filter((t) => !t.done), `‘${x.name} 공부 시작’으로 계획을 넣어보세요`)),
          h("div", { style: "height:var(--gap,16px)" }),
          card("최근 일지", `일지 항목에 ‘${x.name}’ 이 들어간 날`, logList(x.logs, x.name)))),
    ];
  }

  /* ---------- 화면 ---------- */

  function render() {
    build();
    renderStreakCard();
    const page = $("#page-study");
    if (!ok()) {
      page.replaceChildren(card("공부", "공부 아카이브를 찾지 못했습니다", h("div", { class: "note-empty" },
        `옵시디언 볼트 안의 공부/study-archive 폴더를 읽습니다. ${data() && data().dir ? `찾은 위치: ${data().dir}` : "폴더가 없거나 서버가 볼트를 찾지 못했습니다."}`, h("br"),
        h("code", null, "python3 04_tools/dashboard/serve.py --study-dir 폴더경로"))));
      return;
    }
    if (!S.week) S.week = mondayOf(state.now);
    const mon = S.week, wk = weekTotals(mon), thisMon = mondayOf(state.now), isThisWeek = iso(mon) === iso(thisMon);
    const st = streak(), totalDocs = data().topics.length;
    const past = wk.days.filter((x) => x.d <= state.now);

    // 요약 타일
    const summary = h("section", { class: "card summary", id: "studySummary" },
      h("div", { class: "summary-head" }, h("div", null, h("h2", null, "공부"), h("p", { class: "card-sub" }, `일지 ${data().daily.length}개 · 정리 문서 ${totalDocs}개`)),
        h("div", { class: "summary-actions" },
          noteA(vaultRef("README"), "study", "README.md", { class: "btn" }, h("img", { src: "/assets/export.svg", alt: "" }), "아카이브 열기"),
          h("button", { type: "button", class: "btn", onclick: openToday }, hasTodayNote() ? "오늘 일지 열기" : "오늘 일지 만들기"),
          h("button", { type: "button", class: "btn", onclick: openNewTopic }, icon("plus"), "새 정리 문서 만들기"),
          h("button", { type: "button", class: "btn btn-primary", onclick: openNew }, icon("plus"), "새로운 공부 하기"))),
      h("div", { class: "tiles" },
        tile({ color: "pink", value: st.n, unit: "일", label: "연속 공부", delta: st.todayDone ? "오늘 기록 완료" : st.n ? "오늘 기록하면 이어져요" : "오늘 시작해보세요" }),
        tile({ color: "orange", value: wk.activeDays, unit: "일", label: "이번 주 공부한 날", delta: `${mdw(thisMon)} 주 · 7일 중` }),
        tile({ color: "green", value: wk.docs, unit: "개", label: "이번 주 정리 문서", delta: wk.reading ? `읽은 책 기록 ${wk.reading}건` : "새로 쓰거나 고친 문서" }),
        tile({ color: "purple", value: totalDocs, unit: "개", label: "전체 정리 문서", delta: `${(data().categories || []).length}개 섹션` })));

    // 주간 기록
    const chart = barChart({
      labels: WEEKDAY_MON, height: 240, label: `${mdw(mon)} 주의 요일별 기록`,
      series: [{ name: "일지 항목", color: "var(--c-blue)", values: wk.days.map((x) => x.items) }, { name: "정리 문서", color: "var(--c-green)", values: wk.days.map((x) => x.docs) }],
    });
    const nav = h("div", { class: "week-nav" },
      h("button", { type: "button", class: "icon-btn", "aria-label": "이전 주", onclick: () => { S.week = addDays(S.week, -7); render(); } }, icon("chev-l")),
      h("span", { class: "label" }, isThisWeek ? `이번 주 ${md(mon)}~${md(addDays(mon, 6))}` : `${md(mon)}~${md(addDays(mon, 6))}`),
      h("button", { type: "button", class: "icon-btn", "aria-label": "다음 주", onclick: () => { S.week = addDays(S.week, 7); render(); } }, icon("chev-r")),
      !isThisWeek && h("button", { type: "button", class: "btn btn-sm-fill", onclick: () => { S.week = thisMon; render(); } }, "이번 주"));
    const weekly = card("주간 기록", "일지에 적은 항목과 그날 정리한 문서", h("div", { class: "card-b" }, chart), { actions: nav });
    const cats = data().categories || [], maxC = Math.max(1, ...cats.map((c) => c.count));
    const created = (t, m) => t.created >= iso(m) && t.created <= iso(addDays(m, 6));
    const catCard = card("섹션별 정리 문서", "폴더(섹션)마다 쌓인 문서 수", h("div", { class: "card-b" }, h("div", { class: "cat-list" }, cats.map((c) => {
      const week = data().topics.filter((t) => t.category === c.id && created(t, mon)).length;
      return h("div", { class: "cat-row" }, h("span", null, c.label), h("div", { class: "bar-track" }, h("div", { class: "bar-fill", style: `width:${(c.count / maxC) * 100}%;--c:var(--primary)` })), h("small", null, week ? `${c.count} (+${week})` : c.count));
    }), h("p", { class: "hint" }, "괄호는 보고 있는 주에 새로 만든 문서 수입니다."))));

    const log = card(isThisWeek ? "이번 주 뭐 했나" : `${md(mon)} 주 뭐 했나`, "날짜별 기록 · 일지의 항목과 그날 만들거나 고친 문서",
      h("div", null, past.length ? past.slice().reverse().map(dayLog) : h("p", { class: "empty-note" }, "아직 시작되지 않은 주입니다.")));

    // 잔디 달력
    const weeks = 26, start = addDays(thisMon, -(weeks - 1) * 7), cells = [];
    for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
      const day = addDays(start, w * 7 + d), i = iso(day), info = dayInfo(i), future = day > state.now;
      cells.push(h("i", { class: [`l${level(info.score)}`, future && "future", i === todayIso() && "today"].filter(Boolean).join(" "), title: `${mdw(day)} · ${future ? "" : info.score ? `일지 ${info.items}, 문서 ${info.docs}${info.reading ? `, 독서 ${info.reading}` : ""}` : "기록 없음"}` }));
    }
    const heat = card("공부 달력", `최근 ${weeks}주 · 진할수록 그날 기록이 많습니다`, h("div", { class: "card-b" },
      h("div", { class: "hm-wrap" }, h("div", { class: "hm", role: "img", "aria-label": "최근 26주 공부 기록 달력" }, cells)),
      h("div", { class: "hm-legend" }, "적음", ...[0, 1, 2, 3, 4].map((l) => h("i", { class: l ? `l${l}` : "", style: "display:inline-block" })), "많음")));

    // 최근 문서
    const filterCats = [{ id: "all", label: "전체", count: data().topics.length }, ...cats];
    const recent = data().topics.filter((t) => S.cat === "all" || t.category === S.cat).sort((a, b) => (b.updated + b.created).localeCompare(a.updated + a.created)).slice(0, 14);
    const docsCard = card("최근 정리 문서", "섹션별로 최근에 만들거나 고친 순서", h("div", null,
      h("div", { class: "toolbar" }, h("div", { class: "filters" }, filterCats.map((c) => h("button", { type: "button", class: "chip", "aria-pressed": S.cat === c.id, onclick: () => { S.cat = c.id; render(); } }, c.label, h("b", null, c.count))))),
      h("div", null, recent.map((t) => { const l = noteLink(t.ref, "study", t.path);
        return h("a", { class: "topic-row", href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null },
          h("span", { class: "cat-tag study" }, catLabel(t.category)), h("span", null, t.title), h("small", null, t.updated !== t.created ? `${t.updated} 수정` : t.created)); }))));

    // 순서: 요약 → 이번 주 뭐 했나(날짜별 기록) → 주간 기록 차트·섹션별 → 공부 달력 → 최근 문서
    const focus = focusView();
    if (S.focus && !focus) S.focus = null; // 읽어온 데이터에서 사라진 파트·프로젝트면 전체 보기로
    page.replaceChildren(...(focus ? [...focus, h("p", { class: "section-label" }, "공부 전체")] : []), summary,
      log,
      h("div", { class: "grid grid-3-2" }, weekly, catCard),
      heat, docsCard);
  }

  const vaultRef = (name) => (data() && data().daily[0] && data().daily[0].ref
    ? { vault: data().daily[0].ref.vault, file: data().daily[0].ref.file.replace(/daily\/.*$/, name) } : null);

  Pages.study = { render, show: () => {} };

  return { parts, projects, partTile, projectTile, focusPart, focusProject, plannedFor, streak, dayInfo, weekTotals, weekDays, level, build, ok, renderStreakCard, openToday, openNew, openNewTopic, openAfter, catLabel, docChip, index: () => IDX };
})();
