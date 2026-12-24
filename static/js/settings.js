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

  const shortCmd = (cmd) => String(cmd || "").replace(/'(?:\/|[A-Za-z]:)[^']*'|"(?:\/|[A-Za-z]:)[^"]*"|(?<= )(?:\/|[A-Za-z]:\\)\S+/g,
    (p) => `…/${p.replace(/^['"]|['"]$/g, "").split(/[\\/]/).pop()}`);

  async function open(page = "ai") {
    let s;
    try { s = await (await fetch("/api/settings")).json(); } catch (e) { toast("설정을 불러오지 못했어요", { error: true }); return; }
    let provider = s.provider;
    const a = s.api;
    let presetId = a.preset;

    const vendor = h("select", { class: "pf-select", onchange: () => pickPreset(vendor.value) },
      ...Object.entries(s.presets).map(([id, p]) => h("option", { value: id, selected: id === a.preset || null }, `${p.label}${(s.keys[id] || {}).hasKey && !p.nokey ? " · 키 저장됨" : ""}`)));
    const key = h("input", { class: "pf-input", type: "password", autocomplete: "off" });
    // 고를 모델이 정해진 업체는 목록에서, 나머지는 직접 적는다. model 은 저장할 값을 들고 있다
    const model = h("input", { class: "pf-input", type: "text", value: a.model, placeholder: "모델 이름" });
    const pick = h("select", { class: "pf-select", "aria-label": "모델", onchange: () => { model.value = pick.value; } });
    const modelBox = h("div", null, pick, model);
    function fillModels(list) {
      const names = [...new Set([...(list || []), model.value].filter(Boolean))];
      pick.hidden = !names.length; model.hidden = !!names.length; // 주소를 직접 넣는 업체만 처음에 이름을 적는다
      pick.replaceChildren(...names.map((m) => h("option", { value: m, selected: m === model.value || null }, m)));
    }
    const base = h("input", { class: "pf-input", type: "text", value: a.base_url, placeholder: "https://api.deepseek.com" });
    const keyRow = row("API 키", null, key);
    const vendorRow = row("업체", " ", vendor);
    function pickPreset(id, initial) {
      presetId = id;
      const p = s.presets[id], k = s.keys[id] || {};
      if (!initial) { base.value = p.base_url; model.value = p.model; }
      fillModels(p.models || [p.model]);
      api("/api/llm/models", { preset: id }).then((r) => { if (presetId === id && r.models.length) fillModels(r.models); }).catch(() => {});
      key.value = "";
      keyRow.hidden = !!p.nokey;
      key.placeholder = k.hasKey && !p.nokey ? `저장됨 ····${k.tail}${k.fromEnv ? " (환경변수)" : ""}` : "키를 붙여 넣으세요";
      vendorRow.querySelector("small").textContent = p.note || "";
    }

    const freeSub = (left) => left === 0 ? "오늘 3회를 다 썼어요. 내일 다시 쓸 수 있어요"
      : `${left == null ? "하루 3회 무료로 분석해요" : `오늘 3회 중 ${left}회 남았어요`}. 공고 내용은 분석 서버로 보내요`;
    const MODES = [
      ["free", "기본 제공", s.free ? freeSub(null) : "하루 3회 무료 분석을 준비 중이에요", !s.free],
      ["claude-code", "Claude Code", s.claudeCode ? "API 키 없이 Claude Code 구독 사용량을 사용해요." : "claude 명령을 찾지 못했어요. 설치하고 로그인해 주세요."],
      ["codex", "Codex", s.codex ? "API 키 없이, ChatGPT 구독 사용량을 사용해요." : "codex 명령을 찾지 못했어요. 설치하고 로그인해 주세요."],
      ["api", "API Key", "한 건에 몇 원 정도 들 수 있어요."],
      ["none", "AI 없이", "규칙으로 읽고 등록 전에 직접 수정해요."],
    ];
    const modeRows = MODES.map(([id, title, sub, off]) => row(title, sub,
      h("input", { type: "radio", class: "pf-radio", name: "prov", value: id, checked: provider === id || null, disabled: off || null, onchange: () => { provider = id; paint(); } })));
    if (s.free) fetch("/api/free").then((r) => r.json()).then((r) => { const el = modeRows[0].querySelector("small"); if (el) el.textContent = freeSub(r.left); }).catch(() => {});
    const auto = h("input", { type: "checkbox", role: "switch", class: "pf-switch", checked: s.autoDeep || null, disabled: !s.claudeCode || null });
    const apiGroup = group("API",
      vendorRow, keyRow, row("모델", null, modelBox), row("주소", null, base),
      row("직무분석·지원전략 자동 작성", "등록한 뒤 Claude Code가 이어서 써요", auto));
    const apiNote = h("p", { class: "pf-foot-note" }, "키는 이 컴퓨터에만 저장돼요. 분석할 때는 공고 본문만, 자소서는 'AI로 잇기'를 누를 때 고른 문단만 보내요.");
    // Claude Code 와 Codex 는 연결 명령을 한 번 복사해야 설정이 끝난다
    const command = () => ({ "claude-code": s.mcp, codex: s.mcpCodex })[provider];
    const copiedKey = () => `connectCopied:${provider}`;
    let copiedNow = false;
    const cmdText = h("pre");
    const cmdBtn = h("button", { type: "button", class: "btn btn-sm", onclick: async () => {
      try { await navigator.clipboard.writeText(command()); }
      catch (e) { // 클립보드 권한이 없는 창에서는 전체 명령을 잠깐 넣어 두고 복사한다
        const box = h("textarea", { class: "sr-only" });
        box.value = command();
        cmdBtn.after(box); box.select();
        const done = document.execCommand("copy");
        box.remove();
        if (!done) return toast("복사하지 못했어요", { error: true });
      }
      localStorage.setItem(copiedKey(), "1"); copiedNow = true;
      toast("명령을 복사했어요"); changed();
    } }, "명령 복사");
    const cmdGroup = group("연결 명령", h("div", { class: "pf-block" },
      h("p", null, "말로 시키고 싶으면 터미널에 한 번 붙여 넣어 주세요. 안 해도 저장돼요"), cmdText, cmdBtn));
    function paint() {
      apiGroup.hidden = apiNote.hidden = provider !== "api";
      cmdGroup.hidden = !command();
      cmdText.textContent = shortCmd(command());
    }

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

    const updateBtn = h("button", { type: "button", class: "btn btn-sm", onclick: async () => {
      updateBtn.disabled = true;
      try {
        const r = await api("/api/update/check", {});
        if (r.latest) { updateBtn.replaceWith(h("a", { class: "btn btn-sm", href: r.url, target: "_blank", rel: "noopener" }, `${r.latest} 받기`)); return; }
        toast(r.failed ? "확인하지 못했어요. 잠시 뒤에 다시 해 주세요" : "최신 버전이에요", { error: r.failed });
      } catch (e) { toast(e.message, { error: true }); }
      updateBtn.disabled = false;
    } }, "업데이트 확인");

    const PAGES = [
      ["ai", "AI 연결", [group("공고를 읽는 방법", ...modeRows), cmdGroup, apiGroup, apiNote]],
      ["bell", "알림", [group("마감 알림", row("마감 알림 받기", "아직 안 낸 공고를 macOS 알림으로 알려 줘요", alOn), row("언제부터", null, alDays), row("테스트 알림", al.available ? null : "설치한 앱에서만 보낼 수 있어요. 지금 화면에서는 눌리지 않아요", alTest)),
        h("p", { class: "pf-foot-note" }, "앱이 켜져 있는 동안 확인하고, 같은 공고는 하루에 한 번만 알려요.")]],
      ["look", "화면", [group(null, themeRow)]],
      ["talk", "말로 시키기", [group("Claude Code",
        h("div", { class: "pf-block" }, h("p", null, "터미널에 한 번 붙여 넣으면 “이 공고 넣어 줘”처럼 말로 시킬 수 있어요."),
          h("pre", null, shortCmd(s.mcp)), h("button", { type: "button", class: "btn btn-sm", onclick: () => copy(s.mcp) }, "명령 복사"))),
        group("Codex", h("div", { class: "pf-block" }, h("pre", null, shortCmd(s.mcpCodex)), h("button", { type: "button", class: "btn btn-sm", onclick: () => copy(s.mcpCodex) }, "명령 복사")))]],
      ["help", "도움말", [group(null, row("사용 가이드", "어디까지 했는지 확인해요",
        h("button", { type: "button", class: "btn btn-sm", onclick: () => { d.close(); Guide.open(); } }, "열기"))),
        group("앱 정보", row("버전", s.version, s.store ? null : updateBtn),
          row("문의", "ljw56b@gmail.com", h("button", { type: "button", class: "btn btn-sm", onclick: () => copy("ljw56b@gmail.com") }, "주소 복사")),
          row("개인정보처리방침", null, h("a", { class: "btn btn-sm", href: "https://job-dashboard-landing.vercel.app/privacy.html", target: "_blank", rel: "noopener" }, "보기")))]],
    ];

    const msg = h("span", { class: "st-msg", role: "status" });
    const payload = () => ({ provider, autoDeep: auto.checked, api: { preset: presetId, base_url: base.value, model: model.value, key: key.value } });
    const saveBtn = h("button", { type: "button", class: "btn btn-primary", onclick: save }, "저장");
    let before = "";
    function changed() {
      saveBtn.disabled = JSON.stringify(payload()) === before && !copiedNow;
    }
    const foot = h("footer", { class: "pf-foot" }, msg,
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"),
      saveBtn);
    const title = h("h2"), body = h("div", { class: "pf-body" });
    const tabs = PAGES.map(([id, name]) => h("button", { type: "button", role: "tab", class: "pf-tab", onclick: () => show(id) }, icon(id), name));
    function show(id) {
      const i = PAGES.findIndex((p) => p[0] === id);
      tabs.forEach((b, n) => b.setAttribute("aria-selected", String(n === i)));
      title.textContent = PAGES[i][1];
      body.replaceChildren(...PAGES[i][2]);
      body.scrollTop = 0;
      foot.hidden = id !== "ai";
      sessionStorage.setItem("settingsPage", id);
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
        await api("/api/settings/save", payload());
        toast("설정을 저장했어요"); d.close();
        Intake.refresh();
        if (typeof Job !== "undefined" && Job.tab() === "essay") Job.setTab("essay"); // 자소서 버튼이 새 연결을 바로 쓴다
      } catch (e) { msg.textContent = e.message; }
      saving = false;
    }
    d.addEventListener("close", () => { sessionStorage.removeItem("settingsPage"); d.remove(); });
    document.body.append(d); pickPreset(a.preset, true); paint(); show(page);
    before = JSON.stringify(payload()); changed();
    d.addEventListener("input", changed); d.addEventListener("change", changed);
    d.showModal();
  }
  document.addEventListener("DOMContentLoaded", () => {
    const page = sessionStorage.getItem("settingsPage");
    if (page) setTimeout(() => open(page), 300);
  });
  return { open };
})();

