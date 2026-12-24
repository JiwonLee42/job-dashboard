/* 자소서 조립: 왼쪽에서 내 문단을 고르면 오른쪽 종이에 이어진 글로 보인다.
   연결된 AI가 있으면 그 자리에서 문단 사이를 잇고, 없으면 프롬프트를 복사한다.
   문단 원본은 마크다운 문서(/api/blocks)이고 여기서 고치지 않는다. */
const Essay = (() => {
  const RULE_KEY = "essayRules2";
  const DEFAULT_RULES = [
    "첫 두 문장 안에서 문항이 묻는 것에 바로 답한다",
    "내 문장과 표현은 되도록 그대로 두고, 문단이 이어지는 부분과 분량만 손본다",
    "내 문단에 없는 경험, 수치, 성과, 감정은 만들지 않는다",
    "경험은 상황, 문제, 내가 한 행동, 결과, 배운 점 순서로 읽히게 잇는다",
    "팀이 한 일과 내가 한 일을 섞지 않고, 내 것이 아닌 성과를 내 것처럼 쓰지 않는다",
    "짧은 문장을 나열하지 말고 원인과 결과가 드러나게 잇는다",
    "번역투, 구어체, 뻔한 수식어(열정, 시너지, 다양한, 적극적으로)를 더하지 않는다",
    "겹치는 내용은 한 번만 쓰고, 문단 첫머리마다 같은 접속어를 반복하지 않는다",
    "글자 수 제한을 넘기지 않는다. 넘치면 문항과 거리가 먼 내용부터 줄이고, 모자라면 억지로 채우지 않는다",
  ].join("\n");
  const num = (v) => Number(String(v || "").replace(/[^\d]/g, "")) || 0;
  const fmt = (n) => n.toLocaleString("ko-KR");
  const count = (t) => t.replace(/\r\n/g, "\n").length; // 지원 화면은 줄바꿈도 글자로 세는 곳이 있어 넘치지 않게 함께 센다
  const ask = (q) => q.question || q.title || "";
  const squash = (t) => t.replace(/[\s.,!?'"“”‘’]/g, "");
  const icon = (d) => { const s = h("span", { class: "es-ic", "aria-hidden": "true" }); s.innerHTML = `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`; return s; };
  const IC = { up: "M12 19V5M6 11l6-6 6 6", down: "M12 5v14M6 13l6 6 6-6", x: "M6 6l12 12M18 6 6 18", grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" };

  /* 그 공고의 직무분석·지원전략 문서를 글만 뽑아 요청에 싣는다. 문서마다 4,000자까지 */
  async function analysisOf(d) {
    const files = ((d && d.files) || []).filter((rel) => /\.md$/i.test(rel) && /분석|전략/.test(rel.normalize("NFC").split("/").pop())).slice(0, 3);
    const texts = await Promise.all(files.map(async (rel) => {
      try {
        const res = await fetch(`/doc?p=${encodeURIComponent(rel)}`);
        if (!res.ok) return "";
        const text = DocLines.parse(await res.text()).map((l) => (l.type === "row" ? l.texts.join(" / ") : l.text || "")).filter(Boolean).join("\n");
        return `(${rel.split("/").pop().replace(/\.md$/i, "")})\n${text.slice(0, 4000)}`;
      } catch (e) { return ""; }
    }));
    return texts.filter(Boolean).join("\n\n");
  }

  function prompt({ q, p, d, picked, rules, inApp, analysis }) {
    const limit = num(q.limit), total = count(picked.map((b) => b.text).join("\n\n"));
    return [
      "아래 자소서 문항에 쓸 내 문단들이다. 지원 직무의 채용 담당자가 읽는다고 생각하고, 하나의 답변으로 읽히게 이어줘.",
      "", "[문항]", ask(q),
      "", `[제한] ${limit ? `${fmt(limit)}자 이내` : "정해진 제한 없음"} (지금 조립 분량 ${fmt(total)}자)`,
      "", "[공고 요약]", `${p.company}${p.role ? ` / ${p.role}` : ""}`, ...((d && d.info) || []).slice(0, 5).map((x) => `- ${x}`),
      ...(analysis ? ["", "[직무분석과 지원전략: 무엇을 강조할지 고를 때만 참고한다. 여기 적힌 내용을 내 경험이나 성과처럼 쓰지 않는다]", analysis] : []),
      "", "[내 문단, 순서대로]", ...picked.map((b, i) => `${i + 1}. ${b.text}`),
      "", "[규칙]", ...rules.split("\n").map((r) => r.trim()).filter(Boolean).map((r) => `- ${r}`),
      ...(inApp ? ["", "[출력]", "이어진 본문만 출력한다. 제목, 번호, 설명, 수정 표시, 제안은 쓰지 않는다. 바뀐 문장은 앱이 따로 표시한다."] : []),
    ].join("\n");
  }

  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) { // 앱 창에서 클립보드 권한이 막히면 옛 방식으로 복사한다
      const t = h("textarea", { style: "position:fixed;opacity:0" });
      t.value = text; ($("dialog[open]") || document.body).append(t); t.select();
      const ok = document.execCommand("copy"); t.remove();
      if (!ok) { toast("복사하지 못했어요", { error: true }); return; }
    }
    toast(done);
  }

  let active = null; // 화면 안에 띄운 조립기. 다른 공고로 바꾸면 저장하고 멈춘다
  const leave = () => { if (active) { active(); active = null; } };

  async function open(p, d, first, host) {
    const questions = d && d.questions && d.questions.length ? d.questions : [first];
    let ai = { connected: false, mode: "none" };
    try { ai = (await (await fetch("/api/intake")).json()).provider; } catch (e) { /* 연결 상태를 몰라도 조립은 된다 */ }
    const hasAi = ai.connected && ai.mode !== "none";
    let q, key, limit, all = [], picked = [], tab, find, view, result, source, status, seconds, drag = null, timer = null, turn = 0;

    const tabsBox = h("div", { class: "es-qs", role: "tablist", "aria-label": "문항 고르기" });
    const qText = h("p", { class: "es-q" });
    const search = h("input", { type: "search", class: "es-find", placeholder: "문단 찾기", "aria-label": "문단 찾기" });
    search.addEventListener("input", () => { find = search.value.trim(); paintSource(); });
    const filters = h("div", { class: "dk-segs", role: "tablist", "aria-label": "문단 나눠 보기" });
    const list = h("ul", { class: "es-src" });
    const views = h("div", { class: "dk-segs es-views", role: "tablist", "aria-label": "글 나눠 보기" });
    const meter = h("div", { class: "es-meter" });
    const paper = h("div", { class: "es-paper", tabindex: "0", "aria-label": "이어진 글" });
    const foot = h("footer", { class: "es-foot" });
    const rules = h("textarea", { class: "st-input es-rules", rows: 5, spellcheck: "false", "aria-label": "AI에게 줄 규칙" });
    rules.value = localStorage.getItem(RULE_KEY) || DEFAULT_RULES;
    rules.addEventListener("input", () => localStorage.setItem(RULE_KEY, rules.value));
    const ruleBox = h("div", { class: "es-rulebox", hidden: true }, rules);

    const draft = () => picked.map((b) => b.text).join("\n\n");
    const own = (id, text) => ({ id, own: true, kind: "직접", title: "직접 쓴 글", project: "", company: "", text, orig: "", chars: count(text) });
    // 고친 글은 이 문항에만 남긴다. 원본 문단 문서는 바꾸지 않는다
    let editing = null, later = null, timerSave = null;
    const flush = () => { clearTimeout(timerSave); if (later) { api("/api/essay/save", later).catch((e) => toast(e.message, { error: true })); later = null; } };
    const save = (wait = 0) => {
      later = { key, ids: picked.map((b) => b.id), texts: Object.fromEntries([...all, ...picked.filter((b) => b.own)].filter((b) => b.text !== b.orig).map((b) => [b.id, b.text])) };
      clearTimeout(timerSave);
      if (wait) timerSave = setTimeout(flush, wait); else flush();
    };
    const setText = (b, text) => { b.text = text; b.chars = count(text); };
    const changed = () => { view = "draft"; save(); paint(); };
    const add = (b, at = picked.length) => { if (!picked.includes(b)) { picked.splice(at, 0, b); changed(); } };
    const drop = (b) => { picked.splice(picked.indexOf(b), 1); changed(); };
    const move = (from, to) => { if (to < 0 || to >= picked.length) return; picked.splice(to, 0, picked.splice(from, 1)[0]); changed(); };

    const TABS = [["all", "전체", () => true], ["match", "추천", (b) => b.match], ["para", "문단", (b) => b.kind !== "경험"], ["exp", "경험", (b) => b.kind === "경험"]];

    /* ---------- 왼쪽: 내 문단 ---------- */
    function paintSource() {
      filters.replaceChildren(...TABS.map(([id, name, hit]) => h("button", { type: "button", role: "tab", "aria-selected": String(tab === id), onclick: () => { tab = id; paintSource(); } }, `${name} ${all.filter(hit).length}`)));
      const hit = TABS.find((t) => t[0] === tab)[2];
      const rows = all.filter((b) => (find ? `${b.title} ${b.project} ${b.company} ${b.text}`.includes(find) : hit(b))).sort((a, b) => picked.includes(a) - picked.includes(b) || Boolean(b.match) - Boolean(a.match));
      list.replaceChildren(...(rows.length ? rows.map((b) => {
        const on = picked.includes(b), toggle = () => (on ? drop(b) : add(b));
        const el = h("li", { class: `es-card${on ? " on" : ""}`, role: "button", tabindex: "0", "aria-pressed": String(on), draggable: String(!on), onclick: toggle },
          h("span", { class: "es-card-h" }, h("span", null, on ? null : h("i", { class: "es-drag", "aria-hidden": "true" }, "⠿ "), h("i", { class: `es-kind${b.kind === "경험" ? " is-exp" : ""}` }, b.kind === "경험" ? "경험" : "문단"), b.title), h("small", null, on ? "담음" : `${fmt(b.chars)}자`)),
          h("span", { class: "es-card-t" }, b.text),
          b.project || b.company ? h("small", null, [b.project, b.company].filter(Boolean).join(", ")) : null);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); const again = [...list.children][rows.indexOf(b)]; if (again) again.focus(); } });
        el.addEventListener("dragstart", (e) => { drag = { b }; e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", b.title); });
        el.addEventListener("dragend", endDrag);
        return el;
      }) : [h("li", { class: "es-none" }, find ? "찾는 문단이 없어요." : tab === "match" ? "이 문항과 같은 유형의 문단이 없어요. 문단이나 경험에서 골라 보세요." : "아직 문단이 없어요. 자소서 문서에 쓴 문단이 여기에 나와요.")]));
    }

    /* 공고의 경험 순서대로, 같은 유형 문단을 글자 제한 안에서 담는다 */
    function fill() {
      const rank = (b) => { const i = ((d && d.experiences) || []).findIndex((x) => b.project && x.name.includes(b.project)); return i < 0 ? 99 : i; };
      const pool = all.filter((b) => b.match).sort((a, b) => (a.kind === "경험") - (b.kind === "경험") || rank(a) - rank(b));
      let sum = 0; picked = [];
      for (const b of pool) { if (picked.length === 3) break; if (limit && sum + b.chars > limit) continue; picked.push(b); sum += b.chars; }
      if (picked.length) changed(); else toast("이 문항에 맞는 문단이 없어요. 왼쪽에서 직접 골라 주세요.");
    }

    /* ---------- 오른쪽: 이어진 글 ---------- */
    const clearMarks = () => paper.querySelectorAll(".before, .after").forEach((e) => e.classList.remove("before", "after"));
    const endDrag = () => { drag = null; clearMarks(); paper.classList.remove("over"); };
    const slot = (e) => { // 놓을 자리: 커서보다 아래에 가운데가 있는 첫 문단 앞
      const items = [...paper.querySelectorAll(".es-para")];
      const i = items.findIndex((el) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      return { items, i: i < 0 ? items.length : i };
    };
    paper.addEventListener("dragover", (e) => {
      if (!drag) return;
      e.preventDefault(); clearMarks(); paper.classList.add("over");
      const { items, i } = slot(e);
      if (items[i]) items[i].classList.add("before"); else if (items.length) items[items.length - 1].classList.add("after");
    });
    paper.addEventListener("dragleave", (e) => { if (!paper.contains(e.relatedTarget)) { clearMarks(); paper.classList.remove("over"); } });
    paper.addEventListener("drop", (e) => {
      if (!drag) return;
      e.preventDefault();
      const { i } = slot(e), from = drag; endDrag();
      if (from.b) add(from.b, i); else move(from.i, i > from.i ? i - 1 : i);
    });

    function writeOwn() {
      const b = own(`own:${Date.now()}`, "");
      picked.push(b); editing = b; view = "draft"; paintPaper();
    }

    function editEl(b) {
      const area = h("textarea", { class: "st-input es-edit", "aria-label": `${b.title} 편집` });
      area.value = b.text;
      const fit = () => { area.style.height = "auto"; area.style.height = `${area.scrollHeight + 2}px`; };
      const size = h("small", null, `${fmt(b.chars)}자`);
      area.addEventListener("input", () => { setText(b, area.value); size.textContent = `${fmt(b.chars)}자`; fit(); paintMeter(); save(400); });
      requestAnimationFrame(() => { fit(); area.focus(); });
      return h("div", { class: "es-para editing" }, area,
        h("div", { class: "es-acts" }, size,
          b.own ? h("button", { type: "button", class: "btn", onclick: () => { editing = null; drop(b); } }, "빼기") : h("button", { type: "button", class: "btn", onclick: () => { setText(b, b.orig); save(); editing = null; paint(); } }, "원래대로"),
          h("button", { type: "button", class: "btn btn-primary", onclick: () => { editing = null; if (b.own && !b.text.trim()) return drop(b); flush(); paint(); } }, "완료")));
    }

    const head = (b) => h("span", { class: "es-blockhead" }, h("i", { class: b.kind === "경험" ? "is-exp" : "" }, b.own ? "직접" : b.kind === "경험" ? "경험" : "문단"), h("b", null, b.title), b.project || b.company ? h("small", null, [b.project, b.company].filter(Boolean).join(", ")) : null);

    function paraEl(b, i) {
      if (editing === b) return editEl(b);
      const act = (d2, label, fn, off) => h("button", { type: "button", "aria-label": label, title: label, disabled: off || null, onclick: fn }, icon(d2));
      const grip = h("span", { class: "es-grip", title: "끌어서 순서 바꾸기" }, icon(IC.grip));
      const el = h("div", { class: "es-para", draggable: "true" }, grip, head(b), h("p", null, b.text),
        h("div", { class: "es-ops" }, h("small", null, `${fmt(b.chars)}자`), h("button", { type: "button", class: "es-editbtn", onclick: () => { editing = b; paintPaper(); } }, "편집하기"), act(IC.up, "위로", () => move(i, i - 1), i === 0), act(IC.down, "아래로", () => move(i, i + 1), i === picked.length - 1), act(IC.x, "빼기", () => drop(b))));
      el.addEventListener("dragstart", (e) => { drag = { i }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.title); e.dataTransfer.setDragImage(el, 12, 12); });
      el.addEventListener("dragend", endDrag);
      return el;
    }

    /* 원래 문단에 없던 문장만 색으로 표시한다 */
    function resultEls() {
      const base = squash(source || "");
      return result.split(/\n\s*\n/).filter((t) => t.trim()).map((t) => h("p", { class: "es-out" }, ...(t.match(/[^.!?]+[.!?]*\s*|[.!?]+\s*/g) || [t]).map((s) => {
        const k = squash(s);
        return k && !base.includes(k) ? h("mark", null, s) : s;
      })));
    }

    function paintMeter() {
      const showResult = view === "result", running = status === "running";
      const total = showResult ? (running ? 0 : count(result)) : count(draft()), over = limit && total > limit;
      meter.className = `es-meter${over ? " over" : ""}`;
      meter.replaceChildren(h("span", null, limit ? `${fmt(total)} / ${fmt(limit)}자` : `${fmt(total)}자`),
        ...(limit ? [h("span", { class: "wt", "aria-hidden": "true" }, h("i", { style: `width:${Math.min(100, (total / limit) * 100)}%` }))] : []),
        ...(over ? [h("span", null, `${fmt(total - limit)}자 넘음`)] : []));
    }

    function paintPaper() {
      const running = status === "running", showResult = view === "result";
      views.hidden = !result && !running;
      views.replaceChildren(...[["draft", "내 문단"], ["result", "AI가 이은 글"]].map(([id, name]) => h("button", { type: "button", role: "tab", "aria-selected": String(view === id), onclick: () => { view = id; paintPaper(); } }, name)));
      paintMeter();

      if (showResult && running) paper.replaceChildren(h("div", { class: "es-wait", role: "status" }, h("span", { class: "spinner", "aria-hidden": "true" }), h("p", null, "문단 사이를 잇고 있어요"), h("small", null, `${seconds}초 지남. 창을 닫아도 계속돼요.`)));
      else if (showResult) paper.replaceChildren(...resultEls(), h("p", { class: "es-legend" }, h("mark", null, "색칠한 문장"), "은 내 문단에 없던 문장이에요. 제출 전에 확인해 주세요."));
      else if (picked.length) paper.replaceChildren(...picked.map(paraEl));
      else paper.replaceChildren(h("div", { class: "es-start" }, h("p", null, "왼쪽에서 문단을 누르면 여기에 이어져요."), h("button", { type: "button", class: "btn btn-primary", onclick: fill }, "어울리는 문단으로 채우기")));

      const ask = (label) => h("button", { type: "button", class: "es-btn es-btn-ai", title: hasAi ? `고른 블록과 이 공고의 분석 문서가 ${ai.name}(으)로 전송돼요` : "AI를 연결하면 쓸 수 있어요", disabled: (hasAi && (!picked.length || running)) || null,
        onclick: () => { if (hasAi) generate(); else { if (dlg.close) dlg.close(); toast("기본 제공은 공고 분석만 해요. 자소서는 Claude Code, Codex, API Key 중에 골라 주세요"); Settings.open(); } } }, label);
      const edit = h("button", { type: "button", class: "es-btn es-btn-prompt", "aria-expanded": String(!ruleBox.hidden), onclick: () => { ruleBox.hidden = !ruleBox.hidden; paintPaper(); if (!ruleBox.hidden) rules.focus(); } }, ruleBox.hidden ? "프롬프트 수정하기" : "프롬프트 닫기");
      foot.replaceChildren(edit, ...(showResult
        ? [h("button", { type: "button", class: "es-btn", disabled: running || null, onclick: () => copy(result, "본문을 복사했어요") }, "본문 복사"), ask("AI로 다시 요청하기")]
        : [h("button", { type: "button", class: "es-btn", onclick: writeOwn }, "직접 작성하기"), h("button", { type: "button", class: "es-btn es-btn-copy", disabled: !picked.length || null, onclick: () => copy(draft(), "본문을 복사했어요") }, "본문 복사"), ask("AI로 작성 요청하기")]));
    }

    const paint = () => { paintSource(); paintPaper(); };

    /* ---------- AI ---------- */
    async function generate() {
      const at = turn;
      try { await api("/api/essay/start", { key, prompt: prompt({ q, p, d, picked, rules: rules.value, inApp: true, analysis: await analysisOf(d) }), source: draft() }); }
      catch (e) { toast(e.message, { error: true }); return; }
      if (at !== turn) return;
      ruleBox.hidden = true; status = "running"; seconds = 0; view = "result"; paintPaper();
      watch();
    }
    function watch() {
      clearTimeout(timer);
      const at = turn;
      timer = setTimeout(async () => {
        let s;
        try { s = await api("/api/essay/get", { key }); } catch (e) { s = { status: "failed", error: e.message, result }; }
        if (at !== turn) return; // 그사이 다른 문항으로 갔거나 창을 닫았다
        ({ status, seconds } = s);
        if (status === "running") { if (view === "result") paintPaper(); watch(); return; }
        ({ result, source } = { result: s.result || "", source: s.source || "" });
        if (status === "failed") { toast(s.error || "잇지 못했어요", { error: true }); if (!result) view = "draft"; }
        paintPaper();
      }, 1000);
    }

    /* ---------- 문항 바꾸기 ---------- */
    async function load(next) {
      const at = ++turn; clearTimeout(timer); flush();
      let blocks, saved;
      const twin = questions.slice(0, Math.max(0, questions.indexOf(next))).filter((x) => ask(x) === ask(next)).length;
      const nextKey = `${p.id}|${ask(next)}${twin ? `|${twin}` : ""}`;
      try {
        [blocks, saved] = await Promise.all([fetch(`/api/blocks?question=${encodeURIComponent(ask(next))}`).then((r) => { if (!r.ok) throw new Error("문단을 읽지 못했어요"); return r.json(); }), api("/api/essay/get", { key: nextKey })]);
      } catch (e) { toast(e.message, { error: true }); return false; }
      if (at !== turn) return false;
      q = next; key = nextKey; limit = num(q.limit); all = blocks.blocks || [];
      editing = null;
      all.forEach((b) => { b.orig = b.text; const mine = (saved.texts || {})[b.id]; if (mine != null) setText(b, mine); });
      picked = (saved.ids || []).map((id) => (id.startsWith("own:") ? own(id, (saved.texts || {})[id] || "") : all.find((b) => b.id === id))).filter((b) => b && (!b.own || b.text));
      ({ result, source, status, seconds } = saved);
      view = result || status === "running" ? "result" : "draft";
      tab = "all"; find = ""; search.value = "";
      tabsBox.hidden = questions.length < 2;
      tabsBox.replaceChildren(...questions.map((x, i) => h("button", { type: "button", role: "tab", "aria-selected": String(x === q), title: ask(x), onclick: () => load(x) }, `문항 ${i + 1}`)));
      qText.textContent = ask(q);
      paint(); list.scrollTop = 0; paper.scrollTop = 0;
      if (status === "running") watch();
      return true;
    }

    const dlg = h(host ? "div" : "dialog", { class: `dlg-essay${host ? " es-inline" : ""}`, "aria-label": `${p.company} 자소서 쓰기` },
      h("header", { class: "es-head" }, h("h2", null, p.company, host && p.role ? h("small", null, p.role) : null), tabsBox, host ? null : h("button", { type: "button", class: "es-close", "aria-label": "닫기", onclick: () => dlg.close() }, icon(IC.x))),
      qText,
      h("p", { class: "es-guide" }, "왼쪽 문단을 끌어서 오른쪽에 놓아 보세요. 눌러도 담기고, 담은 문단은 ⠿를 끌어 순서를 바꿔요."),
      h("div", { class: "es-work" },
        h("section", { class: "es-left", "aria-label": "내 문단" }, h("h3", { class: "es-title" }, "내 문단"), search, filters, list),
        h("section", { class: "es-right", "aria-label": "이어진 글" }, h("div", { class: "es-bar" }, h("h3", { class: "es-title" }, "내 자소서"), meter, views), paper, ruleBox, foot)));
    dlg.addEventListener("close", () => { flush(); turn++; clearTimeout(timer); dlg.remove(); });
    if (!(await load(first))) return;
    if (host) {
      leave();
      if (!host.isConnected) return;
      host.replaceChildren(dlg);
      active = () => { flush(); turn++; clearTimeout(timer); };
      return;
    }
    document.body.append(dlg);
    dlg.showModal();
  }

  return { open, leave };
})();
