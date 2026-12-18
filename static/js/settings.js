"use strict";
/* 설정 창: 공고 넣기에 쓸 AI를 Claude Code 또는 API 중에서 고른다. */
const Settings = (() => {
  async function open() {
    let s;
    try { s = await (await fetch("/api/settings")).json(); } catch (e) { toast("설정을 불러오지 못했어요", { error: true }); return; }
    let provider = s.provider;
    const a = s.api;
    let presetId = a.preset;
    const grid = h("div", { class: "st-grid", role: "radiogroup", "aria-label": "API 업체" });
    const base = h("input", { class: "st-input", type: "text", value: a.base_url, placeholder: "https://api.deepseek.com" });
    const model = h("input", { class: "st-input", type: "text", value: a.model, placeholder: "deepseek-chat" });
    const key = h("input", { class: "st-input", type: "password", autocomplete: "off" });
    const keyRow = h("label", null, h("span", null, "API 키"), key);
    const hint = h("p", { class: "st-note" });
    function pickPreset(id, initial) {
      presetId = id;
      const p = s.presets[id], k = s.keys[id] || {};
      if (!initial) { base.value = p.base_url; model.value = p.model; }
      key.value = "";
      adv.open = id === "custom";
      keyRow.hidden = !!p.nokey;
      key.placeholder = k.hasKey && !p.nokey ? `저장됨 ····${k.tail}${k.fromEnv ? " (환경변수)" : ""} · 바꾸려면 새 키 입력` : "API 키를 붙여 넣어 주세요";
      hint.textContent = p.note ? `${p.label}: ${p.note}. 모델 이름은 업체가 바꿀 수 있으니 안 되면 직접 고쳐 주세요.` : "모델 이름은 업체가 바꿀 수 있으니 안 되면 직접 고쳐 주세요.";
      for (const c of grid.children) { const on = c.dataset.id === id; c.classList.toggle("on", on); c.setAttribute("aria-checked", on); }
    }
    for (const [id, p] of Object.entries(s.presets)) {
      const k = s.keys[id] || {};
      grid.append(h("button", { type: "button", role: "radio", class: "st-chip", "data-id": id, onclick: () => pickPreset(id) },
        h("b", null, p.label), k.hasKey && !p.nokey ? h("i", { class: "st-dot", title: "키가 저장돼 있어요" }) : null));
    }

    const wraps = {};
    const opt = (id, title, sub, extra) => {
      const wrap = h("div", { class: "st-card" }, h("label", { class: "st-opt" },
        h("input", { type: "radio", name: "prov", value: id, checked: provider === id || null, onchange: () => { provider = id; paint(); } }),
        h("div", null, h("b", null, title), h("small", null, sub))), extra);
      wraps[id] = wrap; return wrap;
    };
    const adv = h("details", { class: "st-adv" }, h("summary", null, "고급: 주소·모델 바꾸기"),
      h("label", null, h("span", null, "주소"), base), h("label", null, h("span", null, "모델"), model));
    const apiBox = h("div", { class: "st-fields" },
      grid, keyRow, adv, hint,
      h("p", { class: "st-note" }, "키는 업체별로 이 컴퓨터의 데이터 폴더에만 저장되고 화면에는 끝 4자리만 보여요. 공고 본문 외의 내 정보는 보내지 않아요."));
    const ccBox = h("p", { class: "st-note" }, "이 컴퓨터에 설치·로그인된 Claude Code를 써요. 직무분석·지원전략까지 만들지만 몇 분 걸리고 구독 사용량을 써요. 결과는 대시보드 md에 기록돼요.");
    const noneNote = h("span");
    function paint() {
      apiBox.hidden = provider !== "api"; ccBox.hidden = provider !== "claude-code"; noneNote.hidden = provider !== "none";
      for (const [id, w] of Object.entries(wraps)) w.classList.toggle("on", id === provider);
    }
    const auto = h("input", { type: "checkbox", checked: s.autoDeep || null, disabled: !s.claudeCode || null });
    apiBox.append(h("label", { class: "st-check" }, auto, h("span", null, "등록한 뒤 Claude Code로 직무분석·지원전략도 자동 작성",
      h("small", null, s.claudeCode ? "몇 분 걸리고 구독 사용량을 써요. 끄면 공고 상세 화면의 '깊게 분석' 버튼으로 필요할 때만 돌려요." : "Claude Code(claude 명령)가 설치돼 있지 않아요."))));
    const msg = h("span", { class: "st-msg" });
    const d = h("dialog", { class: "dlg dlg-settings" }, h("h2", null, "설정"), h("h3", null, "공고 넣기에 쓸 AI"),
      opt("api", "API로 빠르게", "마감·회사·직무만 몇 초 만에 뽑아요. 비용은 공고 한 건에 1원 안팎이에요.", apiBox),
      opt("none", "AI 없이", "링크나 공고 본문에서 회사·마감을 규칙으로 읽고, 틀린 곳은 직접 고쳐서 등록해요. 키도 비용도 필요 없어요.", h("p", { class: "st-note", id: "noneNote" }, "정확도는 AI보다 낮아서 등록 전에 항상 확인 창이 떠요.")),
      opt("claude-code", "Claude Code로 깊게", "API 없이 Claude Code만 써요. API를 쓰더라도 공고마다 '깊게 분석' 버튼으로 언제든 돌릴 수 있어요.", ccBox),
      h("h3", null, "에이전트 연동"),
      h("div", { class: "st-card" }, h("b", null, "Claude Code가 이 앱을 직접 쓰게 하기"),
        h("small", { class: "st-sub" }, "터미널에 한 번만 붙여 넣으면 \"이 공고 넣어 줘\", \"이번 주 마감 알려 줘\"를 에이전트에게 말로 시킬 수 있어요. API 키는 필요 없어요."),
        h("pre", { class: "st-code" }, s.mcp),
        h("button", { type: "button", class: "btn-sm", onclick: async () => { try { await navigator.clipboard.writeText(s.mcp); toast("명령을 복사했어요"); } catch (e) { toast("복사하지 못했어요", { error: true }); } } }, "명령 복사")),
      h("div", { class: "dlg-actions" }, msg,
        h("button", { type: "button", class: "btn", onclick: () => { d.close(); Guide.open(); } }, "시작 가이드"),
        h("button", { type: "button", class: "btn", onclick: () => d.close() }, "닫기"),
        h("button", { type: "button", class: "btn btn-primary", onclick: save }, "저장")));
    async function save() {
      try {
        await api("/api/settings/save", { provider, autoDeep: auto.checked, api: { preset: presetId, base_url: base.value, model: model.value, key: key.value } });
        toast("설정을 저장했어요"); d.close();
        if (window.Intake && Intake.refresh) Intake.refresh();
      } catch (e) { msg.textContent = e.message; }
    }
    d.addEventListener("close", () => d.remove());
    document.body.append(d); pickPreset(a.preset, true); paint(); d.showModal();
  }
  return { open };
})();