/* 처음 열었을 때 보이는 사용 가이드. 세 단계를 그림으로 보여 주고, 이미 한 단계는 실제 상태를 읽어 표시한다.
   (사이드바, 설정의 도움말, ⌘K 에서 다시 볼 수 있다) */
const Guide = (() => {
  const KEY = "guideSeen";
  const getJson = async (u) => { try { return await (await fetch(u)).json(); } catch (e) { return null; } };
  const goTab = (name) => [...document.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim() === name)?.click();

  async function state() {
    const [job, ver] = await Promise.all([getJson("/api/job"), getJson("/api/versions")]);
    return {
      posts: job && job.postings ? job.postings.length : 0,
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
    docs: () => art(h("div", { class: "gd-ver on" }, h("b", null, "v2"), bar(58)), h("div", { class: "gd-ver" }, h("b", null, "v1"), bar(44))),
    result: () => art(h("div", { class: "gd-steps" }, h("em", null, "서류"), h("span", null, "›"), h("em", { class: "off" }, "면접"), h("span", null, "›"), h("em", { class: "off" }, "최종"))),
  };

  async function open() {
    localStorage.setItem(KEY, "1");
    const s = await state();
    let d;
    const close = (then) => () => { d.close(); then(); };
    const steps = [
      { art: "post", done: s.posts, title: "공고 넣기", text: "링크나 본문을 붙여 넣으면 회사와 마감일을 읽어요.", note: `${s.posts}건 등록됨` },
      { art: "docs", done: s.saved, title: "서류 남기기", text: "올린 이력서와 포트폴리오의 지난 버전이 남아요.", note: `버전 ${s.saved}개 기록됨` },
      { art: "result", done: 0, title: "결과 기록하기", text: "서류, 면접, 최종 결과를 눌러서 남겨요.", note: "" },
    ];
    d = h("dialog", { class: "dlg dlg-guide", "aria-label": "사용 가이드" },
      h("button", { type: "button", class: "pf-close gd-x", "aria-label": "닫기", onclick: () => d.close() }, "✕"),
      h("h2", null, "공고부터 제출본까지, 여기서 챙겨요"),
      h("p", { class: "gd-sub" }, "세 단계면 마감일과 제출한 서류를 놓치지 않아요."),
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
    { at: "#next", side: "below", text: ["지금 가장 ", "급한 일", "을 알려 드려요"] },
    { at: '.nav-item[data-jobtab="docs"]', side: "right", text: ["제출한 파일은 ", "서류", "에 모여요"] },
  ];

  function tour() {
    localStorage.setItem(KEY, "1"); // 한 번 보면 다시 저절로 뜨지 않는다
    if (document.querySelector(".dlg-tour")) return;
    Job.setTab("now"); window.scrollTo(0, 0);
    const layer = h("div", { class: "tr-layer" });
    const card = h("div", { class: "tr-card" });
    const d = h("dialog", { class: "dlg-tour", "aria-label": "사용 가이드" }, layer, card);
    let step = 0;
    const visible = () => TIPS.filter((tip) => {
      const r = document.querySelector(tip.at)?.getBoundingClientRect();
      return r && r.width && r.right > 0 && r.left < innerWidth && r.top < innerHeight - 60;
    });
    const place = () => {
      const steps = visible(), W = innerWidth, H = innerHeight;
      if (!steps.length) return d.close();
      step = Math.min(step, steps.length - 1);
      const tip = steps[step], last = step === steps.length - 1;
      const r = document.querySelector(tip.at).getBoundingClientRect();
      const hole = h("div", { class: "tr-hole", style: `left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px` });
      const next = h("button", { type: "button", class: last ? "tr-ok" : "tr-next", onclick: () => { if (last) d.close(); else { step++; place(); } } }, last ? "확인" : "다음");
      card.replaceChildren(...[
        steps.length > 1 ? h("small", null, `${step + 1} / ${steps.length}`) : null,
        h("p", { class: "tr-tip" }, tip.text[0], h("em", null, tip.text[1]), tip.text[2]),
        h("div", { class: "tr-acts" },
          last ? h("button", { type: "button", class: "tr-connect", onclick: () => { d.close(); Settings.open("talk"); } }, "Claude Code·Codex 연결하기")
            : h("button", { type: "button", class: "tr-skip", onclick: () => d.close() }, "건너뛰기"),
          next)].filter(Boolean));
      const NS = "http://www.w3.org/2000/svg";
      const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); el.append(...kids); return el; };
      layer.replaceChildren(svg("svg", { class: "tr-shade", "aria-hidden": "true" },
        svg("mask", { id: "trMask" }, svg("rect", { width: "100%", height: "100%", fill: "white" }),
          svg("rect", { x: hole.style.left, y: hole.style.top, width: hole.style.width, height: hole.style.height, rx: 18, fill: "black" })),
        svg("rect", { width: "100%", height: "100%", fill: "rgb(6 20 32 / .78)", mask: "url(#trMask)" })), hole);
      // 좁은 화면은 아래 시트, 넓은 화면은 대상 옆
      if (W <= 600) { card.style.cssText = ""; return next.focus(); }
      const cw = card.offsetWidth, ch = card.offsetHeight, gap = 18;
      const clamp = (v, max) => Math.max(12, Math.min(v, max));
      let left = clamp(r.left, W - cw - 12), top = r.bottom + gap;
      if (tip.side === "right") { left = r.right + gap; top = clamp(r.top, H - ch - 12); }
      else if (top + ch > H - 12) top = Math.max(12, r.top - ch - gap);
      card.style.cssText = `left:${left}px;top:${top}px`;
      next.focus();
    };
    addEventListener("resize", place);
    let moved = ""; // 대상 위치가 바뀌었을 때만 다시 그린다
    const watch = setInterval(() => {
      const tip = visible()[step], r = tip && document.querySelector(tip.at).getBoundingClientRect();
      const now = r ? `${r.left},${r.top},${r.width},${r.height}` : "";
      if (moved && now !== moved) place();
      moved = now;
    }, 300);
    d.addEventListener("close", () => { clearInterval(watch); removeEventListener("resize", place); d.remove(); });
    document.body.append(d); d.showModal(); place();
  }

  document.addEventListener("DOMContentLoaded", () => { if (!localStorage.getItem(KEY)) setTimeout(tour, 700); });
  return { open, tour };
})();

