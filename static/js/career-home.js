"use strict";

/* 커리어보드 홈 재설계: 기능은 유지하고, 첫 화면은 상태·다음 행동만 보여준다. */
(function () {
  function render() {
    const page = $("#page-home");
    const summary = state.job ? Job.summary() : { urgent: 0, active: 0, submitted: 0, lapsed: 0, groups: [] };
    const jobs = [];
    (summary.groups || []).forEach((g) => (g.items || []).forEach((p) => { if (jobs.length < 5) jobs.push({ g, p }); }));
    const stat = (label, value, note) => h("div", { class: "cb2-stat" }, h("b", null, String(value)), h("span", null, label), h("small", null, note));
    const jobList = jobs.length ? h("div", { class: "cb2-list" }, jobs.map(({ g, p }) => h("button", { class: "cb2-job", type: "button", onclick: () => Job.jumpTo(p) },
      h("i", { class: g.days <= 3 ? "urgent" : "" }), h("span", null, h("b", null, p.company || "회사"), h("small", null, p.role || "직무")), h("em", null, Job.whenWord(g.days)))))
      : h("div", { class: "cb2-empty" }, "등록한 공고가 아직 없어요.", h("button", { type: "button", onclick: () => { location.hash = "#/job"; } }, "공고 추가하기"));
    page.replaceChildren(
      h("div", { class: "cb2-head" }, h("div", null, h("span", { class: "cb2-kicker" }, "커리어보드"), h("h2", null, "이번 주 지원을 정리해요"), h("p", null, "지금 해야 할 일과 가까운 마감만 모아봤어요.")), h("button", { class: "btn btn-primary", type: "button", onclick: () => { location.hash = "#/job"; setTimeout(() => Focus.openIntake(), 0); } }, "공고 분석하기")),
      h("div", { class: "cb2-stats" }, stat("마감 임박", summary.urgent, "3일 이내"), stat("지원 가능", summary.active, "준비 중"), stat("결과 대기", summary.submitted, "제출 완료"), stat("확인 필요", summary.lapsed, "기록 점검")),
      h("div", { class: "cb2-columns" },
        h("section", { class: "cb2-card" }, h("header", null, h("div", null, h("h3", null, "지원 중인 공고"), h("p", null, "마감이 가까운 순서예요.")), h("a", { href: "#/job" }, "전체 보기")), jobList),
        h("section", { class: "cb2-card cb2-today" }, h("header", null, h("div", null, h("h3", null, "오늘 할 일"), h("p", null, "하나씩 끝내면 돼요.")), h("a", { href: "#/plan" }, "계획 보기")), h("div", { class: "cb2-next" }, h("strong", null, "다음 행동을 정해보세요"), h("span", null, "공고를 넣으면 AI가 지원 전략과 준비 일정을 만들어줘요."), h("button", { type: "button", onclick: () => { location.hash = "#/job"; setTimeout(() => Focus.openIntake(), 0); } }, "공고 넣기")))
      )
    );
  }
  if (window.Pages) Pages.home.render = render;
})();
