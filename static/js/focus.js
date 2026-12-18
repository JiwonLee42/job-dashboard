/* 현황 첫 화면의 "오늘" 카드, 명령 목록(⌘K), 단축키.
   원칙: 가장 중요한 것(가장 가까운 마감)을 제일 크게, 나머지는 작게, 공고 넣기는 필요할 때만 연다. */
const Focus = (() => {
  const day = () => iso(state.now);

  function countdown(p) {
    const end = Job.deadlineEnd(p), ms = end - state.now;
    if (ms <= 0) return { big: "마감", small: "" };
    const hrs = Math.floor(ms / 36e5), mins = Math.floor((ms % 36e5) / 6e4);
    if (hrs < 24) return { big: hrs ? `${hrs}시간` : `${mins}분`, small: hrs ? `${mins}분 남음` : "남음" };
    return { big: `D-${Math.ceil(ms / 864e5)}`, small: `${mdw(parseDate(p.deadline.date))}${p.deadline.time ? ` ${p.deadline.time}` : ""}` };
  }

  function ensureRoot() {
    let r = $("#focus");
    if (!r) {
      r = h("section", { id: "focus", class: "fo", "data-tab": "now", "aria-label": "오늘" });
      $("#jobTabs").after(r);
    }
    const tab = ($("#jobTabs [aria-selected=true]") || {}).dataset;
    r.classList.toggle("tab-off", !!tab && tab.tab !== "now");
    return r;
  }

  function openIntake() {
    Job.setTab("now");
    const card = $("#intake");
    card.dataset.collapsed = "false";
    card.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(() => $("#intakeText").focus(), 150);
  }

  function render() {
    if (!state.job) return;
    const root = ensureRoot(), posts = Job.postings(), groups = Job.groups();
    const intake = $("#intake");
    if (intake && intake.dataset.collapsed === undefined) intake.dataset.collapsed = "true";

    const next = groups[0] && groups[0].items[0];
    const main = h("div", { class: "fo-main" });
    if (next) {
      const c = countdown(next);
      main.append(
        h("span", { class: "fo-eyebrow" }, "가장 가까운 마감"),
        h("div", { class: "fo-count" }, c.big, c.small ? h("small", null, c.small) : null),
        h("div", { class: "fo-who" }, h("b", null, next.company), h("span", null, next.role)),
        next.next ? h("div", { class: "fo-next" }, h("span", { class: "clamp" }, `다음 한 단계 · ${next.next}`)) : null,
        h("div", { class: "fo-acts" },
          h("button", { type: "button", class: "btn", onclick: () => Detail.open(next) }, "상세 보기"),
          next.editable ? h("button", { type: "button", class: "btn ghost", onclick: () => Docs.submit(next) }, "제출 완료 기록") : null));
    } else {
      main.append(h("span", { class: "fo-eyebrow" }, "가장 가까운 마감"), h("div", { class: "fo-count" }, "없음"),
        h("div", { class: "fo-who" }, h("span", null, "다가오는 마감이 없어요. 새 공고를 넣어 보세요.")),
        h("div", { class: "fo-acts" }, h("button", { type: "button", class: "btn", onclick: openIntake }, "공고 넣기")));
    }

    const live = posts.filter((p) => p._stage !== Job.DROPPED);
    const stat = (label, n, pill, tone, go) => h("button", { type: "button", class: "fo-stat", onclick: go },
      h("em", null, label), h("b", null, n), h("span", { class: `pill ${tone}` }, pill));
    const soon = groups.filter((g) => g.days <= 3).reduce((s, g) => s + g.items.length, 0);
    const open = live.filter((p) => p._stage === "todo" || p._stage === "drafting").length;
    const wait = live.filter((p) => p._stage === "submitted").length;
    const check = live.filter((p) => p._stage === "lapsed").length;
    const quick = h("div", { class: "fo-quick" },
      stat("임박한 마감", soon, soon ? "D-3 이내" : "여유", soon ? "warn" : "ok", () => Job.setTab("posts")),
      stat("지원 가능", open, "준비 중", "info", () => Job.setTab("posts")),
      stat("결과 대기", wait, "제출 완료", "ok", () => Job.setTab("posts")),
      stat("확인 필요", check, check ? "기록 없음" : "없음", check ? "warn" : "ok", () => Job.setTab("posts")));

    // 준비도: 가장 가까운 공고의 분석·자소서·포트폴리오·제출 4단계를 체크리스트와 도넛으로
    let ready = null;
    if (next) {
      const steps = [...Job.prepSteps(next), { label: "제출", state: next._stage === "submitted" ? "done" : "todo" }];
      const score = steps.reduce((s, x) => s + (x.state === "done" ? 1 : x.state === "part" ? 0.5 : 0), 0) / steps.length;
      const R = 26, C = 2 * Math.PI * R;
      const ring = `<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><circle cx="32" cy="32" r="${R}" fill="none" stroke-width="7" class="ring-bg"/><circle cx="32" cy="32" r="${R}" fill="none" stroke-width="7" stroke-linecap="round" class="ring-fg" stroke-dasharray="${(C * score).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 32 32)"/></svg>`;
      const donut = h("div", { class: "fo-donut" });
      donut.innerHTML = ring;
      donut.append(h("b", null, Math.round(score * 100), h("small", null, " / 100")));
      ready = h("div", { class: "fo-ready" },
        h("div", { class: "fo-ready-h" }, donut, h("div", null, h("em", null, "지원 준비도"), h("span", null, `${next.company} 기준`))),
        h("ul", { class: "fo-steps" }, ...steps.map((s) => h("li", { class: s.state },
          h("i", { "aria-hidden": "true" }, s.state === "done" ? "✓" : ""), h("span", null, s.label),
          h("small", null, s.state === "done" ? "완료" : s.state === "part" ? "진행 중" : s.state === "unk" ? "확인 필요" : "전")))));
    }

    const list = h("div", { class: "fo-list" }, h("h3", null, "오늘 계획"));
    const todays = Plan.ok() ? Plan.onDay(day()).sort((a, b) => Number(a.done) - Number(b.done)) : [];
    if (todays.length) {
      todays.slice(0, 5).forEach((t) => {
        const st = t.status || (t.done ? "done" : "todo");
        list.append(h("button", { type: "button", class: `fo-task ${st}`, title: "눌러서 진행 중 → 완료로 바꾸기", onclick: () => Plan.toggle(t) },
          h("i"), h("span", null, t.task), st === "doing" ? h("small", null, "진행 중") : null));
      });
      if (todays.length > 5) list.append(h("p", { class: "fo-empty" }, `외 ${todays.length - 5}개`));
    } else list.append(h("p", { class: "fo-empty" }, "오늘 잡힌 할 일이 없어요"));
    list.append(h("button", { type: "button", class: "fo-add", onclick: () => Plan.openAdd({ date: day() }) }, "+ 할 일 추가"));

    root.replaceChildren(main, h("div", { class: "fo-side" }, quick, h("div", { class: "fo-pair" }, ready, list)));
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

  return { render, commands, openIntake };
})();
