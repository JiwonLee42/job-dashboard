"use strict";
/* 설정 창: 공고 넣기에 쓸 AI를 Claude Code 또는 API 중에서 고른다. */
const Settings = (() => {
  const ICON = {
    ai: '<path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z"/>',
    look: '<circle cx="12" cy="12" r="7"/><path d="M12 5v14a7 7 0 0 0 0-14z" fill="currentColor"/>',
    talk: '<path d="M5 6h14v10H10l-4 3v-3H5z"/>',
    bell: '<path d="M7 16v-5a5 5 0 0 1 10 0v5l1.500 2h-13zM10.500 20h3"/>',
    help: '<circle cx="12" cy="12" r="8"/><path d="M9.8 9.6a2.3 2.3 0 1 1 3.2 2.1c-.7.3-1 .8-1 1.5M12 16.4v.1"/>',
  };
  const icon = (name) => {
    const el = h("span", { class: `pf-ic ${name}`, "aria-hidden": "true" });
    el.innerHTML = `<svg viewBox="0 0 24 24">${ICON[name]}</svg>`;
    return el;
  };
  // 묶음 하나: 제목 + 줄들. 줄은 왼쪽에 이름, 오른쪽에 조작.
  const group = (title, ...rows) => h("section", { class: "pf-group" }, title ? h("h3", null, title) : null, h("div", { class: "pf-card" }, ...rows));
  const row = (label, sub, control, cls = "") => h("label", { class: `pf-row ${cls}` }, h("span", { class: "pf-label" }, label, sub ? h("small", null, sub) : null), control);
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast("명령을 복사했어요"); } catch (e) { toast("복사하지 못했어요", { error: true }); } };

  async function open(page = "ai") {
    let s;
    try { s = await (await fetch("/api/settings")).json(); } catch (e) { toast("설정을 불러오지 못했어요", { error: true }); return; }
    let provider = s.provider;
    const a = s.api;
    let presetId = a.preset;

    const vendor = h("select", { class: "pf-select", onchange: () => pickPreset(vendor.value) },
      ...Object.entries(s.presets).map(([id, p]) => h("option", { value: id, selected: id === a.preset || null }, `${p.label}${(s.keys[id] || {}).hasKey && !p.nokey ? " · 키 저장됨" : ""}`)));
    const key = h("input", { class: "pf-input", type: "password", autocomplete: "off" });
    const model = h("input", { class: "pf-input", type: "text", value: a.model, placeholder: "deepseek-chat" });
    const base = h("input", { class: "pf-input", type: "text", value: a.base_url, placeholder: "https://api.deepseek.com" });
    const keyRow = row("API 키", null, key);
    const vendorRow = row("업체", " ", vendor);
    function pickPreset(id, initial) {
      presetId = id;
      const p = s.presets[id], k = s.keys[id] || {};
      if (!initial) { base.value = p.base_url; model.value = p.model; }
      key.value = "";
      keyRow.hidden = !!p.nokey;
      key.placeholder = k.hasKey && !p.nokey ? `저장됨 ····${k.tail}${k.fromEnv ? " (환경변수)" : ""}` : "키를 붙여 넣으세요";
      vendorRow.querySelector("small").textContent = p.note || "";
    }

    const MODES = [
      ["claude-code", "Claude Code", s.claudeCode ? "API 키 없이 · 몇 분 걸리고 구독 사용량을 써요" : "claude 명령을 찾지 못했어요. 설치하고 로그인해 주세요"],
      ["codex", "Codex", s.codex ? "API 키 없이 · ChatGPT 구독 사용량을 써요. 직무분석 문서는 만들지 않아요" : "codex 명령을 찾지 못했어요. 설치하고 로그인해 주세요"],
      ["api", "API", "몇 초 · 공고 한 건에 1원 안팎"],
      ["none", "AI 없이", "규칙으로 읽고 등록 전에 직접 고쳐요"],
    ];
    const modeRows = MODES.map(([id, title, sub]) => row(title, sub,
      h("input", { type: "radio", class: "pf-radio", name: "prov", value: id, checked: provider === id || null, onchange: () => { provider = id; paint(); } })));
    const auto = h("input", { type: "checkbox", role: "switch", class: "pf-switch", checked: s.autoDeep || null, disabled: !s.claudeCode || null });
    const apiGroup = group("API",
      vendorRow, keyRow, row("모델", null, model), row("주소", null, base),
      row("직무분석·지원전략 자동 작성", "등록한 뒤 Claude Code가 이어서 써요", auto));
    const apiNote = h("p", { class: "pf-foot-note" }, "키는 이 컴퓨터에만 저장돼요. 분석할 때는 공고 본문만, 자소서는 'AI로 잇기'를 누를 때 고른 문단만 보내요.");
    function paint() { apiGroup.hidden = apiNote.hidden = provider !== "api"; }

    const themeRow = row("테마", null, h("select", { class: "pf-select", onchange: (e) => setTheme(e.target.value) },
      ...[["system", "시스템"], ["light", "라이트"], ["dark", "다크"]].map(([v, n]) => h("option", { value: v, selected: themeChoice() === v || null }, n))));

    const al = await (await fetch("/api/alerts")).json();
    const saveAlerts = async () => { try { await api("/api/alerts/save", { on: alOn.checked, days: Number(alDays.value) }); toast("알림 설정을 저장했어요"); } catch (e) { toast(e.message, { error: true }); } };
    const alOn = h("input", { type: "checkbox", role: "switch", class: "pf-switch", checked: al.on || null, onchange: saveAlerts });
    const alDays = h("select", { class: "pf-select", onchange: saveAlerts },
      ...[[0, "당일만"], [1, "하루 전부터"], [3, "3일 전부터"], [7, "7일 전부터"]].map(([v, n]) => h("option", { value: v, selected: al.days === v || null }, n)));
    const alTest = h("button", { type: "button", class: "btn btn-sm", disabled: !al.available || null, onclick: async () => {
      try { await api("/api/alerts/test", {}); toast("테스트 알림을 보냈어요"); } catch (e) { toast(e.message, { error: true }); }
    } }, "보내기");

    const PAGES = [
      ["ai", "AI 연결", [group("공고를 읽는 방법", ...modeRows), apiGroup, apiNote]],
      ["bell", "알림", [group("마감 알림", row("마감 알림 받기", "아직 안 낸 공고를 macOS 알림으로 알려 줘요", alOn), row("언제부터", null, alDays), row("테스트 알림", al.available ? null : "실행 프로그램에서만 보낼 수 있어요", alTest)),
        h("p", { class: "pf-foot-note" }, "앱이 켜져 있는 동안 확인하고, 같은 공고는 하루에 한 번만 알려요.")]],
      ["look", "화면", [group(null, themeRow)]],
      ["talk", "말로 시키기", [group("Claude Code",
        h("div", { class: "pf-block" }, h("p", null, "터미널에 한 번 붙여 넣으면 “이 공고 넣어 줘”처럼 말로 시킬 수 있어요."),
          h("pre", null, s.mcp), h("button", { type: "button", class: "btn btn-sm", onclick: () => copy(s.mcp) }, "명령 복사"))),
        group("Codex", h("div", { class: "pf-block" }, h("pre", null, s.mcpCodex), h("button", { type: "button", class: "btn btn-sm", onclick: () => copy(s.mcpCodex) }, "명령 복사")))]],
      ["help", "도움말", [group(null, row("사용 가이드", "어디까지 했는지 확인해요",
        h("button", { type: "button", class: "btn btn-sm", onclick: () => { d.close(); Guide.open(); } }, "열기")))]],
    ];

    const msg = h("span", { class: "st-msg", role: "status" });
    const foot = h("footer", { class: "pf-foot" }, msg,
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"),
      h("button", { type: "button", class: "btn btn-primary", onclick: save }, "저장"));
    const title = h("h2"), body = h("div", { class: "pf-body" });
    const tabs = PAGES.map(([id, name]) => h("button", { type: "button", role: "tab", class: "pf-tab", onclick: () => show(id) }, icon(id), name));
    function show(id) {
      const i = PAGES.findIndex((p) => p[0] === id);
      tabs.forEach((b, n) => b.setAttribute("aria-selected", String(n === i)));
      title.textContent = PAGES[i][1];
      body.replaceChildren(...PAGES[i][2]);
      body.scrollTop = 0;
      foot.hidden = id !== "ai";
    }
    const d = h("dialog", { class: "dlg dlg-prefs", "aria-label": "설정" },
      h("nav", { class: "pf-nav", role: "tablist", "aria-label": "설정 항목" }, h("p", null, "설정"), ...tabs),
      h("div", { class: "pf-main" },
        h("header", { class: "pf-head" }, title, h("button", { type: "button", class: "pf-close", "aria-label": "닫기", onclick: () => d.close() }, "✕")),
        body, foot));
    let saving = false;
    async function save() {
      if (saving) return;
      saving = true;
      try {
        await api("/api/settings/save", { provider, autoDeep: auto.checked, api: { preset: presetId, base_url: base.value, model: model.value, key: key.value } });
        toast("설정을 저장했어요"); d.close();
        Intake.refresh();
      } catch (e) { msg.textContent = e.message; }
      saving = false;
    }
    d.addEventListener("close", () => d.remove());
    document.body.append(d); pickPreset(a.preset, true); paint(); show(page); d.showModal();
  }
  return { open };
})();