/* 처음 열었을 때 보이는 시작 체크리스트. 장식 대신 실제 상태를 읽어서 어디까지 했는지 보여 준다.
   (설정이나 ⌘K 의 "시작 가이드"로 다시 볼 수 있다) */
const Guide = (() => {
  const KEY = "guideSeen";
  const getJson = async (u) => { try { return await (await fetch(u)).json(); } catch (e) { return null; } };
  const goTab = (name) => [...document.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim() === name)?.click();

  async function state() {
    const [intake, job, ver] = await Promise.all([getJson("/api/intake"), getJson("/api/job"), getJson("/api/versions")]);
    const pv = intake && intake.provider;
    return {
      ai: !!(pv && (pv.connected || pv.mode === "none")),
      aiNote: pv ? (pv.mode === "none" ? "AI 없이 쓰는 중" : pv.connected ? pv.name : "") : "",
      posts: job && job.postings ? job.postings.length : 0,
      saved: ver && ver.versions ? ver.versions.length : 0,
    };
  }

  async function open() {
    localStorage.setItem(KEY, "1");
    const s = await state();
    const rows = [
      { done: s.ai, title: "공고를 읽을 방법 고르기", text: s.ai ? s.aiNote : "API 키, Claude Code, AI 없이 중에서 골라요. 나중에 바꿀 수 있어요.", act: "설정 열기", go: () => Settings.open() },
      { done: s.posts > 0, title: "공고 하나 넣어 보기", text: s.posts > 0 ? `${s.posts}건 등록됨` : "링크나 본문을 붙여 넣으면 회사, 직무, 마감일을 채워요.", act: "공고 넣기", go: () => Focus.openIntake() },
      { done: s.saved > 0, title: "서류 버전 하나 남기기", text: s.saved > 0 ? `${s.saved}개 기록됨` : "이력서를 고치기 전에 지금 상태를 메모와 함께 저장해요.", act: "서류 보기", go: () => goTab("서류") },
    ];
    const doneN = rows.filter((r) => r.done).length;
    const d = h("dialog", { class: "dlg dlg-guide" },
      h("div", { class: "gd-head" }, h("h2", null, "시작 체크리스트"), h("span", { class: "gd-count" }, `${doneN} / ${rows.length}`)),
      h("p", { class: "gd-sub" }, "세 가지만 해 두면 마감 알림과 서류 기록이 돌아가요."),
      h("ol", { class: "gd-list" }, ...rows.map((r) => h("li", { class: "gd-row" + (r.done ? " done" : "") },
        h("span", { class: "gd-mark", "aria-hidden": "true" }, r.done ? "✓" : ""),
        h("div", { class: "gd-body" }, h("b", null, r.title), h("small", null, r.text)),
        h("button", { type: "button", class: "btn btn-sm" + (r.done ? "" : " btn-primary"), onclick: () => { d.close(); r.go(); } }, r.act)))),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "닫기")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal();
  }
  document.addEventListener("DOMContentLoaded", () => { if (!localStorage.getItem(KEY)) setTimeout(open, 400); });
  return { open };
})();

