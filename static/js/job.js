"use strict";
/* 취준: 대시보드.md 의 공고·마감·전형 일정. 다른 화면이 쓸 수 있게 Job 으로 일부를 내보낸다. */

const Job = (() => {
  const STAGES = [
    { id: "todo", label: "착수 전", color: "var(--st-todo)" },
    { id: "drafting", label: "진행 중", color: "var(--st-drafting)" },
    { id: "submitted", label: "제출 완료", color: "var(--st-submitted)" },
    { id: "passed", label: "합격", color: "var(--st-passed, #0f766e)" },
    { id: "lapsed", label: "마감 지남", color: "var(--st-lapsed)" },
    { id: "skipped", label: "미지원", color: "var(--st-skipped)" },
    { id: "rejected", label: "탈락", color: "var(--st-rejected)" },
  ];
  // "dropped"(지원 제외)는 STAGES에 넣지 않는다. 통계·목록에서 빠지고 “제외됨” 필터에서만 보인다.
  const DROPPED = "dropped";
  const GROUPS = [
    { id: "active", label: "지원 가능", stages: ["todo", "drafting"] },
    { id: "lapsed", label: "마감 지남 · 확인 필요", stages: ["lapsed"], note: "마감일이 지났는데 제출 기록이 없습니다. 각 행의 ‘처리’ 버튼으로 제출 완료 또는 안 함으로 정리하세요." },
    { id: "done", label: "제출 · 결과", stages: ["submitted", "passed", "rejected"] },
  ];
  const FILTER_STAGES = { active: ["todo", "drafting"], prep: ["todo", "drafting"], result: ["passed", "rejected"] }; // 필터 값: all | active | prep | result | 단계 id | dropped

  const S = { filter: "all", range: "all", undoable: new Set(), tab: localStorage.getItem("jobTab") || "now", view: localStorage.getItem("boardView") || "board" }; // 칸반이 기본. 예전 선택(ledgerView)은 따르지 않는다
  const data = () => state.job;

  /* ---------- 계산 ---------- */

  function deadlineEnd(p) {
    const dl = p.deadline;
    if (dl.kind !== "fixed") return null;
    const d = parseDate(dl.date);
    if (dl.time) { const [H, M] = dl.time.split(":").map(Number); d.setHours(H, M, 0, 0); }
    else d.setHours(23, 59, 59, 0);
    return d;
  }

  function stageOf(p) {
    if (p.submitState === "passed") return "passed";
    if (p.submitState === "rejected") return "rejected";
    if (p.submitState === "dropped") return DROPPED;
    if (p.submitState === "submitted") return "submitted";
    if (p.submitState === "skipped") return DROPPED; // 지원 안 함도 지원 제외와 똑같이 숨긴다
    const end = deadlineEnd(p);
    if ((end && end < state.now) || /마감/.test(p.submit)) return "lapsed";
    return p.essayLevel >= 1 ? "drafting" : "todo";
  }

  function urgency(days) {
    if (days <= 1) return { cls: "now", color: "var(--u-now)" };
    if (days <= 3) return { cls: "soon", color: "var(--u-soon)" };
    return { cls: "later", color: "var(--u-later)" };
  }

  const whenWord = (days) => (days === 0 ? "오늘" : days === 1 ? "내일" : `D-${days}`);

  function remaining(ms) {
    const mins = Math.max(0, Math.floor(ms / 60000));
    const d = Math.floor(mins / 1440), hr = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return `${d}일 ${hr}시간`;
    return hr > 0 ? `${hr}시간 ${m}분` : `${m}분`;
  }

  const prepare = () => { for (const p of data().postings) p._stage = stageOf(p); };
  const posts = () => (data() ? data().postings : []);
  const inFilter = (p) => p._stage !== DROPPED && (S.filter === "all" || (FILTER_STAGES[S.filter] || [S.filter]).includes(p._stage));

  function upcomingGroups() {
    const by = new Map();
    for (const p of posts()) {
      if (p._stage !== "todo" && p._stage !== "drafting") continue;
      const end = deadlineEnd(p);
      if (!end || end < state.now) continue;
      (by.get(p.deadline.date) || by.set(p.deadline.date, []).get(p.deadline.date)).push(p);
    }
    return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, items]) => {
      const d = parseDate(date);
      items.sort((x, y) => deadlineEnd(x) - deadlineEnd(y));
      return { date: d, days: dayDiff(d, state.now), items };
    });
  }

  function docRef(rel) {
    const ob = data() && data().obsidian;
    return ob ? { vault: ob.vault, file: ob.base + rel.replace(/\.md$/, "") } : null;
  }
  const docLink = (rel) => noteLink(docRef(rel), "job", rel);

  function applyDocLinks() {
    $$("[data-doc]").forEach((a) => {
      const d = docLink(a.dataset.doc);
      a.href = d.href;
      a.title = d.title;
      if (d.external) { a.target = "_blank"; a.rel = "noopener"; } else { a.removeAttribute("target"); a.removeAttribute("rel"); }
    });
  }

  /* ---------- 요약 타일 · 눈금자 ---------- */

  function renderHeader(groups) {
    const d = data();
    $("#pageSub").textContent = `${mdw(state.now)} 기준${d.focus ? ` · ${d.focus}` : ""}`;
  }

  function renderStats(groups) {
    const c = (id) => posts().filter((p) => p._stage === id).length;
    const urgent = groups.filter((g) => g.days <= 3).reduce((n, g) => n + g.items.length, 0);
    const soonest = groups[0] && groups[0].items[0];
    const active = c("todo") + c("drafting");
    $("#stats").replaceChildren(
      tile({
        color: "pink", value: urgent, unit: "건", label: "마감 D-3 이내",
        delta: soonest && groups[0].days <= 3 ? `가장 빠른 마감 ${remaining(deadlineEnd(soonest) - state.now)} 뒤` : "임박한 마감이 없습니다",
        onclick: () => go("schedule"),
      }),
      tile({ color: "orange", value: active, unit: "건", label: "지원 가능", delta: `착수 전 ${c("todo")}건, 진행 중 ${c("drafting")}건`, onclick: () => filterAndGo("active") }),
      tile({ color: "green", value: c("submitted"), unit: "건", label: "제출 완료", delta: c("rejected") ? `서류탈락 ${c("rejected")}건 별도` : "결과 대기 중", onclick: () => filterAndGo("submitted") }),
      tile({ color: "purple", value: c("lapsed"), unit: "건", label: "제출 여부 확인 필요", delta: c("lapsed") ? "마감이 지났고 제출 기록이 없음" : "확인할 공고가 없습니다", onclick: () => filterAndGo("lapsed") }));
  }

  function renderSchedule(groups) {
    const sub = $("#scheduleSub"), wrap = $("#rulerWrap"), empty = $("#scheduleEmpty"), hint = $("#rangeHint");
    hint.hidden = true;
    empty.hidden = true;
    if (!groups.length && !undatedPosts().length) {
      sub.textContent = "예정된 마감이 없습니다";
      wrap.hidden = true;
      empty.hidden = false;
      empty.textContent = posts().length ? "상시채용과 마감 지난 공고는 목록에 있어요" : "공고를 넣으면 마감일이 여기에 보여요";
      return;
    }
    if (!groups.length) { sub.textContent = ""; wrap.hidden = false; renderAgenda([]); return; }
    const first = groups[0];
    const when = first.days <= 1 ? whenWord(first.days) : `${first.date.getMonth() + 1}월 ${first.date.getDate()}일(${WEEKDAY[first.date.getDay()]})`;
    const soonest = first.items[0];
    const bits = [h("b", null, `${first.items.length}건이 ${when} 마감`)];
    if (first.days <= 1) {
      const end = deadlineEnd(soonest);
      bits.push(`. 가장 먼저 닫히는 곳은 ${soonest.company} ${soonest.deadline.time || "23:59"}${soonest.deadline.time ? "" : "(시각 미확인)"}, ${remaining(end - state.now)} 남았습니다.`);
    }
    sub.replaceChildren(...bits);

    const limit = S.range === "all" ? Infinity : Number(S.range);
    const visible = groups.filter((g) => g.days < limit);
    const hiddenGroups = groups.filter((g) => g.days >= limit);
    if (hiddenGroups.length) {
      const n = hiddenGroups.reduce((s, g) => s + g.items.length, 0);
      hint.hidden = false;
      hint.textContent = `표시 범위 밖에 마감 ${n}건이 더 있습니다. 가장 가까운 것은 ${mdw(hiddenGroups[0].date)}입니다. “전체”로 바꾸면 모두 볼 수 있습니다.`;
    }
    wrap.hidden = visible.length === 0;
    if (!visible.length) {
      empty.hidden = false;
      empty.textContent = "선택한 범위 안에는 마감이 없습니다.";
      return;
    }
    renderAgenda(visible);
  }

  const undatedPosts = () => posts().filter((p) => (p._stage === "todo" || p._stage === "drafting") && !deadlineEnd(p));
  const agendaItem = (p, meta, chip) => h("li", null, h("button", { type: "button", class: "ag-item", "data-id": p.id, onclick: () => Focus.select(p, true) },
    h("span", { class: "ag-who" }, h("b", null, p.company), h("small", null, p.role || "직무 미정")),
    h("span", { class: "ag-meta" }, ...meta.map((m) => h("small", null, m))), chip));

  /* 마감 일정: 주 단위로 묶은 날짜순 목록 */
  function renderAgenda(groups) {
    const today0 = startOfDay(state.now);
    const monday = addDays(today0, -((today0.getDay() + 6) % 7));
    const weekOf = (d) => Math.floor(dayDiff(d, monday) / 7);
    const weekName = (n) => (n === 0 ? "이번 주" : n === 1 ? "다음 주" : "그 뒤");
    const weeks = new Map();
    for (const g of groups) {
      const name = weekName(weekOf(g.date));
      (weeks.get(name) || weeks.set(name, []).get(name)).push(g);
    }
    $("#cols").replaceChildren(...[...weeks].map(([name, list]) => h("section", { class: "ag-week" },
      h("h3", null, name, h("small", null, `${list.reduce((n, g) => n + g.items.length, 0)}건`)),
      ...list.map((g) => h("div", { class: `ag-day${g.days === 0 ? " today" : ""}` },
        h("div", { class: "ag-date" }, h("b", null, `${g.date.getMonth() + 1}.${g.date.getDate()}`), h("small", null, `${WEEKDAY[g.date.getDay()]}요일`)),
        h("ul", null, ...g.items.map((p) => agendaItem(p, [`${p.deadline.time || "시각 미확인"}까지`, p.essay ? `자소서 ${p.essay}` : "자소서 확인 필요"],
          h("span", { class: `dchip ${urgency(g.days).cls}` }, g.days === 0 ? "오늘" : `D-${g.days}`)))))))));
    const rest = undatedPosts();
    if (!weeks.size && rest.length) $("#cols").append(h("p", { class: "empty-note" }, "다가오는 마감이 없어요"));
    if (rest.length) $("#cols").append(h("section", { class: "ag-week" }, h("h3", null, "날짜 없음", h("small", null, `${rest.length}건`)),
      h("div", { class: "ag-day" }, h("div", { class: "ag-date" }), h("ul", null, ...rest.map((p) => agendaItem(p, [], h("span", { class: "dchip" }, p.deadline.kind === "rolling" ? "상시" : "미정")))))));
  }


  /* ---------- 지금 할 일 · 단계 · 진행률 ---------- */

  // 지금 할 일: 날짜 | 회사 · 직무 / 할 일 / 상세 | 상태. 다가오는 것 → 기한 없음 순, 지난 것·완료는 접어 둔다.
  function todoRow(t) {
    const today = startOfDay(state.now);
    const d = t.date ? parseDate(t.date) : null;
    const days = d ? Math.round((d - today) / 864e5) : null;
    const chip = t.done ? ["완료", "done"] : d == null ? ["기한 없음", "none"] : days < 0 ? ["지남", "past"] : days === 0 ? ["오늘", "now"] : [`D-${days}`, days <= 3 ? "soon" : "later"];
    const detail = t.detail ? h("p", { class: "td-detail", title: "눌러서 펼치기", onclick: (e) => e.currentTarget.classList.toggle("open") }, t.detail) : null;
    return h("li", { class: `td${t.done ? " done" : ""}` },
      h("div", { class: "td-date" }, d ? [h("b", null, `${d.getMonth() + 1}/${d.getDate()}`), h("small", null, `${"일월화수목금토"[d.getDay()]}${t.time ? ` ${t.time}` : ""}`)] : h("small", null, "—")),
      h("div", { class: "td-main" },
        t.company ? h("p", { class: "td-who" }, h("button", { type: "button", class: "who-open", title: "공고 상세 보기", onclick: () => Detail.open(posts().find((p) => p.id === t.postId)) }, t.company), t.role ? h("span", null, t.role) : null) : null,
        h("p", { class: "td-what" }, t.done ? [h("span", { class: "sr" }, "완료: "), t.action] : t.action),
        detail),
      h("div", { class: "td-side" }, h("span", { class: `td-chip ${chip[1]}` }, chip[0]), t.official ? h("small", null, `공식 마감 ${t.official}`) : null));
  }

  function renderTodo() {
    const list = $("#todoList"), todo = data().todo, today = todayIso();
    const open = todo.filter((t) => !t.done && (!t.date || t.date >= today))
      .sort((a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1) || (a.date || "").localeCompare(b.date || "") || (a.time || "").localeCompare(b.time || ""));
    const past = todo.filter((t) => !t.done && t.date && t.date < today).sort((a, b) => b.date.localeCompare(a.date));
    const done = todo.filter((t) => t.done);
    const fold = (label, items) => (items.length ? h("li", { class: "td-fold" }, h("details", null, h("summary", null, `${label} ${items.length}건`), h("ul", { class: "feed td-list" }, ...items.map(todoRow)))) : null);
    list.classList.add("td-list");
    list.replaceChildren(...open.map(todoRow), ...[fold("날짜 지난 항목", past), fold("완료", done)].filter(Boolean));
    if (!todo.length) list.append(h("li", { class: "td-empty" }, "대시보드.md의 ‘지금 할 일’이 비어 있습니다."));
    else if (!open.length) list.prepend(h("li", { class: "td-empty" }, "다가오는 할 일이 없습니다. 지난 항목은 아래에 접혀 있어요."));
  }

  function renderStage() {
    const live = posts().filter((p) => p._stage !== DROPPED);
    const counts = Object.fromEntries(STAGES.map((s) => [s.id, live.filter((p) => p._stage === s.id).length]));
    const bar = $("#stagebar");
    bar.classList.toggle("filtering", !["all", "active"].includes(S.filter));
    bar.replaceChildren(...STAGES.filter((s) => counts[s.id]).map((s) =>
      h("button", {
        type: "button", class: "seg", style: `--c:${s.color};--n:${counts[s.id]}`, "aria-pressed": S.filter === s.id,
        "aria-label": `${s.label} ${counts[s.id]}건`, title: `${s.label} ${counts[s.id]}건`, onclick: () => filterAndGo(s.id),
      })));
    $("#legend").replaceChildren(...STAGES.filter((s) => s.id !== "skipped").map((s) =>
      h("li", null, h("button", { type: "button", style: `--c:${s.color}`, onclick: () => filterAndGo(s.id) },
        h("i"), h("span", null, s.label), h("b", { style: "font-weight:400" }, counts[s.id]), h("span", null, `${live.length ? Math.round((counts[s.id] / live.length) * 100) : 0}%`)))));
  }

  function renderProgress() {
    $("#progress").replaceChildren(...data().progress.map((p) =>
      h("li", { class: "pg-row" },
        h("div", { class: "pg-top" }, h("span", null, p.area), h("span", null, `${p.pct}%`)),
        h("div", { class: "pg-track", role: "progressbar", "aria-valuenow": p.pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": p.area }, h("div", { class: "pg-fill", style: `width:${p.pct}%` })),
        h("small", null, `남은 일: ${p.left}`))));
  }

  function renderFunnel() {
    const live = posts().filter((p) => p._stage !== DROPPED), n = live.length;
    const t = data().results.total; // 위 숫자 칸과 같은 값을 쓴다
    const steps = [
      ["찾은 공고", n],
      ["제출", t.applied],
      ["결과 나옴", t.passed + t.rejected],
      ["서류 통과", t.passed],
    ];
    $("#funnel").replaceChildren(...steps.map(([label, v]) => {
      const pct = n ? Math.round((v / n) * 100) : 0;
      return h("li", { class: "fn-row", title: `${label} ${v}건, 찾은 공고의 ${pct}%` }, h("span", null, label),
        h("span", { class: "fn-track", "aria-hidden": "true" }, h("i", { style: `width:${pct}%` })), h("b", null, `${v}건`));
    }));
  }

  // 서류 통과율: 결과가 나온 건(합격+탈락)만 분모. 대기 중은 따로 보여 준다.
  function passRow(r) {
    const counts = r.applied ? `합격 ${r.passed} · 탈락 ${r.rejected}${r.waiting ? ` · 대기 ${r.waiting}` : ""}` : "아직 기록 없음";
    const pct = r.rate ?? 0;
    return h("li", { class: "pg-row" },
      h("div", { class: "pg-top" }, h("span", null, r.label), h("span", null, r.rate === null ? "-" : `${r.rate}%`)),
      h("div", { class: "pg-track", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": `${r.label} 서류 통과율` }, h("div", { class: "pg-fill", style: `width:${pct}%` })),
      h("small", null, counts));
  }

  function renderPass() {
    const r = data().results;
    if (!r) return;
    const t = r.total;
    $("#passSub").textContent = `제출 ${t.applied}건 중 결과 나온 ${t.passed + t.rejected}건 기준 ${t.rate ?? 0}% · 최종합격 ${t.final}건`;
    $("#passFit").replaceChildren(...r.byFit.map(passRow));
  }

  const SEARCH_LINKS = [
    ["공고 탐색", [["잡코리아", "https://www.jobkorea.co.kr/"], ["사람인", "https://www.saramin.co.kr/"], ["캐치", "https://www.catch.co.kr/"], ["원티드", "https://www.wanted.co.kr/"], ["로켓펀치", "https://www.rocketpunch.com/"], ["슈퍼루키", "https://www.superookie.com/"]]],
    ["기업·리뷰 조사", [["잡플래닛", "https://www.jobplanet.co.kr/"], ["링커리어", "https://linkareer.com/"]]],
    ["지원서·자소서·면접", [["자소설닷컴", "https://jasoseol.com/"], ["인크루트", "https://www.incruit.com/"], ["하이잡", "https://www.haijob.co.kr/"]]],
  ];

  function renderLinks() {
    $("#jobLinks").replaceChildren(...SEARCH_LINKS.map(([title, list]) =>
      h("div", { class: "link-group" }, h("p", { class: "today-group" }, title),
        h("div", { class: "link-chips" }, ...list.map(([name, href]) => h("a", { class: "btn btn-sm-fill", href, target: "_blank", rel: "noopener noreferrer" }, name))))));
  }

  /* ---------- 전형 일정 — 참고용이라 색·배지 없이 조용히 ---------- */

  function eventStart(e) {
    if (!e.date) return null;
    const d = parseDate(e.date);
    if (e.time) { const [H, M] = e.time.split(":").map(Number); d.setHours(H, M, 0, 0); } else d.setHours(23, 59, 59, 0);
    return d;
  }
  const isPastEvent = (e) => { const s = eventStart(e); return !!s && s < state.now; };

  function eventWhen(e) {
    if (!e.date) return { main: e.raw || "날짜 미정", rel: "" };
    const d = parseDate(e.date), n = dayDiff(d, state.now);
    const rel = e.range ? "" : n === 0 ? "오늘" : n === 1 ? "내일" : n > 1 ? `${n}일 뒤` : `${-n}일 전`;
    return { main: e.range ? e.raw : `${mdw(d)}${e.time ? ` ${e.time}` : ""}`, rel };
  }

  function processRow(e) {
    const w = eventWhen(e), doc = e.doc && docLink(e.doc);
    return h("div", { class: "proc-row" },
      h("div", { class: "proc-when" }, w.main, w.rel && h("small", null, w.rel)),
      h("span", { class: "proc-kind" }, e.kind || "전형"),
      h("div", { class: "proc-who" }, h("b", null, e.company), e.role && h("small", null, e.role)),
      h("div", { class: "proc-note" }, e.note),
      doc ? h("a", { class: "proc-link", href: doc.href, title: doc.title, target: doc.external ? "_blank" : null, rel: doc.external ? "noopener" : null }, "문서") : h("span"));
  }

  function renderProcess() {
    const all = data().process || [], upcoming = all.filter((e) => !isPastEvent(e)), past = all.filter(isPastEvent).reverse();
    $("#processSub").textContent = all.length ? `앞으로 ${upcoming.length}건` : "잡힌 면접과 시험이 여기에 보여요";
    $("#processList").replaceChildren(...upcoming.map(processRow));
    const empty = $("#processEmpty");
    empty.hidden = upcoming.length > 0;
    if (!upcoming.length) empty.replaceChildren(all.length ? "예정된 전형이 없어요" : "등록된 전형 일정이 없어요");
    $("#processPast").hidden = past.length === 0;
    $("#processPastN").textContent = past.length ? `${past.length}건` : "";
    $("#processPastList").replaceChildren(...past.map(processRow));
  }

  function nextProcessNote(p) {
    const e = (data().process || []).find((x) => x.id === p.id && x.date && !isPastEvent(x));
    if (!e) return null;
    return h("small", { class: "when-proc" }, `${e.kind || "전형"} ${eventWhen(e).main}`);
  }

  /* ---------- 공고 표 ---------- */

  function sortKey(p, idx) {
    const end = deadlineEnd(p);
    if (p._stage === "lapsed") return end ? -end.getTime() : 0;
    if (p._stage === "submitted") return p.loggedOn ? -parseDate(p.loggedOn).getTime() : 0;
    if (p._stage === "rejected") return idx;
    if (end) return end.getTime();
    return (p.deadline.kind === "rolling" ? 1e15 : 2e15) + idx;
  }

  function whenCell(p) {
    const st = p._stage;
    if (st === "skipped") return h("div", { class: "when" }, "지원 안 함", h("small", null, "마감 후 미지원"));
    if (st === DROPPED) return h("div", { class: "when" }, "지원 제외", h("small", null, "목록에서 제거됨"));
    if (st === "submitted" || st === "passed" || st === "rejected") {
      const word = (p.submit || "").match(RESULT_WORD);
      const label = word ? word[0] : st === "passed" ? "서류합격" : st === "submitted" ? "제출 완료" : "서류탈락";
      return h("div", { class: "when" }, label,
        h("small", null, [p.loggedOn ? `${md(parseDate(p.loggedOn))} 마감분` : "", st === "submitted" ? "결과 대기" : ""].filter(Boolean).join(" · ")));
    }
    const dl = p.deadline;
    if (dl.kind === "rolling") return h("div", { class: "when" }, "상시채용", h("small", null, dl.label && dl.label !== "상시채용" ? dl.label : "고정 마감 없음"));
    if (dl.kind !== "fixed") return h("div", { class: "when unknown", title: dl.label || "원문 확인 필요" }, "미정");
    const end = deadlineEnd(p), d = parseDate(dl.date), days = dayDiff(d, state.now);
    const chip = end < state.now ? h("span", { class: "dchip past" }, `마감 ${-days}일 지남`) : h("span", { class: `dchip ${urgency(days).cls}` }, days === 0 ? "오늘 마감" : `D-${days}`);
    return h("div", { class: "when" }, `${mdw(d)}${dl.time ? ` ${dl.time}` : ""}`, dl.time ? null : h("small", null, "시각 확인 필요"), chip);
  }

  // 준비 단계 칩: 공고·직무 분석 → 자소서 → 포트폴리오. 대시보드.md 표의 칸에서 읽기만 한다.
  function prepSteps(p) {
    const a = p.analysis || "", pf = p.portfolio || "";
    const analysis = /완료/.test(a) ? "done" : a && !/미착수|확인 필요/.test(a) ? "part" : "todo";
    const essay = p.essayLevel >= 3 ? "done" : p.essayLevel >= 1 ? "part" : "todo";
    const port = /불필요|완료|있음/.test(pf) ? "done" : /필요/.test(pf) && !/확인/.test(pf) ? "todo" : "unk";
    const t = { done: "완료", part: "진행 중", todo: "전", unk: "확인 필요" };
    return [
      { label: "공고·직무 분석", state: analysis, kind: "analysis", title: `공고·직무 분석 ${a || t[analysis]}` },
      { label: "자소서", state: essay, kind: "essay", title: `자소서 ${p.essay || t[essay]}` },
      { label: "포트폴리오", state: port, kind: "portfolio", title: `포트폴리오 ${pf || t[port]}` },
    ];
  }

  // 칩을 누르면 해당 문서(직무분석·자소서·포트폴리오)를 옵시디언에서 연다. 문서가 없으면 그냥 표시만 한다.
  function stepChip(p, s) {
    const rel = p.docs && p.docs[s.kind];
    if (!rel) return h("span", { class: `step ${s.state}`, title: s.title }, s.label);
    const d = docLink(rel);
    return h("a", { class: `step ${s.state} is-link`, href: d.href, title: `${s.title} — ${d.title}`, target: d.external ? "_blank" : null, rel: d.external ? "noopener" : null }, s.label);
  }

  // 한 줄 어디를 눌러도 상세가 열린다. 문서 링크는 상세 안에 있다.
  const PREP = { "공고·직무 분석": "분석", "포트폴리오": "포폴" };
  function row(p, i) {
    const st = STAGES.find((s) => s.id === p._stage) || { color: "var(--st-skipped)", label: "제외됨" };
    return h("div", { class: `tr body${p._stage === DROPPED ? " is-dropped" : ""}`, id: `p-${i}`, role: "row",
      onclick: (e) => { if (!e.target.closest("a, button, input, select") && !String(getSelection())) Detail.open(p); } },
      h("div", { class: "who", role: "cell" }, h("span", { class: "st", style: `--c:${st.color}`, title: st.label }),
        h("div", null, h("button", { type: "button", class: "who-open", title: "공고 상세 보기", onclick: () => Detail.open(p) }, p.company), p.priority && h("span", { class: "tag", title: "우선순위 높음" }, "우선"), h("span", { class: "role", title: p.role }, p.role))),
      h("div", { class: "due", role: "cell" }, whenCell(p), nextProcessNote(p)),
      h("div", { class: "doc", role: "cell" },
        h("div", { class: "prep" }, ...prepSteps(p).map((s) => h("span", { class: `pr ${s.state}`, title: s.title }, PREP[s.label] || s.label)))),
      h("div", { class: "act", role: "cell" }, actionButton(p)));
  }

  function renderLedger() {
    const live = posts().filter((p) => p._stage !== DROPPED);
    if (S.filter === DROPPED) S.filter = "all";
    $("#total").textContent = `${live.length}건`;
    const counts = Object.fromEntries(STAGES.map((s) => [s.id, live.filter((p) => p._stage === s.id).length]));
    // 진행 중, 제출, 결과 세 칸. 고른 칸을 다시 누르면 전체로 돌아간다
    const boxes = [
      { id: "prep", label: "진행 중", n: counts.todo + counts.drafting, note: "" },
      ...(counts.lapsed ? [{ id: "lapsed", label: "마감 지남", n: counts.lapsed, note: "" }] : []),
      { id: "submitted", label: "제출", n: counts.submitted, note: counts.submitted ? "결과 대기" : "" },
      { id: "result", label: "결과", n: counts.passed + counts.rejected, note: counts.passed + counts.rejected ? `합격 ${counts.passed} · 탈락 ${counts.rejected}` : "" },
    ];
    $("#filters").replaceChildren(...boxes.map((c) =>
      h("button", { type: "button", class: "ft", "aria-pressed": String(S.filter === c.id), onclick: () => setFilter(S.filter === c.id ? "all" : c.id) },
        h("span", null, c.label), h("b", null, c.n), h("small", null, c.note))),
      ...(S.filter === "all" ? [] : [h("button", { type: "button", class: "ft-all", onclick: () => setFilter("all") }, "전체 보기")]));

    const items = posts().map((p, i) => ({ p, i })).filter(({ p }) => inFilter(p));
    $("#empty").textContent = posts().length ? "조건에 맞는 공고가 없어요" : "아직 넣은 공고가 없어요";
    if (S.view === "board") { $("#empty").hidden = items.length > 0; $("#board").hidden = !posts().length; return renderBoard(items.map(({ p }) => p)); }
    if (S.view === "timeline") { $("#empty").hidden = items.length > 0; return renderTimeline(items.map(({ p }) => p)); }
    const rows = $("#rows");
    rows.replaceChildren();
    $("#empty").hidden = items.length > 0;
    if (!items.length) return;
    rows.append(h("div", { class: "tr head", role: "row" }, ...["회사 · 직무", "마감", "준비", ""].map((t) => h("span", null, t))));
    for (const g of GROUPS) {
      const list = items.filter(({ p }) => g.stages.includes(p._stage));
      if (!list.length) continue;
      list.sort((a, b) => {
        const sa = g.id === "done" ? (a.p._stage === "submitted" ? 0 : 1) : 0, sb = g.id === "done" ? (b.p._stage === "submitted" ? 0 : 1) : 0;
        return sa - sb || sortKey(a.p, a.i) - sortKey(b.p, b.i);
      });
      if (S.filter === "all") {
        rows.append(h("div", { class: "group-h", role: "presentation" }, g.label, h("small", null, `${list.length}건`)));
      }
      rows.append(...list.map(({ p, i }) => row(p, i)));
    }
  }

  function setFilter(id) { S.filter = id; renderStage(); renderLedger(); }
  function go(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }
  function filterAndGo(id) { setFilter(S.filter === id ? "all" : id); go("ledger"); }

  function jumpTo(p) {
    goto("job");
    const i = data().postings.indexOf(p);
    if (p._stage === DROPPED) return;
    setTab("posts");
    if (S.view !== "table") return Detail.open(p); // 고른 보기는 그대로 두고 상세를 연다
    if (!inFilter(p)) { S.filter = "all"; renderStage(); renderLedger(); }
    requestAnimationFrame(() => {
      const el = document.getElementById(`p-${i}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    });
  }

  /* ---------- 처리 (제출 완료 / 안 함 / 안 할 거임) ---------- */

  const RESULTS = [["passed", "서류합격"], ["test_passed", "코딩테스트 합격"], ["interview_passed", "면접 합격"], ["final", "최종합격"],
    ["rejected", "서류탈락"], ["test_failed", "코딩테스트 탈락"], ["interview_failed", "면접 탈락"]];
  const RESULT_WORD = /최종합격|면접 합격|코딩테스트 합격|서류합격|면접 탈락|코딩테스트 탈락|서류탈락/;
  function menuItems(p) {
    const st = p._stage, items = [], canUndo = S.undoable.has(p.id);
    const add = (action, label, hint) => items.push({ action, label, hint });
    // 낸 뒤에는 어느 단계에서든 결과를 바꿔 적을 수 있다
    if (st === "submitted" || st === "passed" || st === "rejected") {
      const now = (p.submit || "").match(RESULT_WORD);
      for (const [action, label] of RESULTS) if (!(now && now[0] === label) && !(st === "passed" && !now && action === "passed")) add(action, label);
      if (st !== "submitted") add("submitted", "결과 대기로 되돌리기");
    } else if (st === "skipped" || st === DROPPED) {
      add("reset", st === DROPPED ? "지원 대상으로 복구" : "확인 필요 상태로 되돌리기");
    } else {
      add("submitted", "제출 완료…", "제출한 파일을 고를 수 있어요");
      if (st === "lapsed") add("skipped", "지원 안 함 (마감 지남)");
      add("dropped", "목록에서 빼기");
    }
    if (canUndo) add("undo", "직전 처리 되돌리기");
    return items;
  }

  function actionButton(p) {
    if (!p.editable || !menuItems(p).length) return null;
    return h("button", { type: "button", class: "btn-sm", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": `${p.company} 처리`, title: "처리", onclick: (e) => openMenu(e.currentTarget, p) },
      "⋯");
  }

  let menuFor = null;
  function closeMenu(returnFocus) {
    const menu = $("#rowMenu");
    if (menu) menu.hidden = true;
    if (menuFor) { menuFor.setAttribute("aria-expanded", "false"); if (returnFocus) menuFor.focus(); }
    menuFor = null;
  }

  function openMenu(btn, p) {
    if (menuFor === btn) return closeMenu(true);
    closeMenu(false);
    let menu = $("#rowMenu");
    if (!menu) {
      menu = h("div", { id: "rowMenu", class: "menu", role: "menu" });
      menu.addEventListener("keydown", (e) => {
        const els = $$("button", menu), i = els.indexOf(document.activeElement);
        if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length].focus(); }
        if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length].focus(); }
      });
      document.body.append(menu);
    }
    menu.replaceChildren(h("p", { class: "menu-title" }, `${p.company} · ${p.role}`),
      ...menuItems(p).map((it) => h("button", { type: "button", role: "menuitem", onclick: () => { closeMenu(false); applyStatus(p, it.action); } }, h("span", null, it.label), it.hint && h("small", null, it.hint))));
    menu.hidden = false;
    const r = btn.getBoundingClientRect(), w = menu.offsetWidth, hgt = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    menu.style.top = `${r.bottom + 4 + hgt > innerHeight ? Math.max(8, r.top - hgt - 4) : r.bottom + 4}px`;
    btn.setAttribute("aria-expanded", "true");
    menuFor = btn;
    $("button", menu).focus({ preventScroll: true });
  }

  let busy = false;
  async function applyStatus(p, action) {
    if (busy) return;
    if (action === "submitted" && !["submitted", "passed", "rejected"].includes(p._stage) && typeof Docs !== "undefined") return Docs.submit(p); // 제출한 파일을 고르는 창
    busy = true;
    try {
      const body = await api("/api/status", { id: p.id, action, expect: p.submit });
      await App.reload("job");
      toast(body.message, { undo: action === "undo" || action === "reset" ? null : () => applyStatus({ id: p.id, submit: "" }, "undo") });
    } catch (err) {
      toast(err.message, { error: true });
    } finally {
      busy = false;
    }
  }

  document.addEventListener("click", (e) => { if (menuFor && !e.target.closest("#rowMenu") && !e.target.closest(".btn-sm")) closeMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuFor) closeMenu(true); });
  addEventListener("scroll", () => closeMenu(false), { passive: true });
  addEventListener("resize", () => closeMenu(false));

  /* 결과는 먼저 물어본다: 낸 곳은 합격·탈락, 마감이 지난 곳은 냈는지 */
  let askAll = false;
  const openCols = new Set(); // 칸반에서 펼쳐 둔 칸
  function renderAsk() {
    const list = posts().filter((p) => p.editable && (p._stage === "submitted" || p._stage === "lapsed"))
      .sort((a, b) => (a._stage === "submitted" ? 0 : 1) - (b._stage === "submitted" ? 0 : 1) || (deadlineEnd(b) || 0) - (deadlineEnd(a) || 0));
    $("#ask").hidden = !list.length;
    const btn = (p, label, action) => h("button", { type: "button", class: "btn-sm", "aria-label": `${p.company} ${label}`, onclick: () => applyStatus(p, action) }, label);
    const row = (p) => h("div", { class: "ask-row" },
      h("button", { type: "button", class: "ask-who", onclick: () => Detail.open(p) }, h("b", null, p.company), h("small", null, p._stage === "submitted" ? "제출하셨네요, 결과는 어땠나요?" : "마감 지남 · 제출했나요?")),
      h("div", { class: "ask-acts" }, ...(p._stage === "submitted"
        ? [btn(p, "합격", "passed"), btn(p, "탈락", "rejected"), actionButton(p)]
        : [btn(p, "제출했어요", "submitted"), btn(p, "안 했어요", "skipped")])));
    $("#askList").replaceChildren(...list.slice(0, askAll ? list.length : 3).map(row),
      ...(list.length > 3 ? [h("button", { type: "button", class: "more", onclick: () => { askAll = !askAll; renderAsk(); } }, askAll ? "접기" : `${list.length - 3}건 더 보기`)] : []));
  }

  /* 기록은 공고마다 한 줄: 지난 일이 왼쪽에서 오른쪽으로 이어진다 */
  let logAll = false;
  function renderLog() {
    $("#logRows").closest("section").hidden = !data().log.length;
    const groups = new Map();
    for (const l of data().log) {
      const list = groups.get(l.who) || groups.set(l.who, []).get(l.who);
      list.push({ date: String(l.date).slice(0, 10), event: String(l.event).replace(/\s*\((사용자 확인|마감 기준)[^)]*\)/g, "") });
    }
    const rows = [...groups].map(([who, list]) => ({ who, list: list.sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => b.list.at(-1).date.localeCompare(a.list.at(-1).date));
    const md = (d) => d.slice(5).replace("-", ".");
    const row = ({ who, list }) => {
      const [company, ...role] = who.split(" / ");
      return h("div", { class: "lg-row" },
        h("div", { class: "lg-who" }, h("b", null, company), h("small", null, role.join(" / "))),
        h("ol", { class: "lg-steps" }, ...list.map((s) => h("li", { class: /탈락/.test(s.event) ? "bad" : /합격/.test(s.event) ? "good" : "" }, h("small", null, md(s.date)), s.event))));
    };
    $("#logRows").replaceChildren(...rows.slice(0, logAll ? rows.length : 5).map(row),
      ...(rows.length > 5 ? [h("button", { type: "button", class: "more", onclick: () => { logAll = !logAll; renderLog(); } }, logAll ? "접기" : `${rows.length - 5}건 더 보기`)] : []));
  }

  /* ---------- 등록 ---------- */

  function render() {
    if (!data()) return;
    prepare();
    S.undoable = new Set(data().undoable || []);
    applyDocLinks();
    const groups = upcomingGroups();
    renderHeader(groups);
    renderStats(groups);
    renderSchedule(groups);
    renderTodo();
    renderProcess();
    renderStage();
    renderFunnel();
    renderPass();
    renderLedger();
    renderLog();
    renderAsk();
    if (typeof Docs !== "undefined") { Docs.invalidate(); if (S.tab === "docs") Docs.load(); if (S.tab === "report") Docs.loadReport(); }
  }

  /* ---------- 공고 보기: 표 · 칸반 · 타임라인 ---------- */
  function setView(v) {
    S.view = ["table", "board", "timeline"].includes(v) ? v : "board";
    localStorage.setItem("boardView", S.view);
    $$("#ledgerView .sgb").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === S.view));
    $("#rows").hidden = S.view !== "table";
    $("#board").hidden = S.view !== "board";
    $("#timeline").hidden = S.view !== "timeline";
    renderLedger();
  }
  $("#ledgerView").addEventListener("click", (e) => { const b = e.target.closest(".sgb"); if (b) setView(b.dataset.view); });

  function dueChip(p) {
    const end = deadlineEnd(p);
    if (!end) return h("span", { class: "bc-due" }, p.deadline && p.deadline.label ? p.deadline.label : "마감 미정");
    const days = dayDiff(end, state.now);
    return h("span", { class: `bc-due${days >= 0 && days <= 3 ? " soon" : ""}` }, days < 0 ? `${end.getMonth() + 1}/${end.getDate()} 마감` : `${whenWord(days)} · ${end.getMonth() + 1}/${end.getDate()}`);
  }

  function renderBoard(items) {
    const cols = STAGES.filter((s) => s.id !== "skipped").map((st) => {
      const list = items.filter((p) => p._stage === st.id).sort((a, b) => (deadlineEnd(a) || Infinity) - (deadlineEnd(b) || Infinity));
      return h("div", { class: "bcol", style: `--c:${st.color}` },
        h("p", { class: "bcol-h" }, h("i"), st.label, h("b", null, list.length)),
        ...list.slice(0, openCols.has(st.id) ? list.length : 5).map((p) => h("div", { class: "bcard", onclick: (e) => { if (!e.target.closest("button")) Detail.open(p); } },
          h("div", { class: "bc-top" }, h("button", { type: "button", class: "bc-open", onclick: () => Detail.open(p) }, p.company), actionButton(p)),
          h("span", { class: "bc-role" }, p.role), dueChip(p))),
        list.length ? null : h("p", { class: "bcol-empty" }, "없음"),
        list.length > 5 ? h("button", { type: "button", class: "more", onclick: () => { openCols.has(st.id) ? openCols.delete(st.id) : openCols.add(st.id); renderLedger(); } }, openCols.has(st.id) ? "접기" : `${list.length - 5}건 더 보기`) : null);
    });
    $("#board").replaceChildren(...cols);
  }

  // 타임라인: 오늘 기준 앞 45일 ~ 뒤 45일. 마감(◆), 제출(●), 전형 일정(■)을 공고 줄마다 찍는다.
  function renderTimeline(items) {
    const today = startOfDay(state.now), from = addDays(today, -45), to = addDays(today, 45), span = (to - from) / 864e5;
    const x = (d) => `${Math.max(0, Math.min(100, ((startOfDay(d) - from) / 864e5 / span) * 100))}%`;
    const inRange = (d) => d && d >= from && d <= to;
    const rows = items.map((p) => {
      const marks = [];
      const end = deadlineEnd(p);
      if (inRange(end)) marks.push({ d: end, cls: "m-due", t: `마감 ${end.getMonth() + 1}/${end.getDate()}` });
      const sub = p.loggedOn ? parseDate(p.loggedOn) : null;
      if (inRange(sub)) marks.push({ d: sub, cls: "m-sub", t: `제출·결과 ${p.loggedOn}` });
      for (const e of (data().process || []).filter((e) => e.id === p.id && e.date)) { const d = parseDate(e.date); if (inRange(d)) marks.push({ d, cls: "m-proc", t: `${e.kind} ${e.raw}` }); }
      return { p, marks, key: (end || sub || to).getTime() };
    }).filter((r) => r.marks.length).sort((a, b) => a.key - b.key);
    const ticks = [];
    for (let d = new Date(from); d <= to; d = addDays(d, 1)) if ((d.getDate() === 1 || d.getDate() === 15) && (d - from) / 864e5 / span < 0.97) ticks.push(h("span", { class: "tl-tick", style: `left:${x(d)}` }, `${d.getMonth() + 1}/${d.getDate()}`));
    $("#timeline").replaceChildren(
      h("div", { class: "tl-head" }, h("span", { class: "tl-name" }), h("div", { class: "tl-axis" }, ...ticks, h("span", { class: "tl-now", style: `left:${x(today)}` }, "오늘"))),
      ...rows.map(({ p, marks }) => {
        const xs = marks.map((m) => m.d).sort((a, b) => a - b);
        return h("div", { class: "tl-row", onclick: (e) => { if (!e.target.closest("button")) Detail.open(p); } },
          h("button", { type: "button", class: "tl-name who-open", onclick: () => Detail.open(p) }, p.company, h("small", null, p.role)),
          h("div", { class: "tl-track" },
            xs.length > 1 ? h("span", { class: "tl-bar", style: `left:${x(xs[0])};width:calc(${x(xs[xs.length - 1])} - ${x(xs[0])})` }) : null,
            h("span", { class: "tl-now-line", style: `left:${x(today)}` }),
            ...marks.map((m) => h("span", { class: `tl-m ${m.cls}`, style: `left:${x(m.d)}`, title: m.t }))));
      }),
      rows.length ? h("p", { class: "tl-legend" }, h("span", { class: "tl-m m-due" }), "마감", h("span", { class: "tl-m m-sub" }), "제출·결과", h("span", { class: "tl-m m-proc" }), "전형 일정", " · 오늘 앞뒤 45일") : h("p", { class: "empty-note" }, "앞뒤 45일 안에 표시할 일정이 없습니다."));
  }

  /* ---------- 탭: 현황 · 공고 · 서류 · 리포트 ---------- */
  const TABS = ["now", "posts", "docs", "report"];
  function setTab(t) {
    if (!TABS.includes(t)) t = "now";
    if (t !== S.tab && document.body.classList.contains("pd-dock")) Detail.close();
    S.tab = t;
    localStorage.setItem("jobTab", t);
    $$("#jobTabs [role=tab]").forEach((b) => { const on = b.dataset.tab === t; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
    $$("#page-job > [data-tab]").forEach((el) => { el.classList.toggle("tab-off", el.dataset.tab !== t); });
    if (!$("#page-job").hidden) $$(".nav-item[data-jobtab]").forEach((a) => {
      const on = a.dataset.jobtab === t;
      a.classList.toggle("active", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    });
    if (t === "docs" && typeof Docs !== "undefined") Docs.load();
    if (t === "report" && typeof Docs !== "undefined") Docs.loadReport();
  }
  $("#jobTabs").addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b) setTab(b.dataset.tab); });
  $("#jobTabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS.indexOf(S.tab), n = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    setTab(n); $(`#jobTabs [data-tab="${n}"]`).focus();
  });
  setTab(S.tab);
  setTimeout(() => setView(S.view)); // 데이터가 오기 전이면 renderLedger 가 그냥 돌아간다

  $("#reload").addEventListener("click", () => App.reload());
  // 홈이 쓰는 취준 요약 숫자
  function summary() {
    const live = posts().filter((p) => p._stage !== DROPPED), c = (id) => live.filter((p) => p._stage === id).length;
    const groups = upcomingGroups(), urgent = groups.filter((g) => g.days <= 3).reduce((n, g) => n + g.items.length, 0);
    return { groups, urgent, soonest: groups[0] && groups[0].items[0], todo: c("todo"), drafting: c("drafting"), active: c("todo") + c("drafting"),
      submitted: c("submitted"), rejected: c("rejected"), lapsed: c("lapsed"), total: live.length };
  }

  Pages.job = { render };

  return {
    // 다른 화면이 쓰는 것
    postings: posts, groups: upcomingGroups, summary, deadlineEnd, urgency, whenWord, remaining, jumpTo, eventStart, isPastEvent, eventWhen,
    setTab, tab: () => S.tab, setView, data: () => data(),
    process: () => (data() && data().process) || [], prepSteps, stageLabel: (id) => (STAGES.find((s) => s.id === id) || {}).label || id, DROPPED, docLink,
  };
})();
