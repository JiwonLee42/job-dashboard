/* 공고 상세: 공고 하나에 걸린 할 일·공고 정보·Fit·쓴 경험·자소서 문항·면접 질문·제출 기록·문서를 오른쪽 패널 한 곳에 모은다.
   원본은 대시보드.md(공고 행)와 공고 폴더의 문서(/api/posting). 읽기만 한다. */
const Detail = (() => {
  let current = null, lastFocus = null;
  const cache = new Map();

  const fitOf = (p, d) => (d && d.fit && d.fit.score) || (() => { const m = /Fit\s*(?:약\s*)?(\d{2,3})/.exec(`${p.analysis || ""} ${p.next || ""} ${p.note || ""}`); return m ? Number(m[1]) : null; })();
  const fileName = (rel) => rel.split("/").pop().replace(/\.md$/, "");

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

  function head(p, d) {
    const fit = fitOf(p, d);
    const links = [
      p.url && h("a", { class: "btn-sm", href: p.url, target: "_blank", rel: "noopener noreferrer" }, "공고 원문"),
      !p.doc && h("button", { type: "button", class: "btn-sm", title: "직무분석·지원전략 문서를 만들어요(Claude Code, 몇 분)", onclick: () => Intake.deep(p) }, "Claude Code로 깊게 분석"),
      p.doc && (() => { const l = Job.docLink(p.doc); return h("a", { class: "btn-sm", href: l.href, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, "옵시디언에서 열기"); })(),
    ].filter(Boolean);
    return h("header", { class: "pd-head" },
      h("div", { class: "pd-title" },
        h("p", { class: "pd-company" }, p.company, p.priority ? h("span", { class: "tag" }, "우선") : null),
        h("h2", { id: "pdTitle" }, p.role || "직무 미정")),
      h("div", { class: "pd-meta" },
        h("span", { class: "pd-pill" }, Job.stageLabel(p._stage)),
        h("span", null, deadlineText(p)),
        fit ? h("span", { class: "pd-fit" }, `Fit ${fit}`) : null),
      links.length ? h("div", { class: "pd-links" }, ...links) : null,
      h("button", { type: "button", class: "pd-close", "aria-label": "닫기", onclick: close }, "✕"));
  }

  function progress(p) {
    const rows = [["분석", p.analysis], ["자소서", p.essay], ["포트폴리오", p.portfolio], ["제출", p.submit]];
    return h("dl", { class: "pd-prog" }, ...rows.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v || "—")]),
      p.next ? [h("dt", { class: "pd-next-k" }, "다음 한 단계"), h("dd", { class: "pd-next" }, p.next)] : []);
  }

  function originalPreview(p) {
    if (!p.url) return null;
    let host = p.url;
    try { host = new URL(p.url).hostname.replace(/^www\./, ""); } catch (_) { /* 원문 링크가 잘못돼도 상세 화면은 열어 둔다 */ }
    return section("공고 원문 미리보기", null,
      h("div", { class: "pd-preview" },
        h("iframe", { class: "pd-preview-frame", src: p.url, title: `${p.company} ${p.role} 공고 원문`, loading: "lazy" }),
        h("div", { class: "pd-preview-fallback" },
          h("span", null, `${host}에서 불러온 원문`),
          h("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, "새 탭에서 열기 ↗"))));
  }

  function body(p, d, err) {
    const tasks = tasksFor(p);
    const events = Job.process().filter((e) => e.id === p.id);
    const log = p.log || [];
    const subs = (d && d.submissions) || [];
    return [
      originalPreview(p),
      section("진행 상황", null, progress(p)),
      section("할 일", tasks.length || null, tasks.length ? h("ul", { class: "pd-tasks" }, ...tasks.map((t) =>
        h("li", { class: t.done ? "done" : "" }, h("span", { class: "pd-check", "aria-hidden": "true" }, t.done ? "✓" : ""), h("span", { class: "pd-t" }, t.label), h("small", null, t.when)))) : null),
      events.length ? section("전형 일정", events.length, h("ul", { class: "pd-list" }, ...events.map((e) => h("li", null, h("b", null, e.raw), ` ${e.kind}`, e.note ? h("small", null, e.note) : null)))) : null,
      err ? h("p", { class: "pd-empty" }, err) : !d ? h("p", { class: "pd-empty" }, "공고 폴더 문서를 읽는 중…") : [
        section("공고 정보", null, d.info.length ? h("ul", { class: "pd-list" }, ...d.info.map((t) => h("li", null, t))) : null),
        d.fit.rows.length ? section("Fit 진단", null, d.fit.verdict ? h("p", { class: "pd-verdict" }, d.fit.verdict) : null,
          h("ul", { class: "pd-fitrows" }, ...d.fit.rows.map((r) => h("li", null, h("span", null, r.area), h("b", null, r.score), r.why ? h("small", null, r.why) : null)))) : null,
        section("쓸 경험", d.experiences.length || null, d.experiences.length ? h("ul", { class: "pd-exp" }, ...d.experiences.map((x) => h("li", null, h("b", null, x.name), x.why ? h("span", null, x.why) : null))) : null),
        section("자소서 문항", d.questions.length || null, d.questions.length ? h("ol", { class: "pd-qs" }, ...d.questions.map((q) => h("li", null,
          h("p", null, q.question || q.title), h("small", null, [q.count && `${q.count}자 작성`, q.limit && `${q.limit}자 제한`].filter(Boolean).join(" / ") || "글자 수 미기록")))) : null,
          d.questionsDoc ? (() => { const l = Job.docLink(d.questionsDoc); return h("a", { class: "pd-more", href: l.href, target: l.external ? "_blank" : null }, "문항 문서 열기"); })() : null),
        section("면접 예상 질문", d.interviewCount || null, d.interview.length ? h("ul", { class: "pd-list" }, ...d.interview.map((q) => h("li", null, q))) : null,
          d.interviewCount > d.interview.length ? h("p", { class: "pd-more-t" }, `외 ${d.interviewCount - d.interview.length}개`) : null,
          ...d.interviewDocs.map((rel) => { const l = Job.docLink(rel); return h("a", { class: "pd-more", href: l.href, target: l.external ? "_blank" : null }, `${fileName(rel)} 열기`); })),
        section("준비 체크리스트", null, d.checklist.length ? h("ul", { class: "pd-list" }, ...d.checklist.map((t) => h("li", null, t))) : null),
      ],
      section("제출 기록", (log.length + subs.length) || null,
        log.length ? h("ul", { class: "pd-list" }, ...log.map((e) => h("li", null, h("b", null, e.date), ` ${e.event}`, e.next ? h("small", null, e.next) : null,
          e.resume && e.resume !== "-" ? h("small", null, `이력서 ${e.resume} · 포트폴리오 ${e.portfolio} · 맞춤 ${e.tailor}`) : null))) : null,
        subs.length ? h("ul", { class: "pd-list" }, ...subs.map((s) => h("li", null, h("b", null, `제출본 ${s.date}`), s.tailor ? ` 맞춤 ${s.tailor}` : "", h("small", null, s.files.map(fileName).join(", "))))) : null),
      d && d.files.length ? section("문서", d.files.length, h("ul", { class: "pd-files" }, ...d.files.map((rel) => {
        const l = Job.docLink(rel);
        return h("li", null, h("a", { href: l.href, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, fileName(rel)));
      }))) : null,
    ];
  }

  function paint(p, d, err) {
    const panel = $("#pdPanel");
    panel.replaceChildren(head(p, d), h("div", { class: "pd-body" }, ...body(p, d, err).flat().filter(Boolean)));
  }

  async function open(p) {
    if (!p) return;
    current = p;
    lastFocus = document.activeElement;
    const root = $("#pd");
    root.hidden = false;
    document.body.classList.add("pd-open");
    const cached = p.doc && cache.get(p.doc);
    paint(p, cached || null, p.doc ? null : "대시보드에 연결된 공고 폴더가 없어 대시보드 정보만 보여요.");
    $("#pdPanel").focus();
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
    current = null;
    $("#pd").hidden = true;
    document.body.classList.remove("pd-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && current) close(); });
  addEventListener("hashchange", () => { if (current) close(); }); // 다른 화면으로 가면 닫는다
  document.addEventListener("DOMContentLoaded", () => { const bd = $("#pdBackdrop"); if (bd) bd.addEventListener("click", close); });

  return { open, close, refresh: () => { cache.clear(); if (current) { const id = current.id; const p = Job.postings().find((x) => x.id === id); if (p) open(p); else close(); } } };
})();