/* 처음 열었을 때 보이는 사용 가이드. 세 단계를 그림으로 보여 주고, 이미 한 단계는 실제 상태를 읽어 표시한다.
   (사이드바, 설정의 도움말, ⌘K 에서 다시 볼 수 있다) */
const Guide = (() => {
  const KEY = "guideSeen";
  const getJson = async (u) => { try { return await (await fetch(u)).json(); } catch (e) { return null; } };
  const goTab = (name) => [...document.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim() === name)?.click();

  async function state() {
    const [job, ver, essays] = await Promise.all([getJson("/api/job"), getJson("/api/versions"), getJson("/api/blocks?question=")]);
    return {
      posts: job && job.postings ? job.postings.length : 0,
      blocks: Array.isArray(essays) ? essays.length : essays && essays.blocks ? essays.blocks.length : 0,
      saved: ver && ver.versions ? ver.versions.length : 0,
    };
  }

  const bar = (w) => h("i", { class: "gd-bar", style: `width:${w}%` });
  const art = (...kids) => h("div", { class: "gd-art", "aria-hidden": "true" }, ...kids);
  const ART = {
    post: () => art(h("div", { class: "gd-field" }, h("span", null, "공고 링크"), bar(52)), h("span", { class: "gd-arrow" }, "↓"),
      h("div", { class: "gd-line" }, bar(52), h("em", null, "D-7"))),
    essay: () => art(h("div", { class: "gd-pick" }, "지원 동기"), h("div", { class: "gd-pick" }, "문제 해결"),
      h("div", { class: "gd-line" }, bar(70), h("em", null, "642 / 700"))),
    docs: () => art(h("div", { class: "gd-ver on" }, h("b", null, "v2"), bar(58)), h("div", { class: "gd-ver" }, h("b", null, "v1"), bar(44)),
      h("div", { class: "gd-steps" }, h("em", null, "서류"), h("span", null, "›"), h("em", { class: "off" }, "면접"), h("span", null, "›"), h("em", { class: "off" }, "최종"))),
  };

  async function open() {
    localStorage.setItem(KEY, "1");
    const s = await state();
    let d;
    const close = (then) => () => { d.close(); then(); };
    const steps = [
      { art: "post", done: s.posts, title: "공고 넣기", text: "링크나 본문을 붙여 넣으면 회사와 마감일을 읽어요.", note: `${s.posts}건 등록됨` },
      { art: "essay", done: s.blocks, title: "자소서 쓰기", text: "써 둔 문단을 끌어다 놓고 글자 수를 맞춰요.", note: `문단 ${s.blocks}개 있음` },
      { art: "docs", done: s.saved, title: "제출본 남기기", text: "공고마다 낸 문서와 전형 일정이 남아요.", note: `버전 ${s.saved}개 기록됨` },
    ];
    d = h("dialog", { class: "dlg dlg-guide", "aria-label": "사용 가이드" },
      h("button", { type: "button", class: "pf-close gd-x", "aria-label": "닫기", onclick: () => d.close() }, "✕"),
      h("h2", null, "공고부터 제출본까지, 여기서 챙겨요"),
      h("p", { class: "gd-sub" }, "세 단계면 마감일과 낸 서류를 놓치지 않아요."),
      h("ol", { class: "gd-cards" }, ...steps.map((r, i) => h("li", null, ART[r.art](),
        h("b", null, h("span", { class: "gd-num" }, `${i + 1}`), r.title), h("p", null, r.text), r.done ? h("small", null, `✓ ${r.note}`) : null))),
      h("div", { class: "gd-actions" },
        h("button", { type: "button", class: "btn btn-primary", onclick: close(() => Focus.openIntake()) }, "공고 넣기"),
        h("button", { type: "button", class: "btn", onclick: close(() => goTab("서류")) }, "서류 보기")),
      h("div", { class: "gd-connect" },
        h("div", null, h("b", null, "Claude Code·Codex에 연결하기"), h("p", null, "대화로 공고를 넣고 고칠 수 있어요")),
        h("button", { type: "button", class: "btn btn-primary", onclick: close(() => Settings.open("talk")) }, "MCP 연결")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal();
  }
  /* 화면 위 안내: 어둡게 덮고 실제 자리만 밝혀 번호를 붙인다. 처음 켰을 때와 사이드바의 사용 가이드에서 연다 */
  const TIPS = [
    { at: "#intakeForm", side: "below", text: ["공고 링크를 ", "붙여 넣으면", " 마감일을 읽어요"] },
    { at: "#deskSide", side: "left", text: ["고른 공고의 ", "자소서와 제출 완료", "는 여기서 해요"] },
    { at: '.nav-item[data-jobtab="docs"]', side: "under-nav", text: ["제출한 파일은 ", "서류", "에 모여요"] },
  ];

  function tour() {
    localStorage.setItem(KEY, "1");
    if (document.querySelector(".dlg-tour")) return;
    Job.setTab("now"); window.scrollTo(0, 0);
    const layer = h("div", { class: "tr-layer" });
    const ok = h("button", { type: "button", class: "tr-ok", onclick: () => d.close() }, "확인");
    const d = h("dialog", { class: "dlg-tour", "aria-label": "사용 가이드" }, layer,
      h("div", { class: "tr-foot" }, h("h2", null, "커리어보드, 이렇게 시작하세요"), h("div", { class: "tr-acts" },
        h("button", { type: "button", class: "tr-connect", onclick: () => { d.close(); Settings.open("talk"); } }, "Claude Code·Codex 연결하기"), ok)));
    const place = () => {
      const W = innerWidth, H = innerHeight;
      let n = 0;
      const marks = TIPS.flatMap((tip) => {
        const r = document.querySelector(tip.at)?.getBoundingClientRect();
        if (!r || !r.width || r.right <= 0 || r.left >= W || r.top >= H - 60) return []; // 화면에 없는 자리는 건너뛴다
        const num = ++n;
        const hole = h("div", { class: "tr-hole", style: `left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${Math.min(r.height, H - r.top - 12) + 12}px` });
        const pos = tip.side === "left" && r.left > 330 ? `right:${W - r.left + 24}px;top:${r.top + Math.min(r.height, H - r.top) / 2 - 30}px;text-align:right`
          : tip.side === "under-nav" ? `left:${r.left}px;top:${r.bottom + 190}px;max-width:${Math.max(150, r.width)}px`
          : `left:${r.left + 8}px;top:${Math.min(r.bottom, H - 90) + 22}px`;
        return [hole, h("p", { class: "tr-tip", style: pos }, h("b", null, `${num}`), h("span", null, tip.text[0], h("em", null, tip.text[1]), tip.text[2]))];
      });
      const NS = "http://www.w3.org/2000/svg";
      const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); el.append(...kids); return el; };
      const holes = marks.filter((m) => m.className === "tr-hole").map((m) => svg("rect", { x: m.style.left, y: m.style.top, width: m.style.width, height: m.style.height, rx: 18, fill: "black" }));
      const col = document.querySelector("#intakeForm").getBoundingClientRect(), foot = d.querySelector(".tr-foot");
      foot.style.left = `${col.left + col.width / 2}px`; foot.style.maxWidth = `${Math.max(280, col.width)}px`; // 오른쪽 카드와 겹치지 않게 가운데 열에 맞춘다
      layer.replaceChildren(svg("svg", { class: "tr-shade", "aria-hidden": "true" },
        svg("mask", { id: "trMask" }, svg("rect", { width: "100%", height: "100%", fill: "white" }), ...holes),
        svg("rect", { width: "100%", height: "100%", fill: "rgb(6 20 32 / .86)", mask: "url(#trMask)" })), ...marks);
    };
    addEventListener("resize", place);
    d.addEventListener("close", () => { removeEventListener("resize", place); d.remove(); });
    document.body.append(d); d.showModal(); place(); ok.focus();
  }

  document.addEventListener("DOMContentLoaded", () => { if (!localStorage.getItem(KEY)) setTimeout(() => Docs.start(tour), 700); });
  return { open, tour };
})();

