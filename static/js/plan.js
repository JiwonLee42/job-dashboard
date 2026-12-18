"use strict";
/* 계획: 위클리먼슬리계획 폴더의 주간·월간 계획, 기한 없음 목록, 채용공고에서 자동으로 만든 할 일. */

const Plan = (() => {
  const S = { week: null, month: null, more: {} };
  const data = () => state.plan;
  const ok = () => data() && data().exists;

  // 공고를 추가하면 저절로 생기는 할 일. 마감 N일 전 날짜에 들어가고, 그 날짜가 이미 지났으면 오늘로 당겨 보여준다.
  // 마감이 정해지지 않은 공고(수시·미정)는 ‘기한 없음’에 들어간다.
  //   skip(p): 이 공고엔 필요 없는 일   done(p): 공고 표의 상태로 보아 이미 끝난 일
  const AUTO_RULES = [
    { key: "essay", before: 4, title: "자소서 쓰기", done: (p) => p.essayLevel >= 3 },
    { key: "portfolio", before: 3, title: "포트폴리오 정리하기",
      skip: (p) => /불필요|해당 없음/.test(p.portfolio || ""), done: (p) => /제작 완료|PDF.*완료|최종/.test(p.portfolio || "") },
    { key: "submit", before: 1, title: "최종 점검하고 제출하기" },
  ];

  const catClass = (c) => ({ 공부: "study", 취준: "job", 운동: "sport", 생활: "life" }[c] || "");

  /* ---------- 할 일 모델 ---------- */

  function manualTasks() {
    if (!ok()) return [];
    const list = [];
    data().weeks.forEach((w) => w.items.forEach((i) => list.push({ ...i, week: w.key })));
    if (data().backlog) data().backlog.items.forEach((i) => list.push({ ...i, date: null, backlog: true }));
    return list;
  }

  function autoTasks() {
    if (!state.job || !state.plan) return [];
    const doneSet = new Set(data().autoDone || []), doingSet = new Set(data().autoDoing || []), hidden = new Set(data().autoHidden || []), today = startOfDay(state.now), out = [];
    for (const p of Job.postings()) {
      if (p._stage !== "todo" && p._stage !== "drafting") continue;
      const end = Job.deadlineEnd(p);
      if (end && end < state.now) continue;
      const dl = end ? parseDate(p.deadline.date) : null; // 마감 미정이면 기한 없음으로
      for (const r of AUTO_RULES) {
        if (r.skip && r.skip(p)) continue;
        let d = dl ? addDays(dl, -r.before) : null;
        if (d && d < today) d = today;
        if (hidden.has(`auto:${p.id}:${r.key}`)) continue;
        const forced = !!(r.done && r.done(p)); // 공고 표에서 이미 끝난 걸로 보이면 완료로 본다
        out.push({
          auto: true, id: `auto:${p.id}:${r.key}`, date: d ? iso(d) : null, cat: "취준", task: `${r.title} · ${p.company}`,
          note: `${p.role} · ${dl ? `마감 ${mdw(dl)}${p.deadline.time ? ` ${p.deadline.time}` : ""}` : "마감 미정"}`, done: forced || doneSet.has(`auto:${p.id}:${r.key}`),
          locked: forced, canToggle: !forced, posting: p,
          status: forced || doneSet.has(`auto:${p.id}:${r.key}`) ? "done" : doingSet.has(`auto:${p.id}:${r.key}`) ? "doing" : "todo",
        });
      }
    }
    return out;
  }

  // 예상 시간: 비고나 할 일 글에 “30분”, “1시간”, “1.5h” 처럼 적혀 있으면 읽는다. 자동 할 일은 기본값
  const AUTO_EST = { cover: 180, portfolio: 120, submit: 60 };
  function estimate(t) {
    const m = `${t.note || ""} ${t.task || ""}`.match(/(\d+(?:\.\d+)?)\s*(시간|h|분|m)(?![a-z가-힣])/i);
    if (m) return Math.round(parseFloat(m[1]) * (/분|m/i.test(m[2]) ? 1 : 60));
    if (t.auto) return AUTO_EST[t.id.split(":").pop()] || 0;
    return 0;
  }
  const fmtMin = (n) => (n >= 60 ? `${Math.floor(n / 60)}시간${n % 60 ? ` ${n % 60}분` : ""}` : `${n}분`);
  const RANK = { doing: 0, todo: 1, done: 2 };
  const byStatus = (a, b) => RANK[statusOfTask(a)] - RANK[statusOfTask(b)];
  const statusOfTask = (t) => t.status || (t.done ? "done" : "todo");

  const tasks = () => [...manualTasks(), ...autoTasks()];
  const onDay = (i) => tasks().filter((t) => t.date === i);
  const pastUndone = () => tasks().filter((t) => !t.auto && t.date && t.date < todayIso() && !t.done).sort((a, b) => a.date.localeCompare(b.date));
  const undated = () => tasks().filter((t) => !t.date).sort(byStatus);

  function monthEvents(year, month) {
    if (!ok()) return [];
    const key = `${year}-${String(month).padStart(2, "0")}`, m = data().months.find((x) => x.key === key);
    return m ? m.events.filter((e) => e.date).map((e) => ({ ...e })) : [];
  }
  const allEvents = () => (ok() ? data().months.flatMap((m) => m.events.filter((e) => e.date)) : []);

  /* ---------- 쓰기 ---------- */

  async function reload() { await App.reload("plan"); }

  // 체크 칸을 누를 때마다 할 일 → 진행 중 → 완료 → 할 일. 완료 칸에는 빈칸 / “진행” / ✓ 로 적힌다
  const NEXT = { todo: "doing", doing: "done", done: "todo" };
  const statusOf = (t) => t.status || (t.done ? "done" : "todo");
  async function toggle(t) {
    const expect = statusOf(t), to = NEXT[expect];
    try {
      if (t.auto) await api("/api/plan/status", { id: t.id, to });
      else await api("/api/plan/status", { path: t.path, day: t.day, cat: t.cat, task: t.task, expect, to });
    } catch (err) {
      toast(err.message, { error: true });
    }
    await reload();
  }

  async function addTask(payload, { quiet = false, message = "" } = {}) {
    const r = await api("/api/plan/add", payload);
    await reload();
    if (!quiet) {
      const list = payload.tasks || [payload.task], day = payload.date ? WEEKDAY[parseDate(payload.date).getDay()] : "";
      const where = payload.date ? `${mdw(parseDate(payload.date))}에` : "기한 없음에";
      toast(message || (list.length > 1 ? `${list.length}개를 ${where} 추가했습니다` : `${where} 추가했습니다`), {
        undo: async () => {
          try { for (const task of list) await api("/api/plan/remove", { path: r.path, day, cat: payload.cat || "", task, done: !!payload.done }); } catch (e) { toast(e.message, { error: true }); }
          await reload();
        },
      });
    }
    return r;
  }

  async function remove(t) {
    if (t.auto) {
      try {
        await api("/api/plan/auto/hide", { id: t.id, hidden: true });
        await reload();
        toast("자동 할 일을 지웠습니다", { undo: () => api("/api/plan/auto/hide", { id: t.id, hidden: false }).then(reload).then(() => toast("되돌렸습니다")).catch((e) => toast(e.message, { error: true })) });
      } catch (err) {
        toast(err.message, { error: true });
        await reload();
      }
      return;
    }
    try {
      await api("/api/plan/remove", { path: t.path, day: t.day, cat: t.cat, task: t.task, done: t.done });
      await reload();
      toast("할 일을 지웠습니다", { undo: () => addTask({ date: t.date, cat: t.cat, task: t.task, done: t.done, note: t.note || "" }, { quiet: true }).then(() => toast("되돌렸습니다")).catch((e) => toast(e.message, { error: true })) });
    } catch (err) {
      toast(err.message, { error: true });
      await reload();
    }
  }

  async function createNote(kind, key) {
    try {
      const r = await api("/api/plan/new", { kind, key });
      await reload();
      toast(r.created ? `${key} 계획을 만들었습니다` : "이미 있는 계획입니다");
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  /* ---------- 목표(주간·월간 체크리스트) ---------- */

  async function addGoal(kind, key, text, done = false, quiet = false) {
    const r = await api("/api/plan/goal/add", { kind, key, text, done });
    await reload();
    if (!quiet) toast("목표를 추가했습니다", { undo: () => api("/api/plan/goal/remove", { path: r.path, text, done }).then(reload).catch((e) => toast(e.message, { error: true })) });
    const input = $(`#page-plan [data-goal="${kind}"] input`);
    if (input) input.focus();
    return r;
  }

  async function toggleGoal(path, g) {
    try { await api("/api/plan/goal/toggle", { path, text: g.text, done: g.done }); } catch (err) { toast(err.message, { error: true }); }
    await reload();
  }

  async function removeGoal(path, kind, key, g) {
    try {
      await api("/api/plan/goal/remove", { path, text: g.text, done: g.done });
      await reload();
      toast("목표를 지웠습니다", { undo: () => addGoal(kind, key, g.text, g.done, true).then(() => toast("되돌렸습니다")).catch((e) => toast(e.message, { error: true })) });
    } catch (err) {
      toast(err.message, { error: true });
      await reload();
    }
  }

  // 노트가 아직 없어도 목표를 추가하면 양식으로 노트가 만들어진다
  function goalPanel(kind, key, file, { draggable = false, placed = () => [] } = {}) {
    const goals = file ? file.goals : [], what = kind === "weekly" ? "이번 주" : "이번 달";
    const list = goals.length ? h("ul", { class: `goal-list${draggable ? " draggable" : ""}` }, goals.map((g) => h("li", {
      class: g.done ? "done" : "",
      ...(draggable ? { draggable: "true", title: "요일로 끌어다 놓으면 그날 할 일로 들어갑니다", ondragstart: (e) => startDrag(e, g), ondragend: endDrag } : {}),
    },
      draggable ? h("i", { class: "goal-grip", "aria-hidden": "true" }) : null,
      h("button", { type: "button", class: "cb", role: "checkbox", "aria-checked": g.done, "aria-label": `${g.text} 완료`, onclick: () => toggleGoal(file.path, g) }, icon("check")),
      h("span", null, g.text, draggable && placed(g.text).length ? h("small", { class: "goal-days" }, `배치: ${placed(g.text).join("·")}`) : null),
      h("button", { type: "button", class: "x-btn", "aria-label": `${g.text} 삭제`, title: "삭제", onclick: () => removeGoal(file.path, kind, key, g) }, icon("x")))))
      : h("p", { class: "day-empty" }, "아직 목표가 없어요");
    const input = h("input", { type: "text", maxlength: 200, autocomplete: "off", placeholder: `${what} 목표 추가 (Enter)`, "aria-label": `${what} 목표` });
    const form = h("form", {
      class: "goal-add", "data-goal": kind,
      onsubmit: async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.disabled = true;
        try { await addGoal(kind, key, text); } catch (err) { toast(err.message, { error: true }); input.disabled = false; }
      },
    }, input, h("button", { type: "submit", class: "btn btn-sm-fill" }, "추가"));
    return h("div", null, list, draggable && goals.length ? h("p", { class: "goal-hint" }, "목표를 위쪽 요일로 끌어다 놓으면 그날 할 일로 들어가요") : null, form);
  }

  /* ---------- 목표를 요일로 끌어다 놓기 ---------- */

  let dragGoal = null; // 이 화면에서 시작한 드래그만 받는다(다른 곳에서 끌어온 글자는 무시)

  function startDrag(e, g) {
    dragGoal = g;
    document.body.classList.add("dragging");
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("text/plain", g.text);
    e.currentTarget.classList.add("drag-src");
  }

  function endDrag() {
    dragGoal = null;
    dragTask = null;
    document.body.classList.remove("dragging", "dragging-task");
    $$(".drag-src, .drop").forEach((el) => el.classList.remove("drag-src", "drop"));
  }

  /* ---------- 할 일을 다른 요일로 옮기거나 휴지통에 끌어 지우기 ---------- */

  let dragTask = null;

  function startTaskDrag(e, t) {
    dragTask = t;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", t.task);
    e.currentTarget.classList.add("drag-src");
    let bin = $("#taskBin");
    if (!bin) {
      bin = h("div", { id: "taskBin", class: "task-bin", "aria-hidden": "true" }, icon("x"), h("b", null, "여기로 끌어 삭제"));
      bin.addEventListener("dragover", (ev) => { if (!dragTask) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; bin.classList.add("over"); });
      bin.addEventListener("dragleave", (ev) => { if (!bin.contains(ev.relatedTarget)) bin.classList.remove("over"); });
      bin.addEventListener("drop", (ev) => { ev.preventDefault(); bin.classList.remove("over"); const x = dragTask; endDrag(); if (x) remove(x); });
      document.body.append(bin);
    }
    // 드래그 시작 직후 DOM이 바뀌면 브라우저가 드래그를 취소하는 경우가 있어 한 프레임 미룬다
    requestAnimationFrame(() => { if (dragTask) document.body.classList.add("dragging-task"); });
  }

  // 같은 주 안에서도, 다른 주로도 옮긴다. 새 자리에 먼저 넣은 뒤 원래 줄을 지워서 중간에 실패해도 잃지 않는다.
  async function moveTask(t, dayIso) {
    endDrag();
    if (!t || t.auto || t.date === dayIso) return;
    const d = parseDate(dayIso);
    try {
      const r = await api("/api/plan/add", { date: dayIso, cat: t.cat, task: t.task, done: t.done, note: t.note || "" });
      await api("/api/plan/remove", { path: t.path, day: t.day, cat: t.cat, task: t.task, done: t.done });
      await reload();
      toast(`“${t.task}”을(를) ${mdw(d)}로 옮겼습니다`, {
        undo: async () => {
          try {
            await api("/api/plan/add", { date: t.date || null, cat: t.cat, task: t.task, done: t.done, note: t.note || "" });
            await api("/api/plan/remove", { path: r.path, day: WEEKDAY[d.getDay()], cat: t.cat, task: t.task, done: t.done });
          } catch (e) { toast(e.message, { error: true }); }
          await reload();
        },
      });
    } catch (err) {
      toast(err.message, { error: true });
      await reload();
    }
  }

  // 목표는 그대로 두고, 그 요일에 같은 이름의 할 일을 하나 더한다.
  async function dropGoal(dayIso) {
    const g = dragGoal;
    endDrag();
    if (!g) return;
    const d = parseDate(dayIso);
    if (onDay(dayIso).some((t) => !t.auto && t.task === g.text)) { toast(`이미 ${mdw(d)}에 있는 할 일입니다`); return; }
    // 이전 작업의 분류를 자동 상속하지 않는다. 업무/개인 혼입의 원인이 됨.
    const cat = "";
    try {
      await addTask({ date: dayIso, cat, task: g.text }, { message: `“${g.text}”을(를) ${mdw(d)}에 배치했습니다 · 분류 ${cat || "없음"}` });
    } catch (err) {
      toast(err.message, { error: true });
      await reload();
    }
  }

  /* ---------- 추가 대화상자 ---------- */

  const DEFAULT_CATS = ["공부", "취준", "운동", "생활", "기타"];
  const knownCats = () => [...new Set([...DEFAULT_CATS, ...manualTasks().map((t) => t.cat).filter(Boolean)])];

  const dlg = $("#addDialog"), fTask = $("#addTask"), fCat = $("#addCat"), fDate = $("#addDate"), fNo = $("#addNoDate");

  // 분류는 매번 명시적으로 고른다. 이전 작업의 분류를 재사용하지 않는다.
  // 다른 화면(새로운 공부 하기)에서도 같은 방식으로 쓸 수 있게 뽑아둔다: picksEl 에 버튼을 그리고, inputEl 을 그 값과 맞춘다.
  function paintCatsInto(picksEl, inputEl) {
    const cur = inputEl.value.trim();
    picksEl.replaceChildren(...knownCats().map((c) =>
      h("button", { type: "button", class: "cat-pick", "aria-pressed": c === cur, onclick: () => { inputEl.value = c === cur ? "" : c; paintCatsInto(picksEl, inputEl); } }, c)));
  }
  const paintCats = () => paintCatsInto($("#catPicks"), fCat);
  fCat.addEventListener("input", paintCats);

  function openAdd({ date, cat, noDate } = {}) {
    if (!ok()) { toast("계획 폴더를 찾지 못했습니다", { error: true }); return; }
    $("#addTitle").textContent = noDate ? "기한 없는 할 일 추가" : "할 일 추가";
    fTask.value = "";
    fCat.value = cat === undefined ? "" : cat;
    paintCats();
    fNo.checked = !!noDate;
    fDate.value = date || todayIso();
    fDate.disabled = fNo.checked;
    dlg.showModal();
    fTask.focus();
  }

  fNo.addEventListener("change", () => { fDate.disabled = fNo.checked; });
  $("#addCancel").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  // 한 줄에 하나씩(cleanLine 은 core.js): Enter로 추가하고 Shift+Enter로 줄바꿈한다(한글 입력 중의 Enter는 무시).
  fTask.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#addForm").requestSubmit(); } });
  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const lines = fTask.value.split("\n").map(cleanLine).filter(Boolean);
    if (!lines.length) { fTask.focus(); return; }
    const date = fNo.checked ? null : fDate.value || null;
    $("#addSubmit").disabled = true;
    try {
      await addTask({ date, cat: fCat.value.trim(), ...(lines.length > 1 ? { tasks: lines } : { task: lines[0] }) });
      dlg.close();
    } catch (err) {
      toast(err.message, { error: true });
    } finally {
      $("#addSubmit").disabled = false;
    }
  });

  // 목록이 길어지면 앞에서 n개만 보여주고 “더 보기”로 펼친다
  function capped(list, key, n, render) {
    const shown = S.more[key] ? list : list.slice(0, n);
    return [shown.map(render), list.length > n ? h("button", { type: "button", class: "add-line", style: "margin-top:8px", onclick: () => { S.more[key] = !S.more[key]; render_(); } }, S.more[key] ? "접기" : `${list.length - n}개 더 보기`) : null];
  }
  const render_ = () => render();

  /* ---------- 월간: 주차별 계획 · 주요 일정 ---------- */

  async function saveWeekGoal(path, week, text, expect) {
    try { await api("/api/plan/month/goal", { path, week, text, expect }); } catch (err) { toast(err.message, { error: true }); }
    await reload();
  }

  async function toggleWeekDone(path, w) {
    try { await api("/api/plan/month/done", { path, week: w.week, done: w.done }); } catch (err) { toast(err.message, { error: true }); }
    await reload();
  }

  async function clearWeekGoal(path, w) {
    try {
      await api("/api/plan/month/goal", { path, week: w.week, text: "", expect: w.goal });
      await reload();
      toast("주차별 목표를 지웠습니다", { undo: async () => { await saveWeekGoal(path, w.week, w.goal, ""); if (w.done) await api("/api/plan/month/done", { path, week: w.week, done: false }).then(reload).catch(() => {}); } });
    } catch (err) { toast(err.message, { error: true }); await reload(); }
  }

  const eventLabel = (mKey, date) => (date.slice(0, 4) === mKey.slice(0, 4) ? date.slice(5) : date); // 서버가 표에 쓰는 날짜 모양

  async function addEvent(mKey, date, title, cat, quiet = false) {
    const r = await api("/api/plan/month/event/add", { key: mKey, date, title, cat });
    await reload();
    if (!quiet) toast("일정을 추가했습니다", { undo: () => api("/api/plan/month/event/remove", { path: r.path, raw: eventLabel(mKey, date), title, cat }).then(reload).catch((e) => toast(e.message, { error: true })) });
    return r;
  }

  async function removeEvent(path, mKey, e) {
    try {
      await api("/api/plan/month/event/remove", { path, raw: e.raw, title: e.title, cat: e.cat });
      await reload();
      toast("일정을 지웠습니다", e.date ? { undo: () => addEvent(mKey, e.date, e.title, e.cat, true).then(() => toast("되돌렸습니다")).catch((er) => toast(er.message, { error: true })) } : {});
    } catch (err) { toast(err.message, { error: true }); await reload(); }
  }

  function weekRows(mFile) {
    if (!mFile.weeks.length) return h("p", { class: "day-empty" }, "주차 줄이 없어요 — 노트의 ‘주차별 계획’ 표에 줄을 더해보세요");
    return mFile.weeks.map((w) => {
      if (!w.goal) {
        const input = h("input", { type: "text", maxlength: 200, autocomplete: "off", placeholder: "이 주 목표 (Enter)", "aria-label": `${w.week} 목표` });
        return h("div", { class: "month-week edit" }, h("b", { style: "font-weight:400" }, w.week), h("small", null, w.range),
          h("form", { class: "wk-form", onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) saveWeekGoal(mFile.path, w.week, input.value, ""); } }, input), h("span"), h("span"));
      }
      return h("div", { class: `month-week edit${w.done ? " done" : ""}` }, h("b", { style: "font-weight:400" }, w.week), h("small", null, w.range), h("span", { class: "wk-goal" }, w.goal),
        h("button", { type: "button", class: "cb", role: "checkbox", "aria-checked": w.done, "aria-label": `${w.week} 목표 완료`, onclick: () => toggleWeekDone(mFile.path, w) }, icon("check")),
        h("button", { type: "button", class: "x-btn", "aria-label": `${w.week} 목표 지우기`, title: "지우기", onclick: () => clearWeekGoal(mFile.path, w) }, icon("x")));
    });
  }

  function eventPanel(mKey, mFile) {
    const first = `${mKey}-01`, inMonth = todayIso().slice(0, 7) === mKey;
    const date = h("input", { type: "date", value: inMonth ? todayIso() : first, "aria-label": "날짜" });
    const title = h("input", { type: "text", maxlength: 200, autocomplete: "off", placeholder: "일정 (예: 코딩테스트)", "aria-label": "일정" });
    const cat = h("input", { type: "text", maxlength: 20, autocomplete: "off", placeholder: "분류(선택)", "aria-label": "분류" });
    const form = h("form", { class: "event-add", onsubmit: async (e) => {
      e.preventDefault();
      if (!title.value.trim() || !date.value) return;
      try { await addEvent(mKey, date.value, title.value.trim(), cat.value.trim()); } catch (err) { toast(err.message, { error: true }); }
    } }, date, title, cat, h("button", { type: "submit", class: "btn btn-sm-fill" }, "추가"));
    const list = mFile && mFile.events.length ? mFile.events.map((e) => h("div", { class: "month-week ev-row" },
      h("span", null, e.date ? mdw(parseDate(e.date)) : e.raw), h("span", null, e.title), h("small", null, e.cat),
      h("button", { type: "button", class: "x-btn", "aria-label": `${e.title} 삭제`, title: "삭제", onclick: () => removeEvent(mFile.path, mKey, e) }, icon("x"))))
      : h("p", { class: "day-empty" }, "아직 일정이 없어요");
    return h("div", null, list, form);
  }

  /* ---------- 공통 조각: 할 일 한 줄 ---------- */

  function taskRow(t, { showDate = false } = {}) {
    const cb = h("button", {
      type: "button", class: `cb${statusOf(t) === "doing" ? " doing" : ""}`, role: "checkbox", "aria-checked": t.done ? "true" : statusOf(t) === "doing" ? "mixed" : "false",
      "aria-label": `${t.task}: ${{ todo: "할 일", doing: "진행 중", done: "완료" }[statusOf(t)]}. 누르면 ${{ todo: "진행 중", doing: "완료", done: "할 일" }[statusOf(t)]}으로`, disabled: t.canToggle === false || null,
      title: t.locked ? "자소서 제출본이 있어 완료로 봅니다" : t.canToggle === false ? "표에 ‘완료’ 칸이 없어 체크할 수 없습니다" : "누를 때마다 할 일 → 진행 중 → 완료",
      onclick: () => toggle(t),
    }, icon("check"));
    const movable = t.auto || t.path; // 자동 할 일은 날짜가 공고에서 정해져 휴지통으로만 끌 수 있다
    return h("div", {
      class: `task${t.done ? " done" : ""}${statusOf(t) === "doing" ? " doing" : ""}${movable ? " draggable" : ""}`, title: [t.task, t.note].filter(Boolean).join(" — "),
      draggable: movable ? "true" : null,
      ondragstart: movable ? (e) => startTaskDrag(e, t) : null,
      ondragend: movable ? endDrag : null,
    }, cb,
      h("div", { class: "task-text" }, t.task, (t.note || showDate) && h("small", null, [showDate && t.date ? mdw(parseDate(t.date)) : "", t.note].filter(Boolean).join(" · ")),
        h("span", { class: "task-tags" },
          h("span", { class: `cat-tag ${t.auto ? "auto" : catClass(t.cat)}` }, t.auto ? "자동" : t.cat || "분류 없음"),
          statusOf(t) === "doing" ? h("span", { class: "cat-tag doing" }, "진행 중") : null,
          estimate(t) ? h("span", { class: "est" }, fmtMin(estimate(t))) : null)),
      h("button", { type: "button", class: "x-btn", "aria-label": `${t.task} 삭제`, title: "삭제", onclick: () => remove(t) }, icon("x")));
  }

  // 주별 보드. 계획 화면과 홈이 같이 쓴다(prefix 로 요소 id 를 나눈다). 주를 넘기면 두 화면을 같이 다시 그린다
  const rerender = () => { render(); if (Pages.home) Pages.home.render(); };
  function buildWeekCard({ prefix = "plan" } = {}) {
    const thisMon = mondayOf(state.now);
    if (!S.week) S.week = thisMon;
    const mon = S.week, key = weekKey(mon), file = data().weeks.find((w) => w.key === key), isThis = iso(mon) === iso(thisMon);

    const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
    const weekTasks = days.flatMap((d) => onDay(iso(d)));
    const done = weekTasks.filter((t) => t.done).length;

    const nav = h("div", { class: "week-nav" },
      h("button", { type: "button", class: "icon-btn", "aria-label": "이전 주", onclick: () => { S.week = addDays(S.week, -7); rerender(); } }, icon("chev-l")),
      h("span", { class: "label" }, `${isThis ? "이번 주 " : ""}${md(mon)}~${md(addDays(mon, 6))}`),
      h("button", { type: "button", class: "icon-btn", "aria-label": "다음 주", onclick: () => { S.week = addDays(S.week, 7); rerender(); } }, icon("chev-r")),
      !isThis && h("button", { type: "button", class: "btn btn-sm-fill", onclick: () => { S.week = thisMon; rerender(); } }, "이번 주"),
      file ? noteA(file.ref, "plan", file.path, { class: "btn btn-sm-fill" }, "노트 열기") : h("button", { type: "button", class: "btn btn-sm-fill", onclick: () => createNote("weekly", key) }, "새 주간 계획"));

    const board = h("div", { class: "week-board" }, days.map((d) => {
      const i = iso(d), list = onDay(i).sort((a, b) => byStatus(a, b) || Number(!!a.auto) - Number(!!b.auto));
      const left = list.filter((t) => !t.done).reduce((n, t) => n + estimate(t), 0);
      const col = h("div", {
        id: `${prefix}-day-${i}`,
        class: `day-col${i === todayIso() ? " today" : ""}${d.getDay() === 0 || d.getDay() === 6 ? " off" : ""}`,
        ondragover: (e) => { if (!dragGoal && !(dragTask && !dragTask.auto)) return; e.preventDefault(); e.dataTransfer.dropEffect = dragTask ? "move" : "copy"; col.classList.add("drop"); },
        ondragleave: (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove("drop"); },
        ondrop: (e) => { e.preventDefault(); dragTask ? moveTask(dragTask, i) : dropGoal(i); },
      },
        h("div", { class: "day-head" }, h("b", null, WEEKDAY[d.getDay()]), h("small", null, md(d)),
          left ? h("span", { class: "day-load", title: "남은 할 일의 예상 시간" }, fmtMin(left)) : null,
          h("button", { type: "button", class: "plus", "aria-label": `${mdw(d)}에 할 일 추가`, title: "할 일 추가", onclick: () => openAdd({ date: i }) }, icon("plus"))),
        list.length ? list.map((t) => taskRow(t)) : h("p", { class: "day-empty" }, "할 일 없음"));
      return col;
    }));

    const placed = (text) => days.filter((d) => onDay(iso(d)).some((t) => !t.auto && t.task === text)).map((d) => WEEKDAY[d.getDay()]);
    const goals = goalPanel("weekly", key, file, { draggable: true, placed });
    const foot = h("div", { class: "card-b", style: "padding-top:0" }, h("p", { class: "today-group", style: "padding:0 0 8px" }, "이번 주 목표"), goals);

    const pct = weekTasks.length ? Math.round((done / weekTasks.length) * 100) : 0;
    const weekCard = card("주별", h("span", { class: "mini-progress", style: "min-width:0" }, weekTasks.length ? `${done}/${weekTasks.length} 완료 (${pct}%)` : "할 일이 없습니다 — 요일의 + 로 추가하세요"), h("div", null, board, foot), { actions: nav, id: `${prefix}Week` });
    return weekCard;
  }

  /* ---------- 화면 ---------- */

  function render() {
    const page = $("#page-plan");
    if (!ok()) {
      page.replaceChildren(card("계획", "위클리·먼슬리 계획 폴더를 찾지 못했습니다", h("div", { class: "note-empty" },
        `옵시디언 볼트 안의 위클리먼슬리계획 폴더를 읽습니다. ${data() && data().dir ? `찾은 위치: ${data().dir}` : "폴더가 없거나 서버가 볼트를 찾지 못했습니다."}`, h("br"),
        h("code", null, "python3 04_tools/dashboard/serve.py --plan-dir 폴더경로"))));
      return;
    }
    if (!S.month) S.month = new Date(state.now.getFullYear(), state.now.getMonth(), 1);
    const weekCard = buildWeekCard();

    // 지난 미완료 / 기한 없음
    const past = pastUndone(), open = undated();
    const pastCard = card("지난 미완료", past.length ? `${past.length}건 · 날짜가 지났는데 아직 안 끝낸 것` : "지난 미완료가 없습니다",
      past.length ? h("div", { class: "today-list" }, capped(past, "past", 30, (t) => taskRow(t, { showDate: true }))) : h("p", { class: "empty-note" }, "밀린 할 일이 없어요 🎉"));
    const undatedCard = card("기한 없음", open.length ? `${open.filter((t) => !t.done).length}건 남음` : "날짜를 정하지 않은 할 일",
      h("div", { class: "today-list" }, open.length ? capped(open, "undated", 30, (t) => taskRow(t)) : h("p", { class: "empty-note" }, "기한 없는 할 일이 없습니다"),
        h("button", { type: "button", class: "add-line", onclick: () => openAdd({ noDate: true }) }, icon("plus"), "기한 없는 할 일 추가")));

    // 월간
    const mKey = `${S.month.getFullYear()}-${String(S.month.getMonth() + 1).padStart(2, "0")}`, mFile = data().months.find((m) => m.key === mKey);
    const mNav = h("div", { class: "week-nav" },
      h("button", { type: "button", class: "icon-btn", "aria-label": "이전 달", onclick: () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() - 1, 1); render(); } }, icon("chev-l")),
      h("span", { class: "label" }, `${S.month.getFullYear()}년 ${S.month.getMonth() + 1}월`),
      h("button", { type: "button", class: "icon-btn", "aria-label": "다음 달", onclick: () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() + 1, 1); render(); } }, icon("chev-r")),
      mFile ? noteA(mFile.ref, "plan", mFile.path, { class: "btn btn-sm-fill" }, "노트 열기") : h("button", { type: "button", class: "btn btn-sm-fill", onclick: () => createNote("monthly", mKey) }, "새 월간 계획"));
    const label = (t, pad = "0 0 6px") => h("p", { class: "today-group", style: `padding:${pad}` }, t);
    const monthBody = h("div", { class: "card-b" }, h("div", { class: "split" },
      h("div", null, label("이번 달 목표"), goalPanel("monthly", mKey, mFile), label("주요 일정 (캘린더에도 나와요)", "18px 0 6px"), eventPanel(mKey, mFile)),
      h("div", null, label("주차별 계획"), mFile ? weekRows(mFile)
        : h("div", { class: "plan-cta", style: "padding:8px 0" }, `${mKey} 월간 계획 노트가 아직 없습니다. 목표나 일정을 추가하면 자동으로 만들어져요.`, h("br"), h("button", { type: "button", class: "btn", onclick: () => createNote("monthly", mKey) }, "빈 월간 계획 만들기")))));
    const monthCard = card("월간", "목표·주차별 계획·주요 일정을 여기서도, 옵시디언에서도 쓸 수 있어요", monthBody, { actions: mNav });

    const info = h("p", { class: "hint", style: "margin:-8px 4px 24px" }, "공고를 넣으면 마감 4일 전 “자소서 쓰기”, 3일 전 “포트폴리오 정리하기”, 1일 전 “최종 점검하고 제출하기”가 자동으로 들어옵니다(‘자동’ 표시). 마감이 없으면 ‘기한 없음’에 들어가고, 제출·종료된 공고의 할 일은 사라져요. 계획 파일은 ",
      noteA(data().backlogRef, "plan", "기한없음.md", { style: "color:var(--primary-text)" }, "기한없음.md"), "·주간·월간 노트를 옵시디언에서 고쳐도 됩니다.");

    // 밀린 할 일(지난 미완료)은 보여주지 않는다. 지난 주간 노트에는 그대로 남아 있고, SHOW_PAST 를 true 로 바꾸면 다시 보인다.
    const SHOW_PAST = false;
    page.replaceChildren(weekCard, SHOW_PAST ? h("div", { class: "split" }, pastCard, undatedCard) : undatedCard, monthCard, info);
  }

  Pages.plan = { render, show: () => {} };

  function jumpToDay(dayIso) {
    S.week = mondayOf(parseDate(dayIso));
    render();
    goto("plan");
    requestAnimationFrame(() => { const el = document.getElementById(`plan-day-${dayIso}`); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); });
  }

  return { buildWeekCard, tasks, onDay, pastUndone, undated, monthEvents, allEvents, openAdd, addTask, toggle, taskRow, ok, catClass, jumpToDay, paintCatsInto, knownCats };
})();
