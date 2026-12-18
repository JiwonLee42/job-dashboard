"use strict";
/* 루틴: 매일 반복하는 습관 체크. 홈 화면의 한 섹션으로 붙는다(독립된 페이지가 아니다). */

const Routine = (() => {
  const ok = () => state.routine && state.routine.exists;
  const data = () => state.routine;

  async function reload() { await App.reload("routine"); }

  async function toggle(r) {
    try { await api("/api/routine/toggle", { name: r.name, date: data().today, done: !r.done }); }
    catch (err) { toast(err.message, { error: true }); }
    await reload();
  }

  async function add(name) {
    try {
      await api("/api/routine/add", { name });
      await reload();
      toast(`‘${name}’ 루틴을 추가했습니다`, { undo: () => api("/api/routine/remove", { name }).then(reload).catch((e) => toast(e.message, { error: true })) });
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  async function remove(r) {
    try {
      await api("/api/routine/remove", { name: r.name });
      await reload();
      toast(`‘${r.name}’ 루틴을 지웠습니다`, { undo: () => add(r.name) });
    } catch (err) {
      toast(err.message, { error: true });
      await reload();
    }
  }

  function row(r) {
    return h("div", { class: `task${r.done ? " done" : ""}` },
      h("button", { type: "button", class: "cb", role: "checkbox", "aria-checked": r.done, "aria-label": `${r.name} 완료`, onclick: () => toggle(r) }, icon("check")),
      h("div", { class: "task-text" }, r.name, h("small", null, r.streak ? `연속 ${r.streak}일` : "오늘부터 시작해보세요")),
      h("button", { type: "button", class: "x-btn", "aria-label": `${r.name} 삭제`, title: "삭제", onclick: () => remove(r) }, icon("x")));
  }

  function addForm() {
    const input = h("input", { type: "text", maxlength: 40, autocomplete: "off", placeholder: "새 루틴 이름 (Enter)", "aria-label": "새 루틴 이름" });
    return h("form", {
      class: "goal-add",
      onsubmit: async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        input.disabled = true;
        try { await add(name); input.value = ""; } finally { input.disabled = false; input.focus(); }
      },
    }, input, h("button", { type: "submit", class: "btn btn-sm-fill" }, "추가"));
  }

  function buildCard() {
    if (!ok()) {
      // 파일이 아직 없어도 여기서 추가하면 자동으로 만들어진다(옵시디언 볼트 자체를 못 찾을 때만 진짜 오류)
      return card("루틴", "아직 루틴 파일이 없어요", h("div", { class: "card-b" },
        h("p", { class: "day-empty" },
          `첫 루틴을 추가하면 만들어집니다. ${data() && data().dir ? `위치: ${data().dir}` : "옵시디언 볼트를 찾지 못했다면 --routine-dir 로 지정하세요."}`),
        addForm()));
    }
    const d = data(), list = d.routines;
    const body = h("div", { class: "card-b" },
      list.length ? h("div", { class: "today-list" }, list.map(row)) : h("p", { class: "day-empty" }, "아직 루틴이 없어요. 아래에서 추가해보세요."),
      addForm());
    return card("루틴", `매일 체크 · 이번 주 달성률 ${d.weekRate}%`, body, {
      actions: d.ref !== undefined ? noteA(d.ref, "routine", d.path, { class: "btn btn-sm-fill" }, "노트 열기") : null,
    });
  }

  return { ok, buildCard };
})();