/* 공고 직접 추가 · 확인 창. AI 없이 모드에서는 규칙으로 읽은 값을 채워 보여 주고, 사용자가 고쳐서 등록한다. */
const Manual = (() => {
  /* 회사·직무·마감일은 꼭 채운다(마감이 없으면 상시채용에 체크). onDone 이 있으면 저장하지 않고 값만 돌려준다 */
  const missing = (v) => [!v.company && "회사", !v.role && "직무", !v.deadline_date && !v.rolling && "마감일"].filter(Boolean);

  function open(pre = {}, { onDone, id } = {}) {
    const f = (label, el) => h("label", { class: "mn-row" }, h("span", null, label), el);
    const company = h("input", { class: "st-input", type: "text", value: pre.company || "", placeholder: "회사명" });
    const role = h("input", { class: "st-input", type: "text", value: pre.role || "", placeholder: "직무" });
    const date = h("input", { class: "st-input", type: "date", value: pre.deadline_date || "" });
    const time = h("input", { class: "st-input", type: "time", value: pre.deadline_time || "" });
    const rolling = h("input", { type: "checkbox", checked: pre.rolling || null });
    const url = h("input", { class: "st-input", type: "url", value: pre.url || "", placeholder: "https://..." });
    const need = missing(pre);
    const found = need.length && (pre.found || onDone || id) ? h("p", { class: "st-note" }, (onDone || id ? "" : "몇 가지만 더 알려 주세요: ") + need.join(", "))
      : pre.found ? h("p", { class: "st-note" }, "읽은 값을 확인하고 등록해 주세요") : null;
    const msg = h("span", { class: "st-msg", role: "alert" });
    const d = h("dialog", { class: "dlg dlg-settings" }, h("h2", null, onDone || id ? "몇 가지만 더 알려 주세요" : "공고 등록"), found,
      f("회사 *", company), f("직무 *", role), f("마감일 *", h("div", { class: "mn-dt" }, date, time)),
      f("", h("label", { class: "st-check" }, rolling, h("span", null, "상시·수시채용 (마감일 없음)"))), f("링크", url),
      h("div", { class: "dlg-actions" }, msg, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"),
        h("button", { type: "button", class: "btn btn-primary", onclick: async (ev) => {
          const me = ev.currentTarget;
          if (me.disabled) return;
          const v = { company: company.value.trim(), role: role.value.trim(), deadline_date: date.value || null, deadline_time: time.value || null, rolling: rolling.checked, url: url.value.trim() || null };
          const left = missing(v);
          if (left.length) { msg.textContent = `${left.join(", ")} 채워 주세요`; return; }
          if (onDone) { d.close(); return onDone(v); }
          me.disabled = true;
          try {
            if (id) await api("/api/posting/update", { id, ...v });
            else await api("/api/posting/add", { ...v, summary: pre.summary || "" });
            toast(id ? "저장했어요" : "공고를 등록했어요"); d.close(); App.reload("job");
          } catch (e) { msg.textContent = e.message; me.disabled = false; }
        } }, onDone ? "분석 시작" : id ? "저장" : "등록")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal(); (need.includes("회사") ? company : need.includes("직무") ? role : need.includes("마감일") ? date : company).focus();
  }
  return { open, missing };
})();
