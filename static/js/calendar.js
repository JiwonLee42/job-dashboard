"use strict";
/* 캘린더: 한 달 격자에 취준 마감·전형, 계획, 월간 주요 일정, 공부 기록을 종류별 색으로 얹는다. 간단하게. */

const Cal = (() => {
  const S = { month: null, sel: null };
  const KINDS = [
    { id: "deadline", label: "마감" }, { id: "process", label: "전형" }, { id: "plan", label: "계획" },
    { id: "event", label: "주요 일정" }, { id: "study", label: "공부" },
  ];

  function eventsByDay() {
    const map = new Map();
    const add = (d, e) => { if (d) (map.get(d) || map.set(d, []).get(d)).push(e); };

    if (state.job) {
      for (const p of Job.postings()) {
        if (p.deadline.kind !== "fixed" || p.deadline.long || ["dropped", "skipped", "rejected"].includes(p._stage)) continue;
        const resolved = p._stage === "submitted";
        add(p.deadline.date, { kind: "deadline", title: `${p.company} 마감`, sub: `${p.role}${p.deadline.time ? ` · ${p.deadline.time}` : ""}${resolved ? " · 제출 완료" : ""}`, time: p.deadline.time || "23:59", p, onclick: () => Job.jumpTo(p) });
      }
      for (const e of Job.process()) {
        if (e.date) add(e.date, { kind: "process", title: `${e.company} ${e.kind || "전형"}`, sub: `${e.role || ""}${e.time ? ` · ${e.time}` : ""}`, time: e.time || "00:00", onclick: () => goto("job", "process") });
      }
    }
    if (state.plan && state.plan.exists) {
      for (const t of Plan.tasks()) {
        if (t.auto || !t.date) continue;
        add(t.date, { kind: "plan", title: t.task, sub: `${t.cat || "계획"}${t.done ? " · 완료" : ""}`, time: "12:00", done: t.done, onclick: () => goto("plan") });
      }
      for (const e of Plan.allEvents()) add(e.date, { kind: "event", title: e.title, sub: e.cat, time: "12:00", onclick: () => goto("plan") });
    }
    if (Study.ok()) {
      for (const [d] of Study.index().byDay) {
        const x = Study.dayInfo(d);
        if (x.active) add(d, { kind: "study", title: x.items ? `공부 기록 ${x.items}개` : "공부 기록", sub: x.docs ? `정리 문서 ${x.docs}개` : "", time: "23:00", onclick: () => goto("study") });
      }
    }
    for (const list of map.values()) list.sort((a, b) => a.time.localeCompare(b.time));
    return map;
  }

  // 달을 넘기면 아래 상세도 그 달로 옮긴다. 이번 달이면 오늘, 아니면 1일
  function go(month) {
    S.month = month;
    const first = iso(month);
    S.sel = todayIso().slice(0, 7) === first.slice(0, 7) ? todayIso() : first;
    render();
  }

  function render() {
    const page = $("#page-calendar");
    if (!S.month) S.month = new Date(state.now.getFullYear(), state.now.getMonth(), 1);
    if (!S.sel) S.sel = todayIso();
    const first = S.month, last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const gridStart = mondayOf(first), weeks = Math.ceil(((last - gridStart) / 864e5 + 1) / 7);
    const map = eventsByDay();
    const full = !HIDDEN_ROUTES.includes("study"); // 공부·계획 화면이 없는 앱에서는 마감과 전형만 보여 준다
    if (!full) for (const [k, list] of map) map.set(k, list.filter((e) => e.kind === "deadline" || e.kind === "process"));

    const nav = h("div", { class: "week-nav" },
      h("button", { type: "button", class: "icon-btn", "aria-label": "이전 달", onclick: () => go(new Date(first.getFullYear(), first.getMonth() - 1, 1)) }, icon("chev-l")),
      h("span", { class: "label" }, `${first.getFullYear()}년 ${first.getMonth() + 1}월`),
      h("button", { type: "button", class: "icon-btn", "aria-label": "다음 달", onclick: () => go(new Date(first.getFullYear(), first.getMonth() + 1, 1)) }, icon("chev-r")),
      h("button", { type: "button", class: "btn btn-sm-fill", onclick: () => { S.month = new Date(state.now.getFullYear(), state.now.getMonth(), 1); S.sel = todayIso(); render(); } }, "오늘"));

    const cells = [...WEEKDAY_MON.map((w, i) => h("div", { class: `cal-h${i === 6 ? " sun" : ""}` }, w))];
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(gridStart, i), k = iso(d), evs = map.get(k) || [], out = d.getMonth() !== first.getMonth();
      cells.push(h("button", {
        type: "button", class: ["cal-day", out && "out", k === todayIso() && "today", k === S.sel && "sel"].filter(Boolean).join(" "),
        "aria-label": `${mdw(d)} 일정 ${evs.length}건`, "aria-pressed": k === S.sel, onclick: () => { S.sel = k; render(); },
      }, h("span", { class: "num" }, d.getDate()),
      evs.slice(0, 3).map((e) => h("span", { class: `ev k-${e.kind}`, style: e.done ? "opacity:.55;text-decoration:line-through" : "" }, e.title)),
      evs.length > 3 ? h("span", { class: "more" }, `+${evs.length - 3}개 더`) : null));
    }

    const legend = h("div", { class: "cal-legend" }, KINDS.filter((k) => full || k.id === "deadline" || k.id === "process").map((k) => h("span", { class: `k-${k.id}` }, h("i"), k.label)));
    const gridCard = card("캘린더", full ? "마감·전형·계획·공부 기록을 한눈에" : "마감과 전형 일정을 볼 수 있어요", h("div", { class: "card-b" }, legend, h("div", { class: "cal" }, cells)), { actions: nav });

    const d = parseDate(S.sel), evs = map.get(S.sel) || [];
    const detail = card(`${mdw(d)}${S.sel === todayIso() ? " · 오늘" : ""}`, evs.length ? `${evs.length}건` : "이 날은 일정이 없습니다",
      h("div", { class: "card-b" }, evs.length ? h("ul", { class: "day-detail" }, evs.map((e) =>
        h("li", null, h("span", { class: `kind-tag k-${e.kind}` }, KINDS.find((k) => k.id === e.kind).label),
          h("div", null, e.onclick ? h("a", { href: "#", style: "text-decoration:none", onclick: (ev) => { ev.preventDefault(); e.onclick(); } }, e.title) : e.title, e.sub && h("small", null, e.sub))))) : null,
      full ? h("button", { type: "button", class: "add-line", style: "margin:12px 0 0;width:100%", onclick: () => Plan.openAdd({ date: S.sel }) }, icon("plus"), `${md(d)}에 할 일 추가`) : null));

    page.replaceChildren(gridCard, detail);
  }

  /* 메인의 상세보기에서 넘어올 때 그 날짜의 달을 연다 */
  function focus(day) { const d = parseDate(day); S.month = new Date(d.getFullYear(), d.getMonth(), 1); S.sel = day; if (state.job) render(); }

  Pages.calendar = { render, show: () => {} };
  return { eventsByDay, focus };
})();