/* 공고 직접 추가 · 확인 창. AI 없이 모드에서는 규칙으로 읽은 값을 채워 보여 주고, 사용자가 고쳐서 등록한다. */
const Manual = (() => {
  function open(pre = {}) {
    const f = (label, el) => h("label", { class: "mn-row" }, h("span", null, label), el);
    const company = h("input", { class: "st-input", type: "text", value: pre.company || "", placeholder: "회사명" });
    const role = h("input", { class: "st-input", type: "text", value: pre.role || "", placeholder: "직무" });
    const date = h("input", { class: "st-input", type: "date", value: pre.deadline_date || "" });
    const time = h("input", { class: "st-input", type: "time", value: pre.deadline_time || "" });
    const rolling = h("input", { type: "checkbox", checked: pre.rolling || null });
    const url = h("input", { class: "st-input", type: "url", value: pre.url || "", placeholder: "https://..." });
    const next = h("input", { class: "st-input", type: "text", value: pre.next || "", placeholder: "다음 한 단계 (선택)" });
    const found = pre.found ? h("p", { class: "st-note" }, [["회사", pre.found.company], ["직무", pre.found.role], ["마감일", pre.found.deadline_date]].filter(([, ok]) => !ok).map(([n]) => n).join(", ")
      ? `읽지 못한 항목이 있어요: ${[["회사", pre.found.company], ["직무", pre.found.role], ["마감일", pre.found.deadline_date]].filter(([, ok]) => !ok).map(([n]) => n).join(", ")}. 직접 채워 주세요.`
      : "읽은 값을 확인하고 등록해 주세요.") : null;
    const msg = h("span", { class: "st-msg" });
    const d = h("dialog", { class: "dlg dlg-settings" }, h("h2", null, "공고 등록"), found,
      f("회사", company), f("직무", role), f("마감일", h("div", { class: "mn-dt" }, date, time)),
      f("", h("label", { class: "st-check" }, rolling, h("span", null, "상시·수시채용 (마감일 없음)"))), f("링크", url), f("다음 단계", next),
      h("div", { class: "dlg-actions" }, msg, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"),
        h("button", { type: "button", class: "btn btn-primary", onclick: async () => {
          try {
            await api("/api/posting/add", { company: company.value.trim(), role: role.value.trim(), deadline_date: date.value || null, deadline_time: time.value || null,
              rolling: rolling.checked, url: url.value.trim() || null, next: next.value.trim(), summary: pre.summary || "" });
            toast("공고를 등록했어요"); d.close(); if (window.App) App.reload("job");
          } catch (e) { msg.textContent = e.message; }
        } }, "등록")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d); d.showModal(); company.focus();
  }
  return { open };
})();
