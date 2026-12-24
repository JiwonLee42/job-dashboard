/* 현황 작업대(공고 넣기, 다음 할 일, 마감 일정과 확인할 것), 명령 목록(⌘K), 단축키.
   원칙: 공고 넣기가 제일 먼저 보이고, 지금 할 일 하나를 크게 보여 준다. 상세는 창으로 연다. */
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

  /* ---------- 왼쪽: 공고 · 마감 일정 · 전형 중 하나만 보여 준다 ---------- */
  // 탭 없이 마감 일정, 전형을 위에서 아래로 둔다. 예전 주소로 들어오면 그 위치로만 옮긴다.
  function showSeg(name) { const el = $(`.dk-pane[data-seg="${name}"]`); if (el) el.scrollIntoView({ block: "nearest" }); }

  const endOf = (p) => { const e = Job.deadlineEnd(p); return e ? e.getTime() : Infinity; };
  const isOpen = (p) => p._stage === "todo" || p._stage === "drafting";

  /* ---------- 다음 할 일: 지금 가장 급한 것 하나 ---------- */
  function pickNext() {
    const all = Job.postings().filter((p) => p._stage !== Job.DROPPED), today = new Date(state.now);
    today.setHours(0, 0, 0, 0);
    const daysTo = (d) => dayDiff(d, today);
    const dd = (n) => (n <= 0 ? "오늘" : `D-${n}`);
    const open = (p) => ({ label: "자세히", run: () => Detail.open(p) });
    const events = Job.process().filter((e) => e.date).map((e) => ({ ...e, days: daysTo(parseDate(e.date)) })).sort((a, b) => a.days - b.days);

    // 1. 일주일 안의 면접·시험
    const ev = events.find((e) => e.days >= 0 && e.days <= 7);
    if (ev) {
      const p = all.find((x) => x.id === ev.id);
      return { title: `${ev.company} ${ev.kind || "전형"} 준비`, sub: `${dd(ev.days)} · ${mdw(parseDate(ev.date))}${ev.time ? ` ${ev.time}` : ""}`, ...(p ? open(p) : {}) };
    }
    // 2. 일주일 안에 마감
    const due = all.filter((p) => isOpen(p) && !p.deadline.long && endOf(p) > state.now && daysTo(parseDate(p.deadline.date)) <= 7).sort((a, b) => endOf(a) - endOf(b))[0];
    if (due) return { title: `${due.company} ${due._stage === "drafting" ? "지원을 마무리해요" : "지원 준비를 시작하세요"}`,
      sub: `${dd(daysTo(parseDate(due.deadline.date)))} · ${mdw(parseDate(due.deadline.date))}${due.deadline.time ? ` ${due.deadline.time}` : ""} · ${due.role}`, ...open(due) };
    // 3. 합격한 뒤 잡힌 일정이 없는 곳. 지난 전형이 있으면 그 결과를 묻는다
    const passed = all.filter((p) => p._stage === "passed" && !/최종합격/.test(`${p.submit} ${p.next}`) && !events.some((e) => e.id === p.id && e.days >= 0));
    if (passed.length) {
      const p = passed[0], last = events.filter((e) => e.id === p.id).pop();
      return last ? { title: `${p.company} ${last.kind || "전형"} 결과가 나왔나요?`, sub: `${mdw(parseDate(last.date))}에 본 전형 · ${p.role}`, label: "결과 넣기", run: () => Detail.open(p) }
        : { title: `${p.company} 다음 전형을 알려 주세요`, sub: p.role, label: "전형 넣기", run: () => Job.askNext(p) };
    }
    // 4. 급한 것이 없으면 열려 있는 공고
    const later = all.filter((p) => isOpen(p) && endOf(p) > state.now).sort((a, b) => endOf(a) - endOf(b))[0];
    if (later) return { title: `${later.company} 지원 준비를 해요`, sub: later.role, ...open(later) };
    return null; // 급한 것이 없으면 카드를 두지 않는다. 공고 넣기 입력칸이 바로 위에 있다
  }

  function render() {
    if (!state.job) return;
    const n = pickNext(), box = $("#next");
    const bare = !Job.postings().length, sample = $("#sampleNow");
    $(".dk-list").hidden = bare;
    sample.hidden = !bare;
    if (bare && !sample.firstChild) sample.append(Sample.preview("schedule"));
    $("#intakeTitle").innerHTML = bare ? "공고를 붙여넣어 <b>시작해요</b>" : "공고를 붙여넣으면 <b>지원 준비</b>가 시작돼요.";
    box.hidden = !n;
    // 마감이 3일 안이면 시계 구름, 결과나 다음 전형을 물을 때는 물음표 구름
    box.dataset.mood = !n ? "" : /^(오늘|D-[123]\b)/.test(n.sub || "") ? "hurry" : /결과|전형을/.test(n.title) ? "ask" : "";
    if (n) box.replaceChildren(
      h("div", { class: "next-who" }, h("small", null, "다음 할 일"), h("h2", null, n.title), n.sub ? h("p", null, n.sub) : null),
      n.run ? h("button", { type: "button", class: "btn btn-primary", onclick: n.run }, n.label) : "");
  }

  $("#processPastMore").addEventListener("click", (e) => { $("#processPastList").hidden = false; e.currentTarget.hidden = true; });

  /* ---------- 명령(⌘K 목록과 단축키가 같이 쓴다) ---------- */

  const toTab = (t) => () => { if (!/^#\/job/.test(location.hash)) location.hash = "#/job"; Job.setTab(t); window.scrollTo({ top: 0 }); };
  function commands() {
    return [
      { tag: "명령", title: "공고 넣기", sub: "링크나 JD를 붙여넣어 분석", keys: "N", go: openIntake },
      { tag: "이동", title: "현황", sub: "오늘 카드, 마감 일정", keys: "1", go: toTab("now") },
      { tag: "이동", title: "공고 목록", sub: "현황 · 칸반 · 타임라인", keys: "2", go: toTab("posts") },
      { tag: "이동", title: "서류", sub: "문서 버전, 경험·문항 은행", keys: "3", go: toTab("docs") },
      { tag: "이동", title: "리포트", sub: "통과율과 누적 숫자", keys: "4", go: toTab("report") },
      { tag: "명령", title: "다시 읽기", sub: "파일에서 고친 내용 반영", keys: "R", go: () => App.reload() },
      { tag: "명령", title: "다크 · 라이트 전환", sub: "", keys: "D", go: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") },
      { tag: "명령", title: "공고 직접 추가", sub: "회사·마감일을 직접 입력", keys: "A", go: () => Manual.open() },
      { tag: "명령", title: "설정", sub: "공고 넣기 AI 연결 (Claude Code · API)", keys: "S", go: () => Settings.open() },
      { tag: "도움", title: "사용 가이드", sub: "어디까지 했는지 보기", go: () => Guide.open() },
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

  return { render, commands, openIntake, showSeg };
})();
