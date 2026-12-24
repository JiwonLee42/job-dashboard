"use strict";
/* 공고가 하나도 없을 때 보여 주는 예시. 눌리지 않고 저장하지 않으며, 공고를 하나 넣으면 사라진다. */
const Sample = (() => {
  const ROWS = [
    { company: "오름클라우드", role: "플랫폼 엔지니어", days: 2, col: 0 },
    { company: "바다모빌리티", role: "서버 개발", days: 6, col: 0 },
    { company: "별빛게임즈", role: "웹 백엔드", days: 9, col: 1 },
    { company: "하늘커머스", role: "백엔드 엔지니어", days: 13, col: 2 },
  ];
  const dateOf = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const shown = (d) => `${d.getMonth() + 1}.${d.getDate()}`;

  function frame(body, title = "채우면 이렇게 보여요") {
    const fold = h("button", { type: "button", class: "more" });
    const box = h("section", { class: "card sample", "aria-label": "예시 화면" },
      h("div", { class: "card-h" }, h("div", null, h("h2", null, title)), h("span", { class: "sample-end" }, h("span", { class: "sample-tag" }, "예시"), fold)),
      h("div", { class: "sample-body" }, body));
    const body_ = box.querySelector(".sample-body");
    body_.inert = true;
    const set = (folded) => { body_.hidden = folded; fold.textContent = folded ? "펼치기" : "접기"; };
    set(localStorage.getItem("sampleFolded") === "1");
    fold.addEventListener("click", () => { localStorage.setItem("sampleFolded", body_.hidden ? "0" : "1"); set(!body_.hidden); });
    return box;
  }

  const schedule = () => frame(h("ul", { class: "sample-list" }, ...ROWS.map((r) => h("li", null,
    h("b", { class: "sample-date" }, shown(dateOf(r.days))),
    h("span", { class: "ag-who" }, h("b", null, r.company), h("small", null, r.role)),
    h("span", { class: "dchip" }, `D-${r.days}`)))));

  const board = () => frame(h("div", { class: "sample-cols" }, ...["진행 중", "제출", "결과"].map((name, i) => h("div", { class: "bcol" },
    h("div", { class: "bcol-h" }, name),
    ...ROWS.filter((r) => r.col === i).map((r) => h("div", { class: "sample-card" }, h("b", null, r.company), h("small", null, r.role)))))));

  const report = () => frame(h("div", { class: "rp-kpis" }, ...[["찾은 공고", "4"], ["제출", "2"], ["서류 통과율", "50%"], ["결과 대기", "1"]]
    .map(([label, value]) => h("div", { class: "rp-kpi" }, h("small", null, label), h("b", null, value)))));

  const lines = (rows) => h("ul", { class: "sample-list doc" }, ...rows.map(([name, text]) => h("li", null, h("b", null, name), h("span", null, text))));
  const resume = () => frame(lines([["소개", "서버 개발을 준비하는 신입이에요"], ["경험", "주문 서버 응답 시간을 1.2초에서 0.3초로 줄였어요"], ["기술", "Java, Spring, MySQL"], ["학력", "OO대학교 컴퓨터공학"]]), "채우면 이렇게 보여요");
  const portfolio = () => frame(lines([["제목", "주문 서버 개선"], ["설명", "동시 주문 500건에서 오류를 없앴어요"], ["링크", "github.com/example/order"]]), "채우면 이렇게 보여요");

  const KINDS = { schedule, board, report, resume, portfolio };
  /* 빈 화면에 바로 펴 둔다. 누를 것 없이 보인다 */
  const preview = (kind) => h("div", { class: "sample-slot" }, KINDS[kind]());

  /* 흐릿한 예시 위에 안내를 얹는다 */
  function ghost(...message) {
    const back = h("div", { class: "rp-ghost-back" },
      h("div", { class: "rp-kpis" }, ...[["찾은 공고", "12"], ["제출", "7"], ["서류 통과율", "40%"], ["결과 대기", "2"]]
        .map(([label, value]) => h("div", { class: "rp-kpi" }, h("small", null, label), h("b", null, value)))),
      ...[100, 62, 44, 20].map((w) => h("i", { style: `width:${w}%` })));
    back.inert = true;
    back.setAttribute("aria-hidden", "true");
    return h("div", { class: "rp-ghost" }, back, h("div", { class: "rp-ghost-msg" }, ...message));
  }

  return { preview, ghost };
})();
