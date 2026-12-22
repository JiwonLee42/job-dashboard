/* 현황 작업대(왼쪽: 공고 넣기와 목록, 오른쪽: 고른 공고), 명령 목록(⌘K), 단축키.
   원칙: 공고 넣기가 제일 먼저 보이고, 목록에서 고르면 화면을 옮기지 않고 옆에서 바로 본다. */
const Focus = (() => {
  const day = () => iso(state.now);

  function countdown(p) {
    const end = Job.deadlineEnd(p), ms = end - state.now;
    if (ms <= 0) return { big: "마감", small: "" };
    const hrs = Math.floor(ms / 36e5), mins = Math.floor((ms % 36e5) / 6e4);
    if (hrs < 24) return { big: hrs ? `${hrs}시간` : `${mins}분`, small: hrs ? `${mins}분 남음` : "남음" };
    return { big: `D-${Math.ceil(ms / 864e5)}`, small: `${mdw(parseDate(p.deadline.date))}${p.deadline.time ? ` ${p.deadline.time}` : ""}` };
  }

  function openIntake() {
    if (!/^#\/job/.test(location.hash)) location.hash = "#/job";
    Job.setTab("now");
    window.scrollTo({ top: 0 });
    setTimeout(() => $("#intakeText").focus(), 60);
  }

  /* ---------- 왼쪽: 공고 · 마감 일정 · 할 일 · 전형 중 하나만 보여 준다 ---------- */
  const SEGS = ["posts", "schedule", "todo", "process"];
  let seg = "posts", filter = "open", picked = null;

  function showSeg(name) {
    seg = SEGS.includes(name) ? name : "posts";
    $$("#deskSegs [role=tab]").forEach((b) => { const on = b.dataset.seg === seg; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
    $$(".dk-pane").forEach((el) => { el.hidden = el.dataset.seg !== seg; });
    if (seg === "schedule") window.dispatchEvent(new Event("resize")); // 숨어 있던 눈금자의 선을 다시 잰다
  }
  $("#deskSegs").addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b) showSeg(b.dataset.seg); });
  $("#deskSegs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    showSeg(SEGS[(SEGS.indexOf(seg) + (e.key === "ArrowRight" ? 1 : SEGS.length - 1)) % SEGS.length]);
    $("#deskSegs [aria-selected=true]").focus();
  });

  const endOf = (p) => { const e = Job.deadlineEnd(p); return e ? e.getTime() : Infinity; };
  const isOpen = (p) => p._stage === "todo" || p._stage === "drafting";
  const FILTERS = [
    { id: "open", label: "지원 가능", hit: isOpen },
    { id: "soon", label: "3일 안에 마감", hit: (p) => isOpen(p) && endOf(p) !== Infinity && endOf(p) > state.now && dayDiff(new Date(endOf(p)), state.now) <= 3 },
    { id: "wait", label: "결과 대기", hit: (p) => p._stage === "submitted" },
    { id: "check", label: "마감 지남", hit: (p) => p._stage === "lapsed" },
  ];
  const listOf = (id) => Job.postings().filter((p) => p._stage !== Job.DROPPED && FILTERS.find((f) => f.id === id).hit(p)).sort((a, b) => endOf(a) - endOf(b));

  function dday(p) {
    if (p._stage === "submitted") return "제출";
    if (p._stage === "lapsed") return "지남";
    if (endOf(p) === Infinity) return p.deadline.kind === "rolling" ? "상시" : "미정";
    const n = dayDiff(new Date(endOf(p)), state.now);
    return n <= 0 ? "오늘" : `D-${n}`;
  }

  function paintList() {
    const items = listOf(filter), box = $("#deskPosts");
    box.replaceChildren(
      h("div", { class: "dk-filters", role: "group", "aria-label": "공고 거르기" }, ...FILTERS.map((f) =>
        h("button", { type: "button", "aria-pressed": String(f.id === filter), onclick: () => { filter = f.id; paintList(); } }, f.label, h("b", null, listOf(f.id).length)))),
      items.length ? h("ul", { class: "dk-rows" }, ...items.map((p) => h("li", null,
        h("button", { type: "button", class: "dk-row", "data-id": p.id, "aria-pressed": String(!!picked && picked.id === p.id), onclick: () => select(p, true) },
          h("span", { class: `dk-day${FILTERS[1].hit(p) ? " soon" : ""}` }, dday(p)),
          h("span", { class: "dk-who" }, h("b", null, p.company), h("small", null, p.role || "직무 미정")),
          bar(ready(p), `준비 ${ready(p)}%`)))))
        : h("p", { class: "dk-empty" }, filter === "open" ? "준비 중인 공고가 없어요. 위에 링크를 붙여넣어 시작해 보세요." : "해당하는 공고가 없어요."));
  }

  /* ---------- 오른쪽: 고른 공고 ---------- */
  function select(p, byUser) {
    picked = p;
    $$(".dk-row").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === String(p.id))));
    paintSide();
    if (byUser && matchMedia("(max-width: 960px)").matches) $("#deskSide").scrollIntoView({ block: "start", behavior: "smooth" });
  }

  const PCT = { done: 100, part: 60, unk: 0, todo: 0 };
  const sent = (p) => ["submitted", "passed", "rejected"].includes(p._stage);
  const stepsOf = (p) => [...Job.prepSteps(p), { label: "제출", state: sent(p) ? "done" : "todo" }];
  const ready = (p) => { const s = stepsOf(p); return Math.round(s.reduce((n, x) => n + PCT[x.state], 0) / s.length); };
  const bar = (n, label) => h("span", { class: "wt", role: "img", "aria-label": label, title: label }, h("i", { style: `width:${n}%` }));
  const SIDE_TABS = [["todo", "할 일"], ["essay", "자소서"], ["info", "공고 정보"]];
  let sideTab = "todo";

  function paintSide() {
    const side = $("#deskSide"), p = picked;
    if (!p) { side.replaceChildren(h("p", { class: "dk-empty" }, "공고를 넣으면 마감과 준비 상황이 여기에 보여요.")); return; }
    const c = { big: isOpen(p) ? dday(p) : Job.stageLabel(p._stage), small: Detail.deadlineText(p).split(" · ")[0] };
    const word = { done: "완료", part: "진행 중", unk: "확인 필요", todo: "전" };
    const host = h("div", { class: "sd-body", role: "tabpanel" });
    side.replaceChildren(
      h("header", { class: "sd-head" },
        h("div", { class: "sd-who" }, h("h2", null, p.company), h("p", null, p.role || "직무 미정")),
        h("p", { class: "sd-count" }, h("b", null, c.big), h("span", null, c.small)),
        h("ul", { class: "sd-prep" }, ...stepsOf(p).map((s) => h("li", null, h("span", null, s.label.replace("공고·직무 ", "")), bar(PCT[s.state], word[s.state]), h("small", null, word[s.state]))))),
      h("div", { class: "dk-segs", role: "tablist", "aria-label": "공고 내용 나눠 보기" }, ...SIDE_TABS.map(([id, name]) =>
        h("button", { type: "button", role: "tab", "data-side": id, "aria-selected": String(id === sideTab), onclick: () => { sideTab = id; paintSide(); $(`#deskSide [data-side="${id}"]`).focus(); } }, name))),
      host,
      h("footer", { class: "sd-acts" },
        p.url ? h("button", { type: "button", class: "btn", onclick: () => Detail.open(p, { split: true }) }, "공고 원문") : h("button", { type: "button", class: "btn", onclick: () => Detail.open(p) }, "전체 보기"),
        p.editable && isOpen(p) ? h("button", { type: "button", class: "btn btn-primary", onclick: () => Docs.submit(p) }, "제출 완료") : null));
    Detail.mount(p, host, sideTab);
  }

  function paintToday() {
    const list = h("div", { class: "dk-today" }, h("h3", null, "오늘 계획"));
    const todays = Plan.ok() ? Plan.onDay(day()).sort((a, b) => Number(a.done) - Number(b.done)) : [];
    if (todays.length) {
      todays.forEach((t) => {
        const st = t.status || (t.done ? "done" : "todo");
        list.append(h("button", { type: "button", class: `fo-task ${st}`, title: "눌러서 진행 중, 완료로 바꾸기", onclick: () => Plan.toggle(t) },
          h("i"), h("span", null, t.task), st === "doing" ? h("small", null, "진행 중") : null));
      });
    } else list.append(h("p", { class: "fo-empty" }, "오늘 잡힌 할 일이 없어요"));
    list.append(h("button", { type: "button", class: "fo-add", onclick: () => Plan.openAdd({ date: day() }) }, "할 일 추가"));
    $("#todayPlan").replaceChildren(list);
  }

  function render() {
    if (!state.job) return;
    const all = Job.postings(), old = $("#deskSide .sd-body"), top = old ? old.scrollTop : 0;
    picked = (picked && all.find((p) => p.id === picked.id && p._stage !== Job.DROPPED)) || listOf("open").find((p) => endOf(p) > state.now) || listOf("wait")[0] || null;
    showSeg(seg);
    paintList();
    paintSide();
    paintToday();
    const body = $("#deskSide .sd-body");
    if (body) body.scrollTop = top;
  }

  /* ---------- 명령(⌘K 목록과 단축키가 같이 쓴다) ---------- */

  const toTab = (t) => () => { if (!/^#\/job/.test(location.hash)) location.hash = "#/job"; Job.setTab(t); window.scrollTo({ top: 0 }); };
  function commands() {
    return [
      { tag: "명령", title: "공고 넣기", sub: "링크나 JD를 붙여넣어 AI로 분석", keys: "N", go: openIntake },
      { tag: "이동", title: "현황", sub: "오늘 카드, 마감 일정", keys: "1", go: toTab("now") },
      { tag: "이동", title: "공고 목록", sub: "표 · 칸반 · 타임라인", keys: "2", go: toTab("posts") },
      { tag: "이동", title: "서류", sub: "문서 버전, 경험·문항 은행", keys: "3", go: toTab("docs") },
      { tag: "이동", title: "리포트", sub: "통과율과 누적 숫자", keys: "4", go: toTab("report") },
      { tag: "이동", title: "할 일", sub: "주간·월간 계획", keys: "T", go: () => goto("plan") },
      { tag: "명령", title: "다시 읽기", sub: "옵시디언에서 고친 내용 반영", keys: "R", go: () => App.reload() },
      { tag: "명령", title: "다크 · 라이트 전환", sub: "", keys: "D", go: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") },
      { tag: "명령", title: "공고 직접 추가", sub: "회사·마감일을 직접 입력", keys: "A", go: () => Manual.open() },
      { tag: "명령", title: "설정", sub: "공고 넣기 AI 연결 (Claude Code · API)", keys: "S", go: () => Settings.open() },
      { tag: "도움", title: "시작 체크리스트", sub: "어디까지 했는지 보기", go: () => Guide.open() },
      { tag: "도움", title: "단축키 보기", sub: "", keys: "?", go: help },
    ];
  }

  function help() {
    const d = h("dialog", { class: "dlg kb" }, h("h2", null, "단축키"),
      h("dl", null, ...commands().filter((c) => c.keys).flatMap((c) => [h("dt", null, h("kbd", null, c.keys)), h("dd", null, `${c.title}`)]),
        h("dt", null, h("kbd", null, "⌘K")), h("dd", null, "검색과 명령"), h("dt", null, h("kbd", null, "/")), h("dd", null, "검색창으로 이동")),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => d.close() }, "닫기")));
    d.addEventListener("close", () => d.remove());
    document.body.append(d);
    d.showModal();
  }

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const a = document.activeElement;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
    if ($$("dialog").some((d) => d.open)) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const hit = commands().find((c) => c.keys && c.keys.toLowerCase() === k);
    if (hit) { e.preventDefault(); hit.go(); }
    else if (k === "/") { e.preventDefault(); const q = $("#q"); q.focus(); q.select(); }
  });

  return { render, commands, openIntake, showSeg, select };
})();
