"use strict";
/* 인턴관리: 업무/ 폴더의 근무 기록(허브·일지·트러블슈팅·성과)을 한곳에서 보고, 눌러서 옵시디언으로 연다. */

const Intern = (() => {
  const data = () => state.intern;
  const ok = () => data() && data().exists;

  async function openToday() {
    const w = window.open("about:blank", "_blank");
    try {
      const r = await api("/api/intern/log", { date: todayIso() });
      const d = noteLink(r.ref, "job", "");
      if (w) { w.location.href = d.href; setTimeout(() => w.close(), 1500); } else location.href = d.href;
      if (r.created || r.studyCreated) toast(`${[r.created && "업무 일지", r.studyCreated && "공부 일지"].filter(Boolean).join("와 ")}를 만들었습니다`);
      await App.reload("intern");
    } catch (err) {
      if (w) w.close();
      toast(err.message, { error: true });
    }
  }

  const docLink = (d, cls = "btn") => noteA(d.ref, "job", "", { class: cls }, d.title);

  function render() {
    const page = $("#page-intern");
    if (!ok()) {
      page.replaceChildren(card("인턴관리", "업무 폴더를 찾지 못했습니다", h("div", { class: "note-empty" }, `찾은 위치: ${data() && data().dir ? data().dir : "없음"}`)));
      return;
    }
    const d = data(), today = todayIso(), done = d.logDates.includes(today);
    const month = today.slice(0, 7), monthN = d.logDates.filter((x) => x.startsWith(month)).length;
    let streak = 0;
    for (let day = startOfDay(state.now), first = true; ; day = addDays(day, -1)) {
      if (d.logDates.includes(iso(day))) streak++; else if (!first) break;
      first = false;
    }

    const head = h("section", { class: "card home-start", id: "internHead" },
      h("div", { class: "hs-text" }, h("h2", null, "인턴관리"), h("p", { class: "card-sub" }, `인턴 근무 기록 · 일지 연속 ${streak}일 · 이번 달 ${monthN}일`)),
      h("div", { class: "summary-actions" },
        h("button", { type: "button", class: "btn btn-primary btn-lg", onclick: openToday }, done ? "오늘 업무 일지 열기" : "오늘 업무 일지 쓰기"),
        ...d.docs.filter((x) => x.title.startsWith("허브")).map((x) => docLink(x, "btn btn-lg"))));

    const tiles = h("div", { class: "tiles" },
      tile({ color: "pink", value: streak, unit: "일", label: "일지 연속", delta: done ? "오늘 기록 완료" : "오늘 3줄만 써요" }),
      tile({ color: "orange", value: d.duty, unit: "건", label: "담당 업무·기여도", delta: d.duty ? "허브 표에 쌓은 줄 수" : "허브 표에 한 줄 적어보세요" }),
      tile({ color: "green", value: d.results, unit: "건", label: "성과 불릿", delta: d.results ? "경력기술서로 옮길 수 있어요" : "성과 로그에 적어보세요" }),
      tile({ color: "purple", value: d.troubleTotal, unit: "건", label: "트러블슈팅", delta: "원인·전후 수치까지 쓰면 포트폴리오감" }));

    const todayWork = (state.study && state.study.daily.find((x) => x.date === today) || { work: [] }).work;
    const input = h("input", { type: "text", class: "inline-input", maxlength: 200, placeholder: "오늘 한 일 한 줄 (Enter) — 데일리의 ‘업무 일지’ 칸에 들어가요", "aria-label": "오늘 업무 한 줄" });
    input.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" || e.isComposing || !input.value.trim()) return;
      e.preventDefault();
      const text = input.value.trim(); input.disabled = true;
      try { await api("/api/study/log", { date: today, items: [text], section: "업무" }); input.value = ""; await App.reload(); toast("오늘 데일리의 업무 일지에 적었습니다"); }
      catch (err) { toast(err.message, { error: true }); } finally { input.disabled = false; }
    });
    const quick = card("오늘 업무 한 줄", "공부 데일리의 ‘## 업무 일지’ 칸에 바로 기록돼요", h("div", { class: "card-b" }, input,
      todayWork.length ? h("ul", { class: "sd-items", style: "margin-top:10px" }, todayWork.map((t) => h("li", null, t))) : h("p", { class: "day-empty", style: "padding:8px 0 0" }, "아직 적은 게 없어요")));
    const docs = card("문서", "눌러서 옵시디언으로 열기", h("div", { class: "card-b" }, h("div", { class: "sd-meta" }, d.docs.map((x) => docLink(x, "doc-chip")))));
    const logs = card("최근 업무 일지", "하루 3줄 · 업무/일지",
      d.logs.length ? h("div", null, d.logs.map((l) => h("div", { class: "study-day" },
        h("div", { class: "sd-date" }, h("b", null, mdw(parseDate(l.date)))),
        h("div", null, l.items.length ? h("ul", { class: "sd-items" }, l.items.map((t) => h("li", null, t))) : h("p", { class: "sd-empty" }, "적힌 항목 없음"),
          noteA(l.ref, "job", "", { class: "doc-chip" }, "열기"))))) : h("p", { class: "empty-note" }, "아직 업무 일지가 없어요. 위 버튼으로 오늘 것부터 만들어보세요."));
    const tr = card("트러블슈팅", d.troubleTotal ? `최근 ${d.troubles.length}건` : "문제를 풀면 템플릿으로 남겨두세요",
      d.troubles.length ? h("div", { class: "card-b" }, h("div", { class: "sd-meta" }, d.troubles.map((t) => noteA(t.ref, "job", "", { class: "doc-chip" }, h("span", null, t.title))))) : h("p", { class: "empty-note" }, "아직 없어요"));
    page.replaceChildren(head, quick, tiles, h("div", { class: "grid grid-3-2" }, logs, h("div", { class: "stack" }, docs, tr)));
  }

  Pages.intern = { render, show: () => {} };
  return { ok };
})();