/* 공고 직접 추가 · 확인 창. AI 없이 모드에서는 규칙으로 읽은 값을 채워 보여 주고, 사용자가 고쳐서 등록한다. */
const Manual = (() => {
  /* 회사와 직무는 꼭 채운다. 마감일이 비면 올해 12월 31일이 된다. onDone 이 있으면 저장하지 않고 값만 돌려준다 */
  const missing = (v) => [!v.company && "회사", !v.role && "직무"].filter(Boolean);

  function open(pre = {}, { onDone, onSaved, id } = {}) {
    const f = (label, el) => h("label", { class: "mn-row" }, h("span", null, label), el);
    const company = h("input", { class: "st-input", type: "text", value: pre.company || "", placeholder: "회사명" });
    const role = h("input", { class: "st-input", type: "text", value: pre.role || "", placeholder: "직무" });
    const date = h("input", { class: "st-input", type: "date", value: pre.rolling && /-12-31$/.test(pre.deadline_date || "") ? "" : pre.deadline_date || "" });
    const time = h("input", { class: "st-input", type: "time", value: pre.deadline_time || "" });
    const rolling = h("input", { type: "checkbox", checked: (pre.rolling && !date.value) || null, onchange: () => pickRolling() });
    // 상시모집이면 마감일을 쓰지 않는다. 체크를 풀면 적어 둔 날짜가 돌아온다
    const pickRolling = () => { date.disabled = time.disabled = rolling.checked; };
    pickRolling();
    const url = h("input", { class: "st-input", type: "url", value: pre.url || "", placeholder: "https://..." });
    const need = missing(pre);
    const found = need.length && (pre.found || onDone || id) ? h("p", { class: "st-note" }, (onDone || id ? "" : "몇 가지만 더 알려 주세요: ") + need.join(", "))
      : pre.found ? h("p", { class: "st-note" }, "읽은 값을 확인하고 등록해 주세요") : null;
    const msg = h("span", { class: "st-msg st-need", role: "alert" });
    const d = h("dialog", { class: "dlg dlg-settings", oninput: () => check() }, h("h2", null, onDone || (id && need.length) ? "몇 가지만 더 알려 주세요" : id ? "공고 수정" : "공고 등록"), found,
      pre.left === 0 || pre.notice ? h("p", { class: "st-note st-need", role: "status" }, pre.left === 0 ? "오늘 무료 분석 3회를 다 썼어요. 내일 다시 쓸 수 있어요" : pre.notice) : null,
      f("회사 *", company), f("직무 *", role), f("마감일", h("div", { class: "mn-dt" }, date, time)),
      f("", h("label", { class: "st-check" }, rolling, h("span", null, "상시모집이에요"))), f("링크", url),
      h("div", { class: "dlg-actions" }, msg, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"),
        h("button", { type: "button", class: "btn btn-primary", onclick: async (ev) => {
          const me = ev.currentTarget;
          if (me.disabled) return;
          const v = { company: company.value.trim(), role: role.value.trim(), deadline_date: (!rolling.checked && date.value) || null, deadline_time: (!rolling.checked && time.value) || null, rolling: rolling.checked, url: url.value.trim() || null };
          const left = missing(v);
          if (left.length) { msg.textContent = `${left.join(", ")} 채워 주세요`; return; }
          if (onDone) { d.close(); return onDone(v); }
          me.disabled = true;
          try {
            if (id) await api("/api/posting/update", { id, ...v });
            else await api("/api/posting/add", { ...v, summary: pre.summary || "", ...Object.fromEntries(
              ["employment", "location", "stack", "next", "duties", "qualifications", "preferred", "questions", "expected_questions"].filter((k) => pre[k] && pre[k].length).map((k) => [k, pre[k]])) });
            toast(id ? "저장했어요" : "공고를 등록했어요"); d.close(); if (onSaved) onSaved(); App.reload("job");
          } catch (e) { msg.textContent = e.message; me.disabled = false; }
        } }, onDone ? "분석 시작" : id ? "저장" : "등록")));
    const ok = d.querySelector(".dlg-actions .btn-primary");
    function check() {
      const left = missing({ company: company.value.trim(), role: role.value.trim() });
      ok.disabled = !!left.length;
      company.setAttribute("aria-invalid", String(!company.value.trim()));
      role.setAttribute("aria-invalid", String(!role.value.trim()));
      msg.textContent = left.length ? `${left.join(", ")} 채워 주세요` : "";
    }
    check();
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal(); (need.includes("회사") ? company : need.includes("직무") ? role : company).focus();
  }
  return { open, missing };
})();
