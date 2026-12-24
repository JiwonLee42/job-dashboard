"use strict";
/* 공고 넣기: 버튼은 "분석" 하나다. 설정에서 AI를 연결했으면 AI가 읽고, 아니면 규칙으로 읽어 확인 창을 띄운다. */

const Intake = (() => {
  let timer = null, mode = "claude-code", aiOn = false;

  const fmtSec = (s) => (s < 60 ? `${Math.round(s)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`);

  /* 도구 기록은 보여 주지 않고, 지금 무엇을 하는 중인지만 알려 준다 */
  const STEPS = [[/^(작성|수정)/, "분석 문서 쓰는 중"], [/^검색 중|WebSearch/, "회사 정보 찾는 중"], [/공고 (읽는 중|페이지)|WebFetch|마감·회사/, "공고 읽는 중"], [/^(읽는 중|찾는 중)/, "내 경험 살펴보는 중"]];
  function doing(log) {
    for (let i = log.length - 1; i >= 0; i--) { const hit = STEPS.find(([re]) => re.test(log[i])); if (hit) return hit[1]; }
    return "분석하는 중";
  }

  function paint(job) {
    $("#intakeRun").hidden = false;
    const secs = ((job.finished || Date.now() / 1000) - job.started);
    const st = $("#intakeState");
    const label = job.status === "running" ? `${doing(job.log)} · ${fmtSec(secs)}`
      : job.status === "done" ? `완료 · ${fmtSec(secs)} 걸림` : "실패";
    st.replaceChildren(...(job.status === "running" ? [h("span", { class: "spinner", "aria-hidden": "true" })] : []), label);
    st.dataset.state = job.status;
    let bar = $("#intakeBar");
    if (!bar) { bar = h("div", { class: "load-bar", id: "intakeBar", "aria-hidden": "true" }, h("i")); st.after(bar); }
    bar.hidden = job.status !== "running";
    const box = $("#intakeResult");
    box.hidden = job.status === "running";
    if (job.status !== "running") {
      if (job.error) box.replaceChildren(job.error);
      else { // 긴 보고는 바로 펼치지 않는다
        const report = Markdown.render(job.result || ""), wrap = h("div", { hidden: true }, report);
        box.replaceChildren(h("button", { type: "button", class: "more", onclick: (e) => { wrap.hidden = false; e.currentTarget.remove(); } }, "분석 보고 더 보기"), wrap);
      }
    }
    busy(job.status === "running");
  }

  let running = false;
  /* 빈 입력이거나 분석 중이면 누를 수 없다 */
  function sync() {
    const text = $("#intakeText").value.trim();
    $("#intakeBtn").disabled = !text || running;
    $("#intakeClear").hidden = !text;
    $("#intakeCount").textContent = !text ? "" : /^https?:\/\/\S+$/.test(text) ? "링크를 알아봤어요" : `${text.length.toLocaleString("ko-KR")}자`;
  }

  function busy(on) {
    running = on;
    $("#intakeBtn").replaceChildren(...(on ? [h("span", { class: "spinner", "aria-hidden": "true" }), "분석 중"] : ["분석"]));
    sync();
  }

  async function poll(id) {
    clearTimeout(timer);
    try {
      const job = await api("/api/intake/status", { id });
      paint(job);
      if (job.status === "running") { timer = setTimeout(() => poll(id), 2000); return; }
      if (job.status === "done") {
        if (job.kind !== "revise") $("#intakeText").value = "";
        sync();
        const before = new Set(Job.postings().map((p) => p.id));
        await App.reload("job");
        const added = Job.postings().find((p) => !before.has(p.id));
        // 분석 뒤에도 마감일을 모르면 바로 채우게 한다(앱에 저장된 공고만 고칠 수 있다)
        if (added && String(added.id).startsWith("db:") && added.deadline && added.deadline.kind === "unknown")
          Manual.open({ company: added.company, role: added.role, url: added.url }, { id: added.id });
        toast(job.kind === "revise" ? "분석을 고쳤어요" : added ? "공고를 분석해서 대시보드에 추가했습니다" : "분석을 마쳤어요");
        ask(job);
      } else { toast(job.error || "분석에 실패했습니다", { error: true }); byHand(); }
    } catch (e) { toast(e.message, { error: true }); busy(false); }
  }

  /* 질문 종류에 맞는 입력칸. value() 는 문서에 남길 글자, bad() 는 잘못 적었을 때의 안내 */
  function field(q) {
    const monthOk = (() => { const t = document.createElement("input"); t.type = "month"; return t.type === "month"; })();
    let el;
    if (q.type === "choice") el = h("select", { class: "st-input" }, h("option", { value: "" }, "모르겠어요"), ...q.options.map((o) => h("option", { value: o }, o)));
    else if (q.type === "date") el = h("input", { class: "st-input", type: "date", min: "1990-01-01", max: "2099-12-31" });
    else if (q.type === "month" && monthOk) el = h("input", { class: "st-input", type: "month", min: "1990-01", max: "2099-12" });
    else if (q.type === "month") el = h("input", { class: "st-input", type: "text", inputmode: "numeric", maxlength: "7", placeholder: "예: 2025.07" });
    else if (q.type === "number") el = h("input", { class: "st-input", type: "number", min: "0", step: "1", inputmode: "numeric", placeholder: "숫자만 적어 주세요" });
    else el = h("input", { class: "st-input", type: "text", maxlength: "200", placeholder: "모르면 비워 두세요" });
    const put = (o) => { el.value = q.type === "month" && el.type === "month" ? o.replace(".", "-") : o; el.focus(); };
    const picks = q.type !== "choice" && q.options.length ? h("div", { class: "ask-picks" }, ...q.options.map((o) => h("button", { type: "button", class: "btn-sm", onclick: () => put(o) }, o))) : null;
    return {
      node: h("div", { class: "fld" }, h("label", null, h("span", null, q.q), el), picks), el,
      value: () => (q.type === "month" ? el.value.trim().replace("-", ".") : el.value.trim()),
      bad: () => {
        if (el.validity && !el.validity.valid) return q.type === "number" ? "0 이상의 정수로 적어 주세요" : "날짜를 다시 확인해 주세요";
        if (q.type === "month" && el.type === "text" && el.value.trim() && !/^(19|20)\d\d[.-](0[1-9]|1[0-2])$/.test(el.value.trim())) return "2025.07처럼 적어 주세요";
        return "";
      },
    };
  }

  /* 분석이 못 정한 값은 전용 창에서 받아 공고 폴더에 남긴다 */
  const asked = new Set();
  function ask(job) {
    const qs = job.questions || [];
    if (!qs.length || asked.has(job.id)) return;
    const open = $("dialog[open]"); // 공고 확인 창이 떠 있으면 닫힌 뒤에 묻는다
    if (open) { open.addEventListener("close", () => setTimeout(() => ask(job), 0), { once: true }); return; }
    asked.add(job.id);
    const fields = qs.map(field);
    const msg = h("span", { class: "st-msg st-need", role: "alert" });
    const d = h("dialog", { class: "dlg dlg-settings" });
    const form = h("form", { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const wrong = fields.find((f) => f.bad());
      if (wrong) { msg.textContent = wrong.bad(); wrong.el.focus(); return; }
      const answers = fields.map((f) => f.value());
      if (!answers.some(Boolean)) { msg.textContent = "하나 이상 적어 주세요"; fields[0].el.focus(); return; }
      const ok = form.querySelector(".btn-primary");
      ok.disabled = true;
      try { await api("/api/intake/answers", { id: job.id, answers }); toast("저장했어요"); d.close(); App.reload("job"); }
      catch (err) { msg.textContent = err.message; ok.disabled = false; }
    } }, h("h2", null, "몇 가지만 더 알려 주세요"), ...fields.map((f) => f.node),
      h("div", { class: "dlg-actions" }, msg, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "나중에"),
        h("button", { type: "submit", class: "btn btn-primary" }, "저장")));
    d.append(form);
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal(); fields[0].el.focus();
  }

  /* 붙여 넣은 글은 등록을 마친 뒤에만 비운다. 그사이 새로 적은 글은 두고, 취소하면 그대로 남는다 */
  function clearText(text) {
    const ta = $("#intakeText");
    if (ta.value.trim() !== text) return;
    ta.value = "";
    ta.dispatchEvent(new Event("input"));
  }

  /* AI가 못 읽었으면 붙여 넣은 글에서 읽히는 만큼 채워 직접 등록하게 한다 */
  async function byHand() {
    const text = $("#intakeText").value.trim();
    let r = {};
    if (text) { try { r = await api("/api/posting/parse", { text }); } catch (e) { r = { url: /^https?:\/\//.test(text) ? text : "" }; } }
    Manual.open(r, { onSaved: () => clearText(text) });
  }

  /* AI를 연결하지 않았으면 규칙으로 읽고, 사용자가 확인한 뒤 등록한다 */
  async function submit(e) {
    e.preventDefault();
    const text = $("#intakeText").value.trim();
    if (!text) { $("#intakeText").focus(); return; }
    if (running) return;
    if (aiOn) return analyze();
    busy(true);
    try { const r = await api("/api/posting/parse", { text }); Manual.open(r, { onSaved: () => clearText(text) });
      if (r.notice) toast(r.notice, { error: true });
      refresh();
    }
    catch (err) { toast(err.message, { error: true }); Manual.open({ url: /^https?:\/\//.test(text) ? text : "" }, { onSaved: () => clearText(text) }); }
    busy(false);
  }

  async function start(text) {
    busy(true);
    try {
      const { id } = await api("/api/intake/start", { text });
      paint({ status: "running", log: ["시작"], started: Date.now() / 1000, finished: null });
      poll(id);
    } catch (err) { toast(err.message, { error: true }); busy(false); }
  }

  /* Claude Code·Codex 는 도중에 되물을 수 없으니, 빠진 필수 값은 시작하기 전에 받는다 */
  async function analyze() {
    const text = $("#intakeText").value.trim();
    if (!text) { $("#intakeText").focus(); return; }
    if (mode === "api") return start(text);
    busy(true);
    let r = null;
    try { r = await api("/api/posting/parse", { text }); } catch (e) { r = { url: /^https?:\/\//.test(text) ? text : "" }; }
    busy(false);
    if (!Manual.missing(r).length) return start(text);
    Manual.open(r, { onDone: (v) => start(`${text}\n\n확인한 정보: 회사 ${v.company}, 직무 ${v.role}, 마감 ${v.deadline_date ? `${v.deadline_date} ${v.deadline_time || ""}`.trim() : v.rolling ? "상시채용" : "모름"}`) });
  }

  /* 무료 분석 안내. 남은 횟수는 서버가 알려 준다 */
  const freeText = (left) => left === 0 ? "오늘 무료 분석 3회를 다 썼어요. 분석하면 규칙으로 읽어요"
    : left == null ? "무료 분석은 하루 3회예요" : `무료 분석 3회 중 ${left}회가 남았어요`;

  async function refresh() {
    const s = await (await fetch("/api/intake")).json();
    const p = s.provider;
    mode = p.mode || "claude-code";
    aiOn = !!p.connected && mode !== "none";
    $("#intakeSub").textContent = !aiOn ? (s.free ? freeText(s.left) : "분석하면 회사와 마감일을 읽어 확인 창을 띄워요")
      : mode === "claude-code" ? "분석하면 공고분석, 직무분석과 지원전략까지 작성해줘요"
      : "분석하면 AI가 공고를 읽어 등록해요";
    $("#intakeBtn").title = aiOn ? `${p.name}로 분석` : "";
    return s;
  }

  async function init() {
    $("#intakeForm").addEventListener("submit", submit);
    $("#intakeManual").addEventListener("click", () => Manual.open());
    const ta = $("#intakeText"), grow = () => { ta.style.height = "auto"; ta.style.height = `${Math.min(ta.scrollHeight, 260)}px`; };
    ta.addEventListener("input", grow);
    ta.addEventListener("input", sync);
    $("#intakeClear").addEventListener("click", () => { ta.value = ""; grow(); sync(); ta.focus(); });
    sync();
    $("#intakeText").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit(e); });
    try {
      const s = await refresh();
      if (s.running) { paint(s.running); poll(s.running.id); }
      else if (s.pending) ask(s.pending);
    } catch (e) { /* 서버가 예전 버전이면 조용히 둔다 */ }
  }

  document.addEventListener("DOMContentLoaded", init);
  /* 상세 창에서 시작한 작업을 끝까지 지켜본다 */
  async function follow(body, done, fail) {
    const { id } = await api("/api/intake/start", body);
    const tick = async () => {
      try {
        const job = await api("/api/intake/status", { id });
        if (job.status === "running") { setTimeout(tick, 3000); return; }
        if (job.status !== "done") throw new Error(job.error || "분석에 실패했어요");
        await App.reload("job"); await done(job); ask(job);
      } catch (e) { toast(e.message, { error: true }); if (fail) fail(); }
    };
    setTimeout(tick, 3000);
  }

  /* 공고 한 건을 Claude Code로 깊게 분석(직무분석·지원전략). 끝나면 화면을 다시 읽는다. */
  async function deep(p) {
    const text = p.url || `${p.company} ${p.role} 공고${p.note ? `. 요약: ${p.note}` : ""}`;
    try {
      await follow({ text, deep: true }, () => toast(`${p.company} 분석을 마쳤어요`));
      toast(`${p.company} 깊게 분석을 시작했어요 (몇 분 걸려요)`);
    } catch (e) { toast(e.message, { error: true }); }
  }

  return { refresh, deep, ask, follow };
})();
