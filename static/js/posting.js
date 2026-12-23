/* 공고 상세: 공고 하나에 걸린 할 일·공고 정보·Fit·쓴 경험·자소서 문항·면접 질문·제출 기록·문서를 오른쪽 패널 한 곳에 모은다.
   원본은 대시보드.md(공고 행)와 공고 폴더의 문서(/api/posting). 읽기만 한다. */
const Detail = (() => {
  let current = null, lastFocus = null, side = null; // side: 옆에 띄운 것(page, resume, portfolio)
  const cache = new Map(), pages = new Map();

  const fitOf = (p, d) => (d && d.fit && d.fit.score) || (() => { const m = /Fit\s*(?:약\s*)?(\d{2,3})/.exec(`${p.analysis || ""} ${p.next || ""} ${p.note || ""}`); return m ? Number(m[1]) : null; })();
  const fileName = (rel) => rel.split("/").pop().replace(/\.md$/, "");
  /* 기록에 남는 "마스터_이력서.md#0cd7cf7" 은 해시와 확장자를 떼고 이름만 보여 준다 */
  const plain = (v) => String(v || "").split(",").map((s) => fileName(s.trim().replace(/#[0-9a-f]{6,}$/i, "")).replace(/\.(pdf|docx|hwp)$/i, "").replace(/_/g, " ")).filter(Boolean).join(", ");

  function section(title, count, ...body) {
    const kids = body.flat().filter(Boolean);
    if (!kids.length) return null;
    return h("section", { class: "pd-sec" }, h("h3", null, title, count != null ? h("small", null, `${count}`) : null), ...kids);
  }

  function deadlineText(p) {
    const dl = p.deadline;
    if (!dl) return "마감 확인 필요";
    if (!dl.date) return dl.label || "마감 미정";
    const d = parseDate(dl.date), days = dayDiff(d, state.now);
    const when = `${d.getMonth() + 1}/${d.getDate()}(${"일월화수목금토"[d.getDay()]})${dl.time ? ` ${dl.time}` : ""}`;
    return days < 0 ? `${when} 마감 지남` : `${when} · ${Job.whenWord(days)}`;
  }

  function tasksFor(p) {
    const fromBoard = (state.job.todo || []).filter((t) => t.postId === p.id)
      .map((t) => ({ label: t.action, when: t.date ? t.date.slice(5).replace("-", "/") : "", done: t.done, src: "지금 할 일" }));
    const fromPlan = (typeof Plan !== "undefined" && Plan.ok && Plan.ok() ? Plan.tasks() : []).filter((t) => t.posting === p)
      .map((t) => ({ label: t.task.replace(/ · .*$/, ""), when: t.date ? t.date.slice(5).replace("-", "/") : "기한 없음", done: t.done, src: "자동" }));
    return [...fromPlan, ...fromBoard];
  }

  /* "Fit 점수란?" 작은 설명. 배점은 직무분석 채점 기준과 같다 */
  function fitHelp() {
    const pop = h("div", { id: "fitHelp", class: "fit-pop", popover: "auto" }, h("b", null, "Fit 점수란?"),
      h("p", null, "이 공고와 내 경험이 얼마나 맞물리는지를 100점 만점으로 계산한 값이에요."),
      h("ul", null, h("li", null, "필수 자격 45점"), h("li", null, "직무 역량 35점"), h("li", null, "문화·성향 20점")),
      h("p", null, "AI가 매긴 참고용 점수라 합격 가능성과는 다를 수 있어요."));
    return [h("button", { type: "button", class: "fit-q", popovertarget: "fitHelp", "aria-label": "Fit 점수란?" }, "?"), pop];
  }

  function head(p, d) {
    const fit = fitOf(p, d);
    const links = [
      ...[p.url && ["page", "공고 원문"], ["resume", "이력서"], ["portfolio", "포트폴리오"]].filter(Boolean).map(([k, label]) =>
        h("button", { type: "button", class: "btn-sm" + (side === k ? " on" : ""), "aria-pressed": String(side === k), onclick: () => show(side === k ? null : k) }, label)),
      p.url && h("a", { class: "btn-sm", href: p.url, target: "_blank", rel: "noopener noreferrer" }, "새 탭에서 열기"),
      !p.doc && h("button", { type: "button", class: "btn-sm", title: "직무분석·지원전략 문서를 만들어요(Claude Code, 몇 분)", onclick: () => Intake.deep(p) }, "Claude Code로 깊게 분석"),
      p.doc && (() => { const l = Job.docLink(p.doc); return h("a", { class: "btn-sm", href: l.href, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, "분석 문서 열기"); })(),
    ].filter(Boolean);
    return h("header", { class: "pd-head" },
      h("div", { class: "pd-title" },
        h("p", { class: "pd-company" }, p.company, p.priority ? h("span", { class: "tag" }, "우선") : null),
        h("h2", { id: "pdTitle" }, p.role || "직무 미정")),
      h("div", { class: "pd-meta" },
        h("span", { class: "pd-pill" }, Job.stageLabel(p._stage)),
        h("span", null, deadlineText(p)),
        fit ? h("span", { class: "pd-fit" }, `Fit ${fit}`, ...fitHelp()) : null),
      links.length ? h("div", { class: "pd-links" }, ...links) : null,
      h("button", { type: "button", class: "pd-close", "aria-label": "닫기", onclick: close }, "✕"));
  }

  function progress(p) {
    const rows = [["분석", p.analysis], ["자소서", p.essay], ["포트폴리오", p.portfolio], ["제출", p.submit]];
    return h("dl", { class: "pd-prog" }, ...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v || "—")]));
  }

  function originalPreview() { return null; }

  /* 오른쪽에 공고 페이지를 같이 띄운다. 사이트가 다른 화면에 넣는 것을 막으면 본문 텍스트로 대신 보여 준다. */
  function viewer(p) {
    const box = h("section", { class: "pd-view", "aria-label": "공고 원문" });
    const bar = h("div", { class: "pd-view-bar" }, h("b", null, "공고 원문"), h("span", { class: "pd-view-host" }, ""),
      h("button", { type: "button", class: "btn-sm", onclick: async () => {
        try { await navigator.clipboard.writeText(p.url); toast("링크를 복사했어요"); } catch (e) { toast("복사하지 못했어요"); }
      } }, "링크 복사"),
      h("a", { class: "btn-sm", href: p.url, target: "_blank", rel: "noopener noreferrer" }, "새 탭에서 열기 ↗"));
    const area = h("div", { class: "pd-view-area" }, h("p", { class: "pd-view-note" }, "공고 페이지를 불러오는 중…"));
    box.append(bar, area);
    (async () => {
      let r = pages.get(p.url);
      try {
        if (!r) {
          const res = await fetch(`/api/posting/page?url=${encodeURIComponent(p.url)}`);
          r = await res.json();
          if (!res.ok) throw new Error(r.error || res.statusText);
          pages.set(p.url, r);
        }
      } catch (e) {
        area.replaceChildren(h("p", { class: "pd-view-note" }, `${e.message}. 위의 새 탭에서 열기를 눌러 주세요.`));
        return;
      }
      bar.querySelector(".pd-view-host").textContent = r.host;
      if (r.embeddable) {
        area.replaceChildren(h("iframe", { class: "pd-view-frame", src: r.url, sandbox: "allow-scripts allow-same-origin allow-forms allow-popups", title: `${p.company} 공고 원문`, referrerpolicy: "no-referrer" }));
      } else {
        area.replaceChildren(
          h("p", { class: "pd-view-note" }, "이 사이트는 다른 화면에 넣을 수 없게 막아 두었어요. 본문만 가져와서 보여 드려요."),
          r.text ? h("pre", { class: "pd-view-text" }, r.text) : h("p", { class: "pd-view-note" }, "본문을 읽지 못했어요(자바스크립트로 그려지는 페이지일 수 있어요). 새 탭에서 열어 주세요."));
      }
    })();
    return box;
  }

  const KINDS = { resume: "이력서", portfolio: "포트폴리오" };

  /* 마크다운은 제목·목록·문단만 살려 읽기 좋게 보여 준다. 글자로만 넣으므로 문서 안 태그는 실행되지 않는다. */
  function readable(text) {
    const out = h("div", { class: "pd-doc" });
    let list = null;
    for (const raw of text.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")) {
      const line = raw.replace(/\*\*|`|<!--.*?-->/g, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
      const head = /^(#{1,6})\s+(.*)/.exec(line), item = /^(?:[-*+]|\d+\.)\s+(.*)/.exec(line);
      if (item) { if (!list) out.append((list = h("ul"))); list.append(h("li", null, item[1])); continue; }
      list = null;
      if (!line || /^\|?[\s:|-]+$/.test(line)) continue;
      if (head) out.append(h(head[1].length < 3 ? "h3" : "h4", null, head[2]));
      else if (line.startsWith("|")) out.append(h("p", null, line.split("|").map((c) => c.trim()).filter(Boolean).join("  ·  ")));
      else out.append(h("p", null, line.replace(/^>\s?/, "")));
    }
    return out;
  }

  /* 오른쪽에 이력서나 포트폴리오를 띄운다. 한 번에 파일 하나. */
  function docViewer(p, kind) {
    const box = h("section", { class: "pd-view", "aria-label": KINDS[kind] });
    const pick = h("select", { class: "pd-view-pick", "aria-label": `${KINDS[kind]} 파일` });
    const open = h("button", { type: "button", class: "btn-sm", hidden: true }, "파일 열기");
    const area = h("div", { class: "pd-view-area" }, h("p", { class: "pd-view-note" }, "불러오는 중…"));
    box.append(h("div", { class: "pd-view-bar" }, h("b", null, KINDS[kind]), pick, open,
      h("button", { type: "button", class: "btn-sm", onclick: () => show(null) }, "닫기")), area);
    const note = (text) => area.replaceChildren(h("p", { class: "pd-view-note" }, text));
    async function load(f) {
      const url = `/api/docs/file?p=${encodeURIComponent(f.path)}`;
      open.hidden = false;
      open.onclick = async () => { try { await api("/api/docs/open", { path: f.path }); } catch (e) { toast(e.message, { error: true }); } };
      if (f.ext === ".pdf") return area.replaceChildren(h("iframe", { class: "pd-view-frame", src: url, title: `${KINDS[kind]} 미리보기` }));
      if (!f.text) return note("이 형식은 화면에서 보여 줄 수 없어요. 파일 열기를 눌러 주세요");
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error();
        area.replaceChildren(readable(await res.text()));
      } catch (e) { note("파일을 읽지 못했어요"); }
    }
    (async () => {
      let files;
      try {
        const res = await fetch(`/api/docs/list?doc=${encodeURIComponent(p.doc || "")}`);
        files = (await res.json())[kind] || [];
        if (!res.ok) throw new Error();
      } catch (e) { pick.hidden = true; return note("서류 목록을 읽지 못했어요"); }
      if (!files.length) { pick.hidden = true; return note(`아직 ${KINDS[kind]} 파일이 없어요`); }
      pick.append(...files.map((f, i) => h("option", { value: String(i) },
        `${f.mine ? "이 공고용" : "기본"} · ${f.name.replace(/\.(md|txt|pdf|docx?|hwp|html)$/i, "").replace(/_/g, " ")}`)));
      pick.onchange = () => load(files[Number(pick.value)]);
      load(files[0]);
    })();
    return box;
  }

  function show(kind) {
    side = kind;
    setDock();
    if (current) paint(current, current.doc ? cache.get(current.doc) || null : null);
  }

  const trim = (s) => String(s || "").replace(/[.。]\s*$/, "");
  /* "회사: …" 꼴은 이름과 값 두 칸으로, 나머지는 아래에 한 줄씩 */
  function facts(lines) {
    const pairs = [], rest = [];
    for (const t of lines) { const m = /^([^:：]{1,12})[:：]\s*(.+)$/.exec(trim(t)); m ? pairs.push([m[1], m[2]]) : rest.push(trim(t)); }
    return [pairs.length ? h("dl", { class: "pd-facts" }, ...pairs.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])) : null,
      rest.length ? h("ul", { class: "pd-list" }, ...rest.map((t) => h("li", null, t))) : null];
  }

  /* "확인 필요", "작성하지 않는다" 같은 메모는 문항이 아니다 */
  const realQs = (d) => d.questions.filter((q) => { const s = String(q.question || q.title || "").trim(); return s && !/작성하지 않|확인 필요|확인해야|로그인/.test(s); });

  function questions(p, d) {
    const box = h("div", { class: "pd-qbox" }), key = `q:${d.folder}`;
    const list = (qs) => h("ol", { class: "pd-qs" }, ...qs.map((q) => h("li", null,
      h("p", null, q.question || q.title), h("small", null, [q.count && `${q.count}자 작성`, q.limit && `${q.limit}자 제한`].filter(Boolean).join(" / ") || "글자 수 미기록"),
      h("button", { type: "button", class: "btn-sm pd-assemble", onclick: () => Essay.open(p, d, q) }, "자소서 쓰기"))));
    const doc = d.questionsDoc ? (() => { const l = Job.docLink(d.questionsDoc); return h("a", { class: "pd-more", href: l.href, target: l.external ? "_blank" : null }, "문항 문서 열기"); })() : null;

    function paste(prev = []) {
      const ta = h("textarea", { class: "pd-paste", rows: 4, "aria-label": "자소서 문항 붙여넣기", placeholder: "문항을 한 줄에 하나씩 붙여 넣어 주세요" });
      ta.value = prev.join("\n");
      const save = h("button", { type: "button", class: "btn-sm", onclick: async () => {
        const qs = ta.value.split("\n").map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
        if (!qs.length) { ta.focus(); return; }
        try { await api("/api/essay/save", { key, questions: qs }); show(qs); } catch (e) { toast(e.message, { error: true }); }
      } }, "문항 넣기");
      box.replaceChildren(h("p", { class: "pd-note" }, "로그인해야 볼 수 있는 문항이에요. 지원 화면에서 복사해 붙여 넣어 주세요"), ta, save, doc || "");
    }
    function show(pasted) {
      box.replaceChildren(list(pasted.map((s, i) => ({ title: `문항 ${i + 1}`, question: s }))),
        h("button", { type: "button", class: "more", onclick: () => paste(pasted) }, "문항 고치기"), doc || "");
    }

    const real = realQs(d);
    if (real.length) box.replaceChildren(list(real), doc || "");
    else { paste(); api("/api/essay/get", { key }).then((r) => { if (r.questions && r.questions.length) show(r.questions); }).catch(() => {}); }
    return box;
  }

  function body(p, d, err) {
    const events = Job.process().filter((e) => e.id === p.id);
    const log = p.log || [];
    const subs = (d && d.submissions) || [];
    return [
      originalPreview(p),
      section("진행 상황", null, progress(p)),
      events.length ? section("전형 일정", events.length, h("ul", { class: "pd-list" }, ...events.map((e) => h("li", null, h("b", null, e.raw), ` ${e.kind}`, e.note ? h("small", null, e.note) : null)))) : null,
      err ? h("p", { class: "pd-empty" }, err) : !d ? h("p", { class: "pd-empty" }, "공고 폴더 문서를 읽는 중…") : [
        section("공고 정보", null, d.info.length ? facts(d.info) : null),
        d.fit.rows.length ? section("Fit 진단", null, d.fit.verdict ? h("p", { class: "pd-verdict" }, d.fit.verdict) : null,
          h("ul", { class: "pd-fitrows" }, ...d.fit.rows.map((r) => h("li", null, h("span", null, r.area), h("b", null, r.score), r.why ? h("small", null, r.why) : null)))) : null,
        section("AI 추천 프로젝트", d.experiences.length || null, d.experiences.length ? h("ul", { class: "pd-exp" }, ...d.experiences.map((x) => h("li", null, h("b", null, x.name),
          ...[["추천 이유", x.why], ["근거", x.basis]].filter(([, v]) => v).map(([k, v]) => h("span", null, h("em", null, k), trim(v))),
          x.why || x.basis ? null : h("span", null, "근거가 아직 없어요. AI 분석을 다시 실행해 주세요")))) : null),
        section("자소서 문항", realQs(d).length || null, questions(p, d)),
        section("면접 예상 질문", d.interviewCount || null, d.interview.length ? h("ul", { class: "pd-list" }, ...d.interview.map((q) => h("li", null, trim(q)))) : null,
          d.interviewCount > d.interview.length ? h("p", { class: "pd-more-t" }, `외 ${d.interviewCount - d.interview.length}개`) : null,
          ...d.interviewDocs.map((rel) => { const l = Job.docLink(rel); return h("a", { class: "pd-more", href: l.href, target: l.external ? "_blank" : null }, `${fileName(rel)} 열기`); })),
        section("준비 체크리스트", null, d.checklist.length ? h("ul", { class: "pd-list" }, ...d.checklist.map((t) => h("li", null, trim(t)))) : null),
      ],
      section("제출 기록", (log.length + subs.length) || null,
        log.length ? h("ul", { class: "pd-list" }, ...log.map((e) => h("li", null, h("b", null, e.date), ` ${e.event}`, e.next ? h("small", null, e.next) : null,
          ...[["이력서", e.resume], ["포트폴리오", e.portfolio]].filter(([, v]) => v && v !== "-").map(([k, v]) => h("small", null, `${k} · ${plain(v)}`))))) : null,
        subs.length ? h("ul", { class: "pd-list" }, ...subs.map((s) => h("li", null, h("b", null, `제출본 ${s.date}`), h("small", null, plain(s.files.join(",")))))) : null),
      d && d.files.length ? section("문서", d.files.length, h("ul", { class: "pd-files" }, ...d.files.map((rel) => {
        const l = Job.docLink(rel);
        return h("li", null, h("a", { href: l.href, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, h("span", null, plain(rel)), h("i", { "aria-hidden": "true" }, "열기")));
      }))) : null,
    ];
  }

  function paint(p, d, err) {
    const panel = $("#pdPanel");
    const view = side === "page" ? (p.url ? viewer(p) : null) : side ? docViewer(p, side) : null;
    panel.classList.toggle("split", !!view);
    panel.replaceChildren(h("div", { class: "pd-main" }, head(p, d), h("div", { class: "pd-body" }, ...body(p, d, err).flat().filter(Boolean))), ...(view ? [view] : []));
  }

  /* 상세는 언제나 가운데 창이다. */
  function setDock() {
    document.body.classList.remove("pd-dock");
    $("#pdPanel").setAttribute("aria-modal", "true");
  }
  function mark(p) {
    $$(".tr.body.sel").forEach((el) => el.classList.remove("sel"));
    const el = p && document.getElementById(`p-${Job.postings().indexOf(p)}`);
    if (el) el.classList.add("sel");
  }

  /* 현황 오른쪽 자리에 같은 내용을 그린다. */
  const SIDE = {
    todo: ["전형 일정", "준비 체크리스트"],
    essay: ["자소서 문항", "AI 추천 프로젝트", "면접 예상 질문"],
    info: ["공고 정보", "Fit 진단", "제출 기록", "문서"],
  };
  const EMPTY = { todo: "아직 진행 기록이 없어요.", essay: "아직 정리한 문항이 없어요.", info: "아직 정리한 공고 정보가 없어요." };
  SIDE.all = [...SIDE.todo, ...SIDE.essay, ...SIDE.info];
  EMPTY.all = EMPTY.info;
  async function mount(p, host, tab = "all") {
    host.dataset.pid = p.id;
    const put = (d, err) => {
      const all = body(p, d, err).flat().filter(Boolean), title = (el) => { const t = el.querySelector("h3"); return t ? t.firstChild.textContent : ""; };
      const picked = SIDE[tab].flatMap((name) => all.filter((el) => title(el) === name));
      const notes = tab === "todo" ? [] : all.filter((el) => el.classList.contains("pd-empty")); // 읽는 중, 읽기 실패
      host.replaceChildren(...picked, ...notes);
      if (!host.children.length) host.append(h("p", { class: "pd-empty" }, EMPTY[tab]));
    };
    const cached = p.doc && cache.get(p.doc);
    put(cached || null, p.doc ? null : "연결된 공고 폴더가 없어 목록에 적힌 정보만 보여요.");
    if (!p.doc || cached) return;
    try {
      const res = await fetch(`/api/posting?doc=${encodeURIComponent(p.doc)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || res.statusText);
      cache.set(p.doc, d);
      if (host.isConnected && host.dataset.pid === String(p.id)) put(d);
    } catch (e) {
      if (host.isConnected && host.dataset.pid === String(p.id)) put(null, `공고 폴더를 읽지 못했어요: ${e.message}`);
    }
  }

  async function open(p, opts = {}) {
    if (!p) return;
    current = p;
    side = opts.split && p.url ? "page" : null;
    lastFocus = document.activeElement;
    const root = $("#pd");
    root.hidden = false;
    setDock();
    document.body.classList.add("pd-open");
    const cached = p.doc && cache.get(p.doc);
    paint(p, cached || null, p.doc ? null : "대시보드에 연결된 공고 폴더가 없어 대시보드 정보만 보여요.");
    $("#pdPanel").focus();
    mark(p);
    if (!p.doc || cached) return;
    try {
      const res = await fetch(`/api/posting?doc=${encodeURIComponent(p.doc)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || res.statusText);
      cache.set(p.doc, d);
      if (current === p) paint(p, d);
    } catch (e) {
      if (current === p) paint(p, null, `공고 폴더를 읽지 못했어요: ${e.message}`);
    }
  }

  function close() {
    if (!current) return;
    current = null; side = null;
    $("#pdPanel").classList.remove("split");
    $("#pd").hidden = true;
    document.body.classList.remove("pd-open", "pd-dock");
    mark(null);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && current) close(); });
  addEventListener("hashchange", () => { if (current) close(); }); // 다른 화면으로 가면 닫는다
  document.addEventListener("DOMContentLoaded", () => { const bd = $("#pdBackdrop"); if (bd) bd.addEventListener("click", close); });

  return { open, close, mount, deadlineText, refresh: () => { cache.clear(); if (current) { const id = current.id; const p = Job.postings().find((x) => x.id === id); if (p) open(p); else close(); } } };
})();
