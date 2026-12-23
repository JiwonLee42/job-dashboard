"use strict";
/* 공고 넣기: 기본은 AI 없이 읽어 확인 창을 띄운다. AI를 연결한 사람은 "AI로 분석"으로 job-application-intake 스킬을 돌릴 수 있다. */

const Intake = (() => {
  let timer = null, mode = "claude-code";

  const fmtSec = (s) => (s < 60 ? `${Math.round(s)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`);

  function paint(job) {
    $("#intakeRun").hidden = false;
    const secs = ((job.finished || Date.now() / 1000) - job.started);
    const st = $("#intakeState");
    const label = job.status === "running" ? `분석 중 · ${fmtSec(secs)} 경과${mode === "api" ? " (보통 몇 초)" : " (보통 2~5분)"}`
      : job.status === "done" ? `완료 · ${fmtSec(secs)} 걸림` : "실패";
    st.replaceChildren(...(job.status === "running" ? [h("span", { class: "spinner", "aria-hidden": "true" })] : []), label);
    st.dataset.state = job.status;
    let bar = $("#intakeBar");
    if (!bar) { bar = h("div", { class: "load-bar", id: "intakeBar", "aria-hidden": "true" }, h("i")); st.after(bar); }
    bar.hidden = job.status !== "running";
    $("#intakeLog").replaceChildren(...job.log.slice(-8).map((l) => h("li", null, l)));
    const box = $("#intakeResult");
    box.hidden = job.status === "running";
    if (job.status !== "running") {
      if (job.error) box.replaceChildren(job.error);
      else box.replaceChildren(Markdown.render(job.result || ""));
    }
    busy(job.status === "running");
  }

  function busy(on) {
    const ai = $("#intakeAi");
    ai.disabled = on;
    ai.replaceChildren(...(on ? [h("span", { class: "spinner", "aria-hidden": "true" }), "분석 중"] : ["AI로 분석"]));
  }

  async function poll(id) {
    clearTimeout(timer);
    try {
      const job = await api("/api/intake/status", { id });
      paint(job);
      if (job.status === "running") { timer = setTimeout(() => poll(id), 2000); return; }
      if (job.status === "done") {
        $("#intakeText").value = "";
        const before = new Set(Job.postings().map((p) => p.id));
        await App.reload("job");
        const added = Job.postings().find((p) => !before.has(p.id));
        if (added) Focus.select(added); // 방금 넣은 공고를 옆에 바로 띄운다
        toast("공고를 분석해서 대시보드에 추가했습니다");
      } else toast(job.error || "분석에 실패했습니다", { error: true });
    } catch (e) { toast(e.message, { error: true }); busy(false); }
  }

  /* 기본 등록: AI 없이 규칙으로 읽고, 사용자가 확인한 뒤 등록한다 */
  async function submit(e) {
    e.preventDefault();
    const text = $("#intakeText").value.trim();
    if (!text) { $("#intakeText").focus(); return; }
    $("#intakeBtn").disabled = true;
    try { const r = await api("/api/posting/parse", { text }); $("#intakeText").value = ""; Manual.open(r); }
    catch (err) { toast(err.message, { error: true }); Manual.open({ url: /^https?:\/\//.test(text) ? text : "" }); }
    $("#intakeBtn").disabled = false;
  }

  async function analyze() {
    const text = $("#intakeText").value.trim();
    if (!text) { $("#intakeText").focus(); return; }
    busy(true);
    try {
      const { id } = await api("/api/intake/start", { text });
      paint({ status: "running", log: ["시작"], started: Date.now() / 1000, finished: null });
      poll(id);
    } catch (err) { toast(err.message, { error: true }); busy(false); }
  }

  async function refresh() {
    const s = await (await fetch("/api/intake")).json();
    const p = s.provider;
    mode = p.mode || "claude-code";
    $("#intakeSub").textContent = "회사와 마감일을 읽어 확인 창을 띄워요";
    const ai = $("#intakeAi");
    ai.hidden = !p.connected || mode === "none"; // AI를 연결한 사람에게만 보인다
    ai.title = ai.hidden ? "" : `${p.name}로 분석`;
    return s;
  }

  async function init() {
    $("#intakeForm").addEventListener("submit", submit);
    $("#intakeAi").addEventListener("click", analyze);
    $("#intakeManual").addEventListener("click", () => Manual.open());
    const ta = $("#intakeText"), grow = () => { ta.style.height = "auto"; ta.style.height = `${Math.min(ta.scrollHeight, 260)}px`; };
    ta.addEventListener("input", grow);
    $("#intakeText").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit(e); });
    try {
      const s = await refresh();
      if (s.running) { paint(s.running); poll(s.running.id); }
    } catch (e) { /* 서버가 예전 버전이면 조용히 둔다 */ }
  }

  document.addEventListener("DOMContentLoaded", init);
  /* 공고 한 건을 Claude Code로 깊게 분석(직무분석·지원전략). 끝나면 화면을 다시 읽는다. */
  async function deep(p) {
    const text = p.url || `${p.company} ${p.role} 공고${p.note ? `. 요약: ${p.note}` : ""}`;
    try {
      const { id } = await api("/api/intake/start", { text, deep: true });
      toast(`${p.company} 깊게 분석을 시작했어요 (몇 분 걸려요)`);
      const tick = async () => {
        try {
          const job = await api("/api/intake/status", { id });
          if (job.status === "running") { setTimeout(tick, 3000); return; }
          if (job.status === "done") { await App.reload("job"); toast(`${p.company} 분석을 마쳤어요`); }
          else toast(job.error || "분석에 실패했어요", { error: true });
        } catch (e) { toast(e.message, { error: true }); }
      };
      setTimeout(tick, 3000);
    } catch (e) { toast(e.message, { error: true }); }
  }

  return { refresh, deep };
})();
