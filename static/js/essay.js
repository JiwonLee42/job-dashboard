/* 자소서 조립: 내가 쓴 문단(블록)을 골라 순서를 정하고, 문항·글자수와 함께 프롬프트로 복사한다.
   앱은 문장을 쓰거나 고치지 않는다. 블록 원본은 마크다운 문서(/api/blocks). */
const Essay = (() => {
  const RULE_KEY = "essayRules";
  const DEFAULT_RULES = [
    "내 문장과 표현은 그대로 둔다. 문단 사이 연결과 분량 조정만 한다",
    "없는 경험이나 수치를 만들지 않는다",
    "수정한 부분은 어디인지 표시한다",
    "분량을 넘으면 어느 문단을 줄일지 제안만 한다",
  ].join("\n");
  const num = (v) => Number(String(v || "").replace(/[^\d]/g, "")) || 0;
  const fmt = (n) => n.toLocaleString("ko-KR");

  function prompt({ q, p, d, picked, rules }) {
    const limit = num(q.limit);
    const total = picked.reduce((s, b) => s + b.chars, 0);
    const info = ((d && d.info) || []).slice(0, 5);
    return [
      "아래 자소서 문항에 대한 내 초안이 있다. 내 문장은 바꾸지 말고, 문단 사이 연결과 분량 조정만 해줘.",
      "",
      "[문항]",
      q.question || q.title,
      "",
      `[제한] ${limit ? `${fmt(limit)}자 이내 (지금 조립 분량 ${fmt(total)}자)` : `정해진 제한 없음 (지금 조립 분량 ${fmt(total)}자)`}`,
      "",
      "[공고 요약]",
      `${p.company}${p.role ? ` / ${p.role}` : ""}`,
      ...info.map((x) => `- ${x}`),
      "",
      "[내 문단, 순서대로]",
      ...picked.map((b, i) => `${i + 1}. ${b.text}`),
      "",
      "[규칙]",
      ...rules.split("\n").map((r) => r.trim()).filter(Boolean).map((r) => `- ${r}`),
    ].join("\n");
  }

  async function open(p, d, q) {
    let res;
    try { res = await (await fetch(`/api/blocks?question=${encodeURIComponent(q.question || q.title || "")}`)).json(); }
    catch (e) { toast("블록을 읽지 못했어요", { error: true }); return; }
    const all = res.blocks || [];
    const picked = [];
    let onlyMatch = all.some((b) => b.match);
    const rulesBox = h("textarea", { class: "st-input es-rules", rows: 5, spellcheck: "false" });
    rulesBox.value = localStorage.getItem(RULE_KEY) || DEFAULT_RULES;
    rulesBox.addEventListener("input", () => localStorage.setItem(RULE_KEY, rulesBox.value));
    const candBox = h("ul", { class: "es-list" });
    const pickBox = h("ol", { class: "es-list es-picked" });
    const meter = h("div", { class: "es-meter" });
    const typeLine = h("p", { class: "st-note" });
    const toggle = h("label", { class: "st-check" });
    const cb = h("input", { type: "checkbox", checked: onlyMatch || null });
    cb.addEventListener("change", () => { onlyMatch = cb.checked; paintCand(); });
    toggle.append(cb, h("span", null, "같은 유형만 보기"));

    const limit = num(q.limit);
    const move = (i, dir) => { const j = i + dir; if (j < 0 || j >= picked.length) return; [picked[i], picked[j]] = [picked[j], picked[i]]; paintPick(); };
    const remove = (b) => { picked.splice(picked.indexOf(b), 1); paintCand(); paintPick(); };

    function paintCand() {
      const rows = all.filter((b) => !onlyMatch || b.match);
      candBox.replaceChildren(...(rows.length ? rows.map((b) => {
        const on = picked.includes(b);
        return h("li", { class: "es-item" + (on ? " on" : "") },
          h("button", { type: "button", class: "es-add", "aria-pressed": on ? "true" : "false", onclick: () => { on ? remove(b) : (picked.push(b), paintCand(), paintPick()); } },
            h("span", { class: "es-title" }, b.title),
            h("small", null, [b.type, b.project, b.company, `${fmt(b.chars)}자`].filter(Boolean).join(" · ")),
            h("span", { class: "es-body" }, b.text.length > 120 ? `${b.text.slice(0, 120)}…` : b.text)));
      }) : [h("li", { class: "es-empty" }, "후보가 없어요. 마스터_자소서 문서나 작성본의 문단이 여기에 나와요. 문단 앞에 <!-- block: 유형 | 프로젝트 | 제목 --> 한 줄을 달면 바로 인식해요.")]));
    }

    function paintPick() {
      pickBox.replaceChildren(...(picked.length ? picked.map((b, i) => h("li", { class: "es-item es-sel" },
        h("div", { class: "es-sel-head" }, h("b", null, `${i + 1}. ${b.title}`), h("small", null, `${fmt(b.chars)}자`),
          h("span", { class: "es-ops" },
            h("button", { type: "button", class: "btn-sm", "aria-label": "위로", disabled: i === 0 || null, onclick: () => move(i, -1) }, "↑"),
            h("button", { type: "button", class: "btn-sm", "aria-label": "아래로", disabled: i === picked.length - 1 || null, onclick: () => move(i, 1) }, "↓"),
            h("button", { type: "button", class: "btn-sm", onclick: () => remove(b) }, "빼기"))),
        h("span", { class: "es-body" }, b.text.length > 160 ? `${b.text.slice(0, 160)}…` : b.text))) : [h("li", { class: "es-empty" }, "왼쪽에서 문단을 눌러 담아요.")]));
      const total = picked.reduce((s, b) => s + b.chars, 0);
      const over = limit && total > limit;
      meter.className = "es-meter" + (over ? " over" : "");
      meter.textContent = limit ? `${fmt(total)} / ${fmt(limit)}자${over ? ` · ${fmt(total - limit)}자 초과` : ""}` : `${fmt(total)}자`;
      copyBtn.disabled = !picked.length;
    }

    const copyBtn = h("button", { type: "button", class: "btn btn-primary", onclick: async () => {
      const text = prompt({ q, p, d, picked, rules: rulesBox.value });
      try { await navigator.clipboard.writeText(text); toast("프롬프트를 복사했어요"); } catch (e) { toast("복사하지 못했어요", { error: true }); }
    } }, "프롬프트 복사");

    typeLine.textContent = res.questionType ? `문항 유형: ${res.questionType}` : "";
    const dlg = h("dialog", { class: "dlg dlg-essay" },
      h("h2", null, `${p.company} 자소서 조립`),
      h("p", { class: "es-q" }, q.question || q.title),
      typeLine,
      h("div", { class: "es-cols" },
        h("section", null, h("div", { class: "es-col-head" }, h("b", null, "내 문단"), toggle), candBox),
        h("section", null, h("div", { class: "es-col-head" }, h("b", null, "조립"), meter), pickBox)),
      h("details", { class: "es-rules-box" }, h("summary", null, "프롬프트 규칙 고치기"), rulesBox),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, "닫기"), copyBtn));
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg);
    paintCand(); paintPick();
    dlg.showModal();
  }

  return { open };
})();
