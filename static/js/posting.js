/* 공고 상세: 공고 하나에 걸린 할 일·공고 정보·Fit·쓴 경험·자소서 문항·면접 질문·제출 기록·문서를 오른쪽 패널 한 곳에 모은다.
   원본은 대시보드.md(공고 행)와 공고 폴더의 문서(/api/posting). 읽기만 한다. */
const Detail = (() => {
  let current = null, lastFocus = null, side = null; // side: 옆에 띄운 것(page, resume, portfolio)
  const cache = new Map(), pages = new Map();

  const fitOf = (p, d) => (d && d.fit && d.fit.score) || (() => { const m = /Fit\s*(?:약\s*)?(\d{2,3})/.exec(`${p.analysis || ""} ${p.next || ""} ${p.note || ""}`); return m ? Number(m[1]) : null; })();
  const fileName = (rel) => rel.split("/").pop().replace(/\.md$/, "");
  /* 기록에 남는 "마스터_이력서.md#0cd7cf7" 은 해시와 확장자를 떼고 이름만 보여 준다 */
  const plain = (v) => String(v || "").split(",").map((s) => fileName(s.trim().replace(/#[0-9a-f]{6,}$/i, "")).replace(/\.(pdf|docx|hwpx?)$/i, "").replace(/_/g, " ")).filter(Boolean).join(", ");

  const backed = (x) => x.why || x.basis;
  function section(title, count, ...body) {
    const kids = body.flat().filter(Boolean);
    if (!kids.length) return null;
    return h("section", { class: "pd-sec" }, h("h3", null, title, count != null ? h("small", null, `${count}`) : null), ...kids);
  }

  function deadlineText(p) {
    const dl = p.deadline;
    if (!dl) return "마감 확인 필요";
    if (!dl.date) return dl.label || "마감 미정";
    if (dl.long) return dl.rolling ? "상시모집" : "12/31 날짜 미입력";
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

  const sideButton = (k, label) => h("button", { type: "button", class: "btn-sm" + (side === k ? " on" : ""), "aria-pressed": String(side === k), onclick: () => show(side === k ? null : k) }, label);

  /* 서류 탭: 제출 서류와 분석 문서로 묶는다 */
  function fileSections(p, d) {
    const files = (d && d.files) || [];
    const isAnalysis = (rel) => /분석|전략/.test(rel.normalize("NFC").split("/").pop());
    const list = (rels) => (rels.length ? h("ul", { class: "pd-files" }, ...rels.map((rel) => {
      const l = Job.docLink(rel);
      return h("li", null, h("a", { href: l.href, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, h("span", null, plain(rel)), h("i", { "aria-hidden": "true" }, "열기")));
    })) : null);
    const analysis = files.filter(isAnalysis);
    if (!analysis.length && p.doc) analysis.push(p.doc);
    return [
      section("제출 서류", null, h("div", { class: "pd-sidebtns" }, sideButton("resume", "이력서"), sideButton("portfolio", "포트폴리오")), list(files.filter((rel) => !isAnalysis(rel)))),
      analysis.length ? section("분석 문서", analysis.length, list(analysis)) : null,
    ];
  }

  function head(p, d) {
    const fit = fitOf(p, d);
    const links = [
      p.url && sideButton("page", "공고 원문"),
      p.url && h("a", { class: "btn-sm", href: p.url, target: "_blank", rel: "noopener noreferrer" }, "새 탭에서 열기"),
      p.editable && h("button", { type: "button", class: "btn-sm", onclick: () => { close(); Job.editPosting(p); } }, "공고 수정"),
      p.editable && ["todo", "drafting"].includes(p._stage) && h("button", { type: "button", class: "btn-sm", onclick: () => { close(); Docs.submit(p); } }, "제출 완료"),
    ].filter(Boolean);
    return h("header", { class: "pd-head" },
      h("div", { class: "pd-title" },
        h("p", { class: "pd-company" }, p.company, p.priority ? h("span", { class: "tag" }, "우선") : null),
        h("div", { class: "pd-titleline" }, h("h2", { id: "pdTitle" }, p.role || "직무 미정"), progress(p))),
      h("div", { class: "pd-meta" },
        deadlineText(p).includes(Job.stageLabel(p._stage)) ? null : h("span", { class: "pd-pill" }, Job.stageLabel(p._stage)),
        h("span", null, deadlineText(p)),
        fit ? h("span", { class: "pd-fit" }, `Fit ${fit}`, ...fitHelp()) : null),
      links.length ? h("div", { class: "pd-links" }, ...links) : null,
      h("button", { type: "button", class: "pd-close", "aria-label": "닫기", onclick: close }, "✕"));
  }

  function progress(p) {
    const rows = [["분석", String(p.analysis || "").replace(/\s*\(Fit[^)]*\)/, "")], ["자소서", p.essay], ["포트폴리오", p.portfolio], ["제출", p.submit]];
    const tone = (v) => (!v || v === "—" ? "none" : /완료|^제출함|합격/.test(v) ? "done" : /필요|미제출|미착수|전$/.test(v) ? "todo" : "doing");
    return h("dl", { class: "pd-prog" }, ...rows.filter(([, v]) => v || p.source !== "db").flatMap(([k, v]) => [h("dt", null, k), h("dd", null, h("span", { class: `pd-state is-${tone(v)}` }, v && v !== "—" ? v : "아직 없음"))]));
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
        `${f.mine ? "이 공고용" : "기본"} · ${f.name.replace(/\.(md|txt|pdf|docx?|hwpx?|html)$/i, "").replace(/_/g, " ")}`)));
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

  function questions(p, d, onSaved, prev) {
    const box = h("div", { class: "pd-qbox" }), key = `q:${d.folder}`;
    const list = (qs) => h("ol", { class: "pd-qs" }, ...qs.map((q) => h("li", null,
      h("p", null, q.question || q.title), h("small", null, [q.count && `${q.count}자 작성`, q.limit && `${q.limit}자 제한`].filter(Boolean).join(" / ") || "글자 수 미기록"),
      h("button", { type: "button", class: "btn-sm pd-assemble", onclick: () => Essay.open(p, { ...d, questions: qs }, q) }, "자소서 쓰기"))));

    function paste(prev = []) {
      const ta = h("textarea", { class: "pd-paste", rows: 4, "aria-label": "자소서 문항 붙여넣기", placeholder: "문항을 한 줄에 하나씩 붙여 넣어 주세요" });
      ta.value = prev.join("\n");
      const save = h("button", { type: "button", class: "btn-sm", onclick: async () => {
        const qs = ta.value.split("\n").map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
        if (!qs.length) { ta.focus(); return; }
        try { await api("/api/essay/save", { key, questions: qs }); if (onSaved) onSaved(); else show(qs); } catch (e) { toast(e.message, { error: true }); }
      } }, "문항 넣기");
      box.replaceChildren(h("p", { class: "pd-note" }, "지원 화면의 문항을 복사해 붙여 넣어 주세요"), ta, save);
    }
    function show(pasted) {
      box.replaceChildren(list(pasted.map((s, i) => ({ title: `문항 ${i + 1}`, question: s }))),
        h("button", { type: "button", class: "more", onclick: () => paste(pasted) }, "문항 고치기"));
    }

    const real = realQs(d);
    if (prev) paste(prev);
    else if (real.length) box.replaceChildren(list(real));
    else { paste(); api("/api/essay/get", { key }).then((r) => { if (r.questions && r.questions.length) show(r.questions); }).catch(() => {}); }
    return box;
  }

  const asking = new Set(), answered = new Map(); // 폴더별: 수정 중, 마지막 답

  /* 분석을 고쳐 달라고 한 번 요청한다. 대화가 이어지지는 않는다 */
  function reviseBox(p, d) {
    const busy = asking.has(d.folder);
    const ta = h("textarea", { class: "pd-paste", rows: 3, "aria-label": "고칠 점", placeholder: "예: 1지망 근거를 배치 프로젝트 중심으로 바꿔 주세요", disabled: busy || null });
    const btn = h("button", { type: "button", class: "btn-sm", disabled: busy || null, onclick: async () => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      const end = () => { asking.delete(d.folder); refreshAll(); };
      asking.add(d.folder); answered.delete(d.folder); btn.disabled = ta.disabled = true; btn.textContent = "고치는 중";
      try {
        await Intake.follow({ revise: d.folder, text }, (job) => { answered.set(d.folder, job.result || "고쳤어요"); toast(`${p.company} 분석을 고쳤어요`); end(); }, end);
      } catch (e) { toast(e.message, { error: true }); asking.delete(d.folder); btn.disabled = ta.disabled = false; btn.textContent = "요청"; }
    } }, busy ? "고치는 중" : "요청");
    return h("div", { class: "pd-qbox" }, ta, btn, answered.has(d.folder) ? Markdown.render(answered.get(d.folder)) : null);
  }

  function refreshAll() {
    cache.clear();
    if (!current) return;
    const p = Job.postings().find((x) => x.id === current.id);
    if (p) open(p); else close();
  }

  const noEmoji = (s) => String(s || "").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").replace(/\s+([,.·])/g, "$1").trim();
  /* "직무역량 Fit (35점)" · "32점" 은 "직무역량" · "32 / 35" 로 줄인다 */
  function fitRow(r) {
    const max = /(\d+)\s*점\)?\s*$/.exec(r.area), got = /\d+/.exec(r.score);
    return h("li", null, h("span", null, r.area.replace(/\s*Fit\b/, "").replace(/\s*\(?\d+\s*점\)?\s*$/, "")),
      h("small", null, noEmoji(r.why)), h("b", null, max && got ? `${got[0]} / ${max[1]}` : r.score));
  }

  /* 직무분석 문서가 없으면 여기서 분석을 시작한다. Claude Code 가 있으면 문서를 만들고, 없으면 기본 제공으로 링크를 다시 읽는다 */
  function noAnalysis(p, d) {
    if (p.doc) return null;
    const filled = [p.duties, p.qualifications, p.preferred, p.expected_questions, d.fit.rows].some((x) => x && x.length);
    const actions = h("div");
    fetch("/api/intake").then((r) => r.json()).then((s) => {
      if (s.deepAvailable) {
        const run = h("button", { type: "button", class: "btn-sm", onclick: () => { run.disabled = true; Intake.deep(p); } }, "분석하기");
        actions.append(run);
      } else if (s.free && p.url && !filled) {
        const run = h("button", { type: "button", class: "btn-sm", onclick: async () => {
          run.disabled = true; run.textContent = "분석하는 중이에요";
          try {
            const r = await api("/api/posting/reanalyze", { id: p.id });
            toast(r.message);
            await App.reload("job");
            const fresh = Job.postings().find((x) => x.id === p.id);
            if (fresh && current) open(fresh);
          } catch (e) { toast(e.message, { error: true }); run.disabled = false; run.textContent = "다시 분석"; }
        } }, "다시 분석");
        actions.append(run, h("p", { class: "pd-note" }, "무료 분석 1회를 써요"));
      }
    }).catch(() => {});
    return section("분석 내용", null, h("p", { class: "pd-empty" }, filled ? "직무분석 문서는 아직 없어요" : "아직 분석한 내용이 없어요"), actions);
  }

  function body(p, d, err) {
    const events = Job.process().filter((e) => e.id === p.id);
    const log = p.log || [];
    const subs = (d && d.submissions) || [];
    return [
      originalPreview(p),
      events.length ? section("전형 일정", events.length, h("ul", { class: "pd-list" }, ...events.map((e) => h("li", null, h("b", null, e.raw), ` ${e.kind}`, e.note ? h("small", null, e.note) : null)))) : null,
      err ? h("p", { class: "pd-empty" }, err) : !d ? h("p", { class: "pd-empty" }, "공고 폴더 문서를 읽는 중…") : [
        section("자소서 문항", realQs(d).length || null, questions(p, d)),
        ...[["주요 업무", p.duties], ["자격 요건", p.qualifications], ["우대 사항", p.preferred], ["예상 문항", p.expected_questions]].map(([name, list]) =>
          list && list.length ? section(name, null, h("ul", { class: "pd-list" }, ...list.map((t) => h("li", null, t)))) : null),
        section("준비 체크리스트", null, d.checklist.length ? h("ul", { class: "pd-list" }, ...d.checklist.map((t) => h("li", null, trim(t)))) : null),
        section("공고 정보", null, d.info.length ? facts(d.info) : null),
        noAnalysis(p, d),
        d.fit.rows.length ? section("Fit 진단", null, d.fit.verdict ? h("p", { class: "pd-verdict" }, d.fit.verdict.replace(/^\s*\d+\s*점\s*→\s*/, "")) : null,
          h("ul", { class: "pd-fitrows" }, ...d.fit.rows.map(fitRow))) : null,
        // 근거가 없는 추천은 칸째 보여 주지 않는다
        section("AI 추천 프로젝트", d.experiences.filter(backed).length || null, d.experiences.filter(backed).length ? h("ul", { class: "pd-exp" }, ...d.experiences.filter(backed).map((x) => h("li", null, h("b", null, x.name),
          ...[["추천 이유", x.why], ["근거", x.basis]].filter(([, v]) => v).map(([k, v]) => h("span", null, h("em", null, k), trim(v)))))) : null),
        section("면접 예상 질문", d.interviewCount || null, d.interview.length ? h("ul", { class: "pd-list" }, ...d.interview.map((q) => h("li", null, trim(q)))) : null,
          d.interviewCount > d.interview.length ? h("p", { class: "pd-more-t" }, `외 ${d.interviewCount - d.interview.length}개`) : null,
          ...d.interviewDocs.map((rel) => { const l = Job.docLink(rel); return h("a", { class: "pd-more", href: l.href, target: l.external ? "_blank" : null }, `${fileName(rel)} 열기`); })),
        p.doc ? section("AI한테 수정 요청하기", null, reviseBox(p, d)) : null,
      ],
      section("제출 기록", (log.length + subs.length) || null,
        log.length ? h("ul", { class: "pd-list" }, ...log.map((e) => h("li", null, h("b", null, e.date), ` ${e.event}`, e.next ? h("small", null, e.next) : null,
          ...[["이력서", e.resume], ["포트폴리오", e.portfolio]].filter(([, v]) => v && v !== "-").map(([k, v]) => h("small", null, `${k} · ${plain(v)}`))))) : null,
        subs.length ? h("ul", { class: "pd-list" }, ...subs.map((s) => h("li", null, h("b", null, `제출본 ${s.date}`), h("small", null, plain(s.files.join(",")))))) : null),
      ...fileSections(p, d),
    ];
  }

  /* 상세는 한 번에 한 묶음만 보인다 */
  const DETAIL_TABS = [["개요", ["진행 상황", "전형 일정", "준비 체크리스트", "공고 정보"]], ["분석", ["분석 내용", "주요 업무", "자격 요건", "우대 사항", "예상 문항", "Fit 진단", "AI 추천 프로젝트", "면접 예상 질문", "AI한테 수정 요청하기"]],
    ["자소서", ["자소서 문항"]], ["서류", ["제출 서류", "분석 문서", "제출 기록"]]];
  let tabOf = null, detailTab = "개요";
  function tabbed(p, parts) {
    if (tabOf !== p.id) { tabOf = p.id; detailTab = "개요"; }
    const title = (el) => { const t = el.querySelector && el.querySelector("h3"); return t ? t.firstChild.textContent : ""; };
    const nameOf = (el) => { const hit = DETAIL_TABS.find(([, list]) => list.includes(title(el))); return hit ? hit[0] : el.classList.contains("pd-empty") ? "" : "개요"; };
    const pane = h("div", { class: "pd-body" }, ...parts);
    const bar = h("div", { class: "sgb-group pd-tabs", role: "tablist", "aria-label": "상세 나눠 보기" });
    const show = (name) => {
      detailTab = name;
      [...pane.children].forEach((el) => { const n = nameOf(el); el.hidden = n !== "" && n !== name; });
      [...bar.children].forEach((b) => b.setAttribute("aria-selected", String(b.textContent === name)));
    };
    bar.append(...DETAIL_TABS.map(([name]) => h("button", { type: "button", class: "sgb", role: "tab", onclick: () => { show(name); pane.scrollTop = 0; } }, name)));
    show(detailTab);
    return [bar, pane];
  }

  function paint(p, d, err) {
    const panel = $("#pdPanel");
    const view = side === "page" ? (p.url ? viewer(p) : null) : side ? docViewer(p, side) : null;
    panel.classList.toggle("split", !!view);
    panel.replaceChildren(h("div", { class: "pd-main" }, head(p, d), ...tabbed(p, body(p, d, err).flat().filter(Boolean))), ...(view ? [view] : []));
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
    sent: ["전형 일정", "제출 기록"],
    essay: ["자소서 문항", "AI 추천 프로젝트", "면접 예상 질문"],
    info: ["공고 정보", "주요 업무", "자격 요건", "우대 사항", "예상 문항", "Fit 진단", "제출 기록", "분석 문서"],
  };
  const EMPTY = { todo: "아직 진행 기록이 없어요.", sent: "결과를 기다리는 중이에요.", essay: "아직 정리한 문항이 없어요.", info: "아직 정리한 공고 정보가 없어요." };
  SIDE.all = [...SIDE.todo, ...SIDE.essay, ...SIDE.info];
  EMPTY.all = EMPTY.info;
  async function mount(p, host, tab = "all") {
    host.dataset.pid = p.id;
    const put = (d, err) => {
      const all = body(p, d, err).flat().filter(Boolean), title = (el) => { const t = el.querySelector("h3"); return t ? t.firstChild.textContent : ""; };
      const picked = SIDE[tab].flatMap((name) => all.filter((el) => title(el) === name));
      const notes = tab === "todo" ? [] : all.filter((el) => el.classList.contains("pd-empty")); // 읽는 중, 읽기 실패
      host.replaceChildren(...picked, ...notes);
      // 옆 패널의 긴 목록은 세 개만 보이고 나머지는 접는다
      host.querySelectorAll(".pd-list").forEach((ul) => {
        const rest = [...ul.children].slice(3);
        if (!rest.length) return;
        rest.forEach((li) => { li.hidden = true; });
        ul.after(h("button", { type: "button", class: "more", onclick: (e) => { rest.forEach((li) => { li.hidden = false; }); e.currentTarget.remove(); } }, `${rest.length}개 더 보기`));
      });
      if (!host.children.length) host.append(h("p", { class: "pd-empty" }, EMPTY[tab]));
    };
    const cached = p.doc ? cache.get(p.doc) : blank(p);
    put(cached || null);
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

  /* 앱에서 등록한 공고는 문서 폴더가 없어 빈 값으로 상세를 그린다 */
  const blank = (p) => ({ folder: p.id, questions: [], checklist: [], files: [],
    info: [["회사", p.company], ["직무", p.role], ["마감", deadlineText(p)], ["요약", p.note], ["기술", (p.stack || []).join(", ")]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`), submissions: [], fit: { rows: [] },
    experiences: [], interview: [], interviewCount: 0, interviewDocs: [] });

  async function open(p, opts = {}) {
    if (!p) return;
    current = p;
    side = opts.split && p.url ? "page" : null;
    lastFocus = document.activeElement;
    const root = $("#pd");
    root.hidden = false;
    setDock();
    document.body.classList.add("pd-open");
    const cached = p.doc ? cache.get(p.doc) : blank(p);
    paint(p, cached || null);
    $("#pdPanel").focus();
    mark(p);
    if (!p.doc) return;
    // 적어 둔 것을 먼저 보여 주고 다시 읽는다. 그사이 고친 문서나 제출 기록이 있으면 다시 그린다
    try {
      const res = await fetch(`/api/posting?doc=${encodeURIComponent(p.doc)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || res.statusText);
      cache.set(p.doc, d);
      if (current === p && JSON.stringify(d) !== JSON.stringify(cached)) paint(p, d);
    } catch (e) {
      if (current === p && !cached) paint(p, null, `공고 폴더를 읽지 못했어요: ${e.message}`);
    }
  }

  function close() {
    if (!current) return;
    current = null; side = null;
    pages.clear(); // 원문은 다음에 열 때 새로 읽는다
    $("#pdPanel").classList.remove("split");
    $("#pd").hidden = true;
    document.body.classList.remove("pd-open", "pd-dock");
    mark(null);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && current) close(); });
  // 상세 창이 열려 있으면 Tab 이 창 밖으로 나가지 않는다
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || !current || $$("dialog").some((d) => d.open)) return;
    const panel = $("#pdPanel"), list = [...panel.querySelectorAll("a[href], button, input, textarea, select, [tabindex]:not([tabindex='-1'])")].filter((el) => !el.disabled && el.offsetParent);
    if (!list.length) return;
    const edge = e.shiftKey ? list[0] : list[list.length - 1], other = e.shiftKey ? list[list.length - 1] : list[0];
    if (document.activeElement === edge || !panel.contains(document.activeElement)) { e.preventDefault(); other.focus(); }
  });
  addEventListener("hashchange", () => { if (current) close(); }); // 다른 화면으로 가면 닫는다
  document.addEventListener("DOMContentLoaded", () => { const bd = $("#pdBackdrop"); if (bd) bd.addEventListener("click", close); });

  return { open, close, mount, questions, deadlineText, refresh: refreshAll };
})();
