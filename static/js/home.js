"use strict";
/* 홈: 공부가 메인. 오늘 공부를 시작하는 버튼, 파트별(CS·코테 …)·프로젝트별 입구, 오늘 할 일, 주간 보드, 루틴.
   취준(마감·지원·제출)은 아래쪽에 작게 둔다. 전체는 취준 화면에서 본다. */

const Home = (() => {
  const planOk = () => state.plan && state.plan.exists;

  // 이미 있는 README 를 입구로 쓴다: 볼트의 HOME.md(전체 입구), 공부/study-archive/README.md(공부 목차)
  function readmeLinks() {
    const f = Study.ok() ? state.study.folder : null;
    if (!f) return [];
    const open = (file) => `obsidian://open?vault=${encodeURIComponent(f.vault)}&file=${encodeURIComponent(file)}`;
    return [h("a", { class: "btn btn-lg", href: open("HOME"), title: "옵시디언에서 HOME.md 열기" }, "HOME 열기"),
      h("a", { class: "btn btn-lg", href: open(`${f.dir}/README`), title: "옵시디언에서 공부 README 열기" }, "공부 README")];
  }

  function render() {
    const page = $("#page-home");
    const today = todayIso(), now = state.now, monday = mondayOf(now);
    const studyOk = Study.ok();

    /* --- 오늘 할 일 목록(계획 폴더의 오늘 줄). 공부가 맨 위 --- */
    const todayTasks = planOk() ? Plan.onDay(today) : [];
    const studyTasks = todayTasks.filter((t) => t.cat === "공부");
    const otherTasks = todayTasks.filter((t) => t.cat !== "공부");
    const doneStudy = studyTasks.filter((t) => t.done).length;
    const overdue = planOk() ? Plan.pastUndone() : [];

    const groupsByCat = new Map([["공부", studyTasks]]);
    for (const t of otherTasks) { const k = t.cat || "분류 없음"; (groupsByCat.get(k) || groupsByCat.set(k, []).get(k)).push(t); }
    const groupHead = (cat, list) => `${cat === "공부" ? "오늘 할 공부" : cat} · ${list.filter((t) => t.done).length}/${list.length}`;

    const listBody = h("div", { class: "today-list" });
    if (!planOk()) {
      listBody.append(h("p", { class: "empty-note" }, "계획 폴더(위클리먼슬리계획)를 찾지 못했습니다."));
    } else {
      let first = true;
      for (const [cat, list] of groupsByCat) {
        listBody.append(h("p", { class: "today-group", style: first ? "" : "padding-top:14px" }, groupHead(cat, list)));
        first = false;
        if (list.length) list.forEach((t) => listBody.append(Plan.taskRow(t)));
        else listBody.append(h("p", { class: "day-empty", style: "padding:4px var(--pad)" }, "오늘 적어둔 공부 계획이 없어요"));
      }
      if (overdue.length) listBody.append(h("p", { class: "today-group", style: "padding-top:14px" }, `밀린 할 일 ${overdue.length}건`), ...overdue.slice(0, 3).map((t) => Plan.taskRow(t, { showDate: true })),
        overdue.length > 3 ? h("a", { href: "#/plan", class: "today-group", style: "display:block;color:var(--primary-text)" }, `계획에서 ${overdue.length - 3}건 더 보기`) : null);
      listBody.append(h("button", { type: "button", class: "add-line", style: "margin-bottom:0", onclick: () => Study.openNew() }, icon("plus"), "새로운 공부 하기"),
        h("button", { type: "button", class: "add-line", onclick: () => Plan.openAdd({ date: today }) }, icon("plus"), "오늘 할 일 추가"));
    }
    const todayCard = card("오늘 할 일", `${mdw(now)} · 분류별 · 계획 폴더의 오늘 줄`, listBody, { id: "homeToday" });

    /* --- 맨 위: 이번 주 계획 --- */
    const planTop = planOk()
      ? h("section", { class: "card home-plan-top", id: "homePlanTop" },
          h("div", { class: "card-head" },
            h("div", null, h("h2", null, "이번 주 계획"), h("p", { class: "card-sub" }, "홈에서 바로 추가·체크·드래그앤드롭")),
            h("a", { class: "btn btn-sm-fill", href: "#/plan" }, "계획 전체 보기")),
          Plan.buildWeekCard({ prefix: "homeTop" }))
      : null;

    /* --- 오늘 공부 시작 --- */
    const hasToday = studyOk && !!Study.index().byDay.get(today)?.daily;
    const st = studyOk ? Study.streak() : { n: 0, todayDone: false };
    const hero = h("section", { class: "card home-start", id: "homeStudy" },
      h("div", { class: "hs-text" }, h("h2", null, "오늘의 공부"), h("p", { class: "card-sub" }, `${mdw(now)} · 연속 ${st.n}일 · 오늘 계획 ${doneStudy}/${studyTasks.length}`)),
      h("div", { class: "summary-actions" },
        h("button", { type: "button", class: "btn btn-primary btn-lg", onclick: () => Study.openNew() }, "공부하기"),
        studyOk ? h("button", { type: "button", class: "btn btn-primary btn-lg", onclick: () => Study.openNew({ projects: true }) }, "프로젝트하기") : null,
        studyOk ? h("button", { type: "button", class: "btn btn-lg", onclick: () => Study.openToday() }, hasToday ? "오늘 일지 열기" : "오늘 일지 만들기") : null,
        studyOk ? h("button", { type: "button", class: "btn btn-lg", onclick: () => Study.openNewTopic() }, icon("plus"), "새 정리 문서") : null,
        ...readmeLinks()));

    /* --- 파트 · 프로젝트: 누르면 옵시디언이 열린다 --- */
    const parts = studyOk ? Study.parts() : [], projs = studyOk ? Study.projects() : [];
    const MAIN = [];
    const mainProjs = projs.filter((p) => MAIN.includes(p.name)), restProjs = projs.filter((p) => !MAIN.includes(p.name));
    const partsCard = card("파트", "누르면 옵시디언에서 그 폴더가 열려요",
      parts.length ? h("div", { class: "part-grid" }, parts.map(Study.partTile)) : h("p", { class: "empty-note" }, "공부 아카이브를 찾지 못했습니다"));
    const projCard = card("프로젝트", "누르면 옵시디언에서 프로젝트 소개가 열려요",
      h("div", null,
        projs.length ? h("div", { class: "part-grid" }, (mainProjs.length ? mainProjs : projs).map(Study.projectTile)) : h("p", { class: "empty-note" }, "표시할 프로젝트가 없습니다"),
        mainProjs.length && restProjs.length ? h("details", { class: "more" }, h("summary", null, `나머지 프로젝트 ${restProjs.length}개`), h("div", { class: "part-grid" }, restProjs.map(Study.projectTile))) : null),
      { actions: h("a", { class: "btn btn-sm-fill", href: "#/portfolio" }, "자세히") });

    /* --- 접어둔 것들: 주간 보드, 루틴, 공부 차트 --- */
    const wk = studyOk ? Study.weekTotals(monday) : { activeDays: 0, docs: 0 };
    let weekChart;
    if (studyOk) {
      const days = Study.weekDays(monday);
      weekChart = barChart({ labels: WEEKDAY_MON, height: 190, width: 440, label: "이번 주 요일별 공부 기록",
        series: [{ name: "일지 항목", color: "var(--c-blue)", values: days.map((x) => x.items) }, { name: "정리 문서", color: "var(--c-green)", values: days.map((x) => x.docs) }] });
    } else weekChart = h("p", { class: "chart-empty" }, "공부 아카이브를 찾지 못했습니다");
    const weekCard = card("이번 주 공부", `${wk.activeDays}일 · 정리 문서 ${wk.docs}개`, h("div", { class: "card-b" }, weekChart), { actions: h("a", { class: "btn btn-sm-fill", href: "#/study" }, "공부 보기") });
    const routineCard = Routine.buildCard();
    const weekBoard = planOk() ? Plan.buildWeekCard({ prefix: "home" }) : null;
    const fold = (title, ...kids) => h("details", { class: "fold" }, h("summary", null, title), h("div", { class: "fold-body" }, ...kids.filter(Boolean)));

    /* --- 맨 아래: 취준 한눈에(작게) --- */
    const J = state.job ? Job.summary() : null;
    const next = [];
    if (J) for (const g of J.groups) for (const p of g.items) if (next.length < 3) next.push({ g, p });
    const jobBody = J
      ? h("div", null,
        h("div", { class: "chip-links", style: "padding:0 var(--pad) 12px" },
          h("span", { class: "chip-link" }, `마감 D-3 이내 ${J.urgent}건`), h("span", { class: "chip-link" }, `지원 가능 ${J.active}건`),
          h("span", { class: "chip-link" }, `제출 완료 ${J.submitted}건`), J.lapsed ? h("span", { class: "chip-link" }, `제출 확인 필요 ${J.lapsed}건`) : null),
        next.length ? h("div", { class: "proc" }, next.map(({ g, p }) => {
          const u = Job.urgency(g.days);
          return h("a", { class: "proc-row", href: "#/job/ledger", style: "grid-template-columns:70px minmax(0,1fr);text-decoration:none;color:inherit", onclick: (e) => { e.preventDefault(); Job.jumpTo(p); } },
            h("div", { class: "proc-when" }, h("span", { class: `pill-out ${u.cls}` }, Job.whenWord(g.days))),
            h("div", { class: "proc-who" }, h("b", null, `${p.company} · ${p.role}`), h("small", null, `${mdw(g.date)} ${p.deadline.time || ""} · 자소서 ${p.essay || "확인 필요"}`)));
        })) : h("p", { class: "empty-note" }, "예정된 마감이 없습니다"))
      : h("p", { class: "empty-note" }, "대시보드.md를 읽지 못했습니다");
    const jobCard = card("취준 한눈에", J ? "다가오는 마감 3건" : "", jobBody, { actions: h("a", { class: "btn btn-sm-fill", href: "#/job" }, "취준 전체 보기") });

    page.replaceChildren(
      planTop,
      hero,
      h("div", { class: "stack", id: "homeTop" }, partsCard, projCard),
      fold("오늘 할 일 · 루틴 · 이번 주 공부", todayCard, routineCard, weekCard),
      fold("취준 (마감 · 지원 · 제출)", jobCard));
  }

  Pages.home = { render, show: () => {} };
  return {};
})();
