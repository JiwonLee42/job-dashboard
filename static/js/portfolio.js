"use strict";
/* 포트폴리오: 01_portfolio/experiences 에 어떤 프로젝트·문서가 있는지 한눈에 보고, 눌러서 바로 이동한다(읽기 전용). */

const Portfolio = (() => {
  const ok = () => state.portfolio && state.portfolio.exists;
  const data = () => state.portfolio;
  let spy = null; // 스크롤에 따라 목차의 현재 위치를 표시(다시 그릴 때마다 새로 붙인다)

  function docChip(d, extra) {
    const l = noteLink(d.ref, "job", d.path);
    return h("a", { class: "doc-chip", href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null },
      extra && h("em", null, extra), h("span", null, d.title));
  }

  function confirmedCard(c) {
    const l = noteLink(c.ref, "job", c.path);
    return h("a", { class: "pf-deep", href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null },
      c.num && h("span", { class: "pf-deep-num" }, c.num),
      h("span", { class: "pf-deep-body" }, h("b", null, c.title), c.summary ? h("small", null, c.summary) : null));
  }

  /* ---------- 새 연구 노트: 프로젝트 폴더의 연구/ 아래에 파일을 만들고 바로 연다 ---------- */

  const rdlg = $("#researchDialog"), rName = $("#researchName");
  let researchProject = "";

  function openNewResearch(p) {
    researchProject = p.name;
    $("#researchProject").textContent = `${p.name} 폴더의 연구/ 아래에 만들어져요`;
    rName.value = "";
    rdlg.showModal();
    rName.focus();
  }

  $("#researchCancel").addEventListener("click", () => rdlg.close());
  rdlg.addEventListener("click", (e) => { if (e.target === rdlg) rdlg.close(); });
  $("#researchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = rName.value.trim();
    if (!title) { rName.focus(); return; }
    $("#researchSubmit").disabled = true;
    try {
      const r = await Study.openAfter(() => api("/api/portfolio/research", { project: researchProject, title, date: todayIso() }));
      toast(r.created ? `‘${title}’ 연구 노트를 만들었습니다` : "이미 있는 노트라 그대로 열었습니다");
      await App.reload("portfolio");
      rdlg.close();
    } catch (err) {
      toast(err.message, { error: true });
    } finally {
      $("#researchSubmit").disabled = false;
    }
  });

  function projectCard(p) {
    const head = h("div", { class: "pf-head" },
      h("div", null, h("h3", null, p.name), p.service ? h("p", { class: "card-sub" }, p.service) : null),
      h("div", { class: "summary-actions" },
        h("button", { type: "button", class: "btn btn-primary", onclick: () => openNewResearch(p) }, icon("plus"), "새 연구 노트"),
        p.readme ? noteA(p.readme.ref, "job", p.readme.path, { class: "btn btn-sm-fill" }, "README 열기") : null));
    const cats = p.categories.length ? h("div", { class: "pf-cats" }, p.categories.map((c) => h("span", { class: "cat-tag" }, c))) : null;
    const status = p.status ? h("p", { class: "pf-status" }, p.status) : null;
    const summary = p.summary ? h("p", { class: "pf-summary" }, p.summary) : null;
    const deep = p.confirmed.length
      ? h("div", null, h("p", { class: "today-group", style: "padding:14px 0 8px" }, `딥다이브 ${p.confirmed.length}건`), h("div", { class: "pf-deep-grid" }, p.confirmed.map(confirmedCard)))
      : h("p", { class: "day-empty", style: "margin-top:14px" }, "아직 확정본(딥다이브) 문서가 없어요");
    const docs = p.docs.length ? h("div", null, h("p", { class: "today-group", style: "padding:14px 0 8px" }, "작업 문서"), h("div", { class: "sd-meta" }, p.docs.map((d) => docChip(d)))) : null;
    const research = (p.research || []).length ? h("div", null, h("p", { class: "today-group", style: "padding:14px 0 8px" }, `연구 노트 ${p.research.length}건`), h("div", { class: "sd-meta" }, p.research.map((d) => docChip(d)))) : null;
    return h("section", { class: "card pf-project", id: `pf-${p.name}` }, h("div", { class: "card-b" }, head, status, cats, summary, deep, research, docs));
  }

  function jumpTo(p) {
    goto("portfolio");
    requestAnimationFrame(() => { const el = document.getElementById(`pf-${p.name}`); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); });
  }

  function render() {
    const page = $("#page-portfolio");
    if (!ok()) {
      page.replaceChildren(card("포트폴리오", "01_portfolio/experiences 를 찾지 못했습니다", h("div", { class: "note-empty" },
        `찾은 위치: ${data() && data().dir ? data().dir : "폴더가 없거나 서버가 위치를 찾지 못했습니다."}`)));
      return;
    }
    const d = data();
    const summary = h("section", { class: "card summary", id: "pfSummary" },
      h("div", { class: "summary-head" }, h("div", null, h("h2", null, "포트폴리오"), h("p", { class: "card-sub" }, `프로젝트 ${d.projects.length}개 · 딥다이브 ${d.confirmedTotal}건 · 작업 문서 ${d.docTotal}개`)),
        h("div", { class: "summary-actions" }, d.readme ? noteA(d.readme.ref, "job", d.readme.path, { class: "btn btn-primary" }, icon("book"), "경험 모음 열기") : null)),
      h("div", { class: "chip-links", style: "padding:0 var(--pad) 20px" }, d.projects.map((p) => h("a", { href: "#", class: "chip-link", onclick: (e) => { e.preventDefault(); jumpTo(p); } }, p.name))));

    const rootCard = d.root.length ? card("공통 문서", "프로젝트를 가로지르는 표·기준 문서", h("div", { class: "card-b" }, h("div", { class: "sd-meta" }, d.root.map((doc) => docChip(doc)))), { id: "pfRoot" }) : null;

    const tocItems = [rootCard && { id: "pfRoot", label: "공통 문서" }, ...d.projects.map((p) => ({ id: `pf-${p.name}`, label: p.name }))].filter(Boolean);
    const toc = h("nav", { class: "pf-toc", "aria-label": "포트폴리오 목차" },
      h("p", { class: "pf-toc-title" }, "목차"),
      h("div", { class: "pf-toc-list" }, tocItems.map((t) => h("a", { href: `#${t.id}`, "data-toc": t.id, onclick: (e) => { e.preventDefault(); document.getElementById(t.id).scrollIntoView({ behavior: "smooth", block: "start" }); } }, t.label))));

    page.replaceChildren(h("div", { class: "pf-layout" }, h("div", { class: "pf-main" }, summary, rootCard, ...d.projects.map(projectCard)), toc));

    if (spy) spy.disconnect();
    spy = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) $$(".pf-toc-list a").forEach((a) => a.classList.toggle("active", a.dataset.toc === e.target.id));
    }, { rootMargin: "-96px 0px -70% 0px" });
    tocItems.forEach((t) => { const el = document.getElementById(t.id); if (el) spy.observe(el); });
  }

  Pages.portfolio = { render, show: () => {} };
  return { ok, jumpTo };
})();
