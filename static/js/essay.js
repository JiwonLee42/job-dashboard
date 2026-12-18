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
            h("small", null, [b.kind === "경험" ? "경험 확정본" : b.type, b.project, b.company, `${fmt(b.chars)}자`].filter(Boolean).join(" · ")),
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

    /* 끌어서 순서 바꾸기·담기. 버튼은 그대로 두어 키보드와 터치에서도 쓸 수 있다 */
    let drag = null;
    const clearMarks = () => pickBox.querySelectorAll(".drop-before, .drop-after").forEach((e) => e.classList.remove("drop-before", "drop-after"));
    const indexAt = (li, e) => { const items = [...pickBox.querySelectorAll(".es-sel")]; const i = items.indexOf(li); if (i < 0) return items.length; const r = li.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? i : i + 1; };
    const dropAt = (idx) => {
      if (!drag) return;
      if (drag.b) { if (!picked.includes(drag.b)) picked.splice(idx, 0, drag.b); }
      else { const [b] = picked.splice(drag.i, 1); picked.splice(idx > drag.i ? idx - 1 : idx, 0, b); }
      drag = null; paintCand(); paintPick();
    };
    function wire() {
      candBox.querySelectorAll(".es-item").forEach((li, n) => {
        const rows = all.filter((b) => !onlyMatch || b.match); const b = rows[n];
        if (!b || picked.includes(b)) return;
        li.draggable = true;
        li.addEventListener("dragstart", (e) => { drag = { b }; e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", b.title); li.classList.add("dragging"); });
        li.addEventListener("dragend", () => { drag = null; li.classList.remove("dragging"); clearMarks(); pickBox.classList.remove("drop-on"); });
      });
      pickBox.querySelectorAll(".es-sel").forEach((li, i) => {
        li.draggable = true;
        li.addEventListener("dragstart", (e) => { drag = { i }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); li.classList.add("dragging"); });
        li.addEventListener("dragend", () => { drag = null; li.classList.remove("dragging"); clearMarks(); });
        li.addEventListener("dragover", (e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); clearMarks(); li.classList.add(indexAt(li, e) === i ? "drop-before" : "drop-after"); });
        li.addEventListener("drop", (e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); dropAt(indexAt(li, e)); });
      });
    }
    pickBox.addEventListener("dragover", (e) => { if (!drag) return; e.preventDefault(); pickBox.classList.add("drop-on"); });
    pickBox.addEventListener("dragleave", (e) => { if (!pickBox.contains(e.relatedTarget)) pickBox.classList.remove("drop-on"); });
    pickBox.addEventListener("drop", (e) => { if (!drag) return; e.preventDefault(); pickBox.classList.remove("drop-on"); dropAt(picked.length); });
    candBox.addEventListener("dragover", (e) => { if (drag && !drag.b) e.preventDefault(); });  // 조립에서 후보 쪽으로 끌면 빼기
    candBox.addEventListener("drop", (e) => { if (drag && !drag.b) { e.preventDefault(); const [b] = picked.splice(drag.i, 1); drag = null; paintCand(); paintPick(); } });

    /* 이 공고의 경험 우선순위(지원전략)대로, 같은 유형 후보를 글자 제한 안에서 담는다. 문장은 만들지 않는다 */
    const autoPick = () => {
      const rank = (b) => { const i = ((d && d.experiences) || []).findIndex((x) => b.project && x.name.includes(b.project)); return i < 0 ? 99 : i; };
      const pool = all.filter((b) => b.match).sort((a, b) => rank(a) - rank(b) || (a.kind === "경험") - (b.kind === "경험"));
      picked.length = 0;
      let sum = 0;
      for (const b of pool) { if (picked.length >= 3) break; if (limit && sum + b.chars > limit) continue; picked.push(b); sum += b.chars; }
      if (!picked.length) toast("담을 후보가 없어요");
      paintCand(); paintPick();
    };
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
        h("section", null, h("div", { class: "es-col-head" }, h("b", null, "조립"), h("button", { type: "button", class: "btn-sm", onclick: autoPick }, "자동으로 담기"), meter), pickBox)),
      h("details", { class: "es-rules-box" }, h("summary", null, "프롬프트 규칙 고치기"), rulesBox),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, "닫기"), copyBtn));
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg);
    const _pc = paintCand, _pp = paintPick;
    paintCand = () => { _pc(); wire(); }; paintPick = () => { _pp(); wire(); };
    paintCand(); paintPick();
    dlg.showModal();
  }

  return { open };
})();
