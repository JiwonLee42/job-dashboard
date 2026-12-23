/* 서류 탭(문서 버전 · 경험/문항 은행) · 리포트 탭 · 제출 창 · 문서 비교 창 */
const Docs = (() => {
  const KIND = { resume: "이력서", portfolio: "포트폴리오", essay: "자소서" };
  const RESULT = { passed: "통과", rejected: "탈락", waiting: "대기", none: "미제출" };
  const S = { versions: null, bank: null, loadingV: false, loadingB: false, q: "", gen: 0 };

  async function getJSON(url) {
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status });
    return body;
  }
  const open = (rel, label, cls = "pd-more") => { const l = Job.docLink(rel); return h("a", { class: cls, href: l.href, title: l.title, target: l.external ? "_blank" : null, rel: l.external ? "noopener" : null }, label); };
  const pct = (v) => (v == null ? "-" : `${v}%`);
  const resultChip = (r) => h("span", { class: `rs rs-${r}` }, RESULT[r] || r);

  function dialog(cls, ...kids) {
    const d = h("dialog", { class: `dlg ${cls}` }, ...kids);
    d.addEventListener("close", () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
  }

  /* ---------- 원본 올리기와 고치기 ---------- */
  const ORIGIN = /(^|\/)마스터_(이력서|포트폴리오|자소서)\.(md|txt)$/;
  const ACCEPT = ".pdf,.docx,.hwp,.md,.txt";

  function editDoc(box, rel, raw, btn) {
    const ta = h("textarea", { class: "dlg-doc-ta", "aria-label": "문서 내용" });
    ta.value = raw;
    box.querySelector(".dlg-doc-body").replaceChildren(ta);
    btn.textContent = "저장";
    btn.onclick = async () => {
      btn.disabled = true;
      try { const r = await api("/api/docs/save", { path: rel, text: ta.value }); toast(r.message); box.close(); S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); btn.disabled = false; }
    };
    ta.focus();
  }

  async function send(kind, file) {
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = no; r.readAsDataURL(file); });
    const r = await api("/api/docs/upload", { kind, name: file.name, data });
    S.versions = null;
    toast(r.message);
  }

  /* 파일 고르기 버튼: 고르면 바로 올린다 */
  function picker(kind, label, after, cls = "btn-sm") {
    const input = h("input", { type: "file", accept: ACCEPT, hidden: true, "data-kind": kind });
    const btn = h("button", { type: "button", class: cls, onclick: () => input.click() }, label);
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      btn.disabled = true;
      try { await send(kind, file); await after(file, btn); }
      catch (e) { toast(e.message, { error: true }); }
      btn.disabled = false; input.value = "";
    });
    return h("span", { class: "up" }, btn, input);
  }

  /* 처음 켰을 때: 원본이 하나도 없으면 먼저 올리게 한다. 닫히면 then 을 부른다 */
  async function start(then) {
    let v = null;
    try { v = await getJSON("/api/versions"); } catch (e) { return then(); }
    if (v.bases.some((b) => b.kind === "resume" || b.kind === "portfolio")) return then();
    const row = (kind) => {
      const state = h("small", null, "PDF, 워드, 한글, 마크다운");
      return h("div", { class: "start-row" }, h("div", null, h("b", null, KIND[kind]), state),
        picker(kind, "파일 고르기", (file, btn) => { state.textContent = `✓ ${file.name}`; btn.textContent = "바꾸기"; }, "btn"));
    };
    const d = dialog("dlg-start", h("h2", null, "이력서와 포트폴리오부터 올려 주세요"),
      h("p", null, "한 번 올려 두면 새 파일을 올릴 때마다 지난 버전이 자동으로 남아요"),
      row("resume"), row("portfolio"),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => d.close() }, "시작하기")));
    d.addEventListener("close", () => { S.versions = null; then(); });
  }

  /* ---------- 문서 읽기 창: 새 창을 띄우지 않고 앱 안에서 연다 ---------- */
  document.addEventListener("click", async (e) => {
    const a = e.target.closest?.('a[href^="/doc?"]');
    if (!a) return;
    e.preventDefault();
    const rel = new URL(a.href).searchParams.get("p") || "";
    try {
      const res = await fetch(a.getAttribute("href"));
      if (!res.ok) throw new Error(await res.text());
      const raw = await res.text();
      const text = raw.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->/g, "");
      const name = nice(rel.split("/").pop());
      let box = null;
      box = dialog("dlg-doc", h("header", null, h("h2", null, name),
        ORIGIN.test(rel.normalize("NFC")) ? h("button", { type: "button", class: "btn dlg-doc-edit", onclick: (ev) => editDoc(box, rel, raw, ev.currentTarget) }, "편집하기") : null,
        h("button", { type: "button", class: "btn", onclick: () => box.close() }, "닫기")),
        h("div", { class: "dlg-doc-body" }, Markdown.render(text)));
      box.setAttribute("aria-label", name);
    } catch (err) { toast(err.message, { error: true }); }
  });

  /* ---------- 제출 창: 제출 완료 + 제출본 스냅샷 ---------- */

  async function submit(p) {
    let cand = null, note = "";
    try { cand = await getJSON(`/api/versions/candidates?doc=${encodeURIComponent(p.doc || "")}`); }
    catch (e) { note = e.message; }
    const picked = new Set();
    const groups = {};
    if (cand) {
      for (const f of cand.tailored) (groups[f.kind] ||= { tailored: [], bases: [] }).tailored.push(f);
      for (const f of cand.bases) if (f.kind) (groups[f.kind] ||= { tailored: [], bases: [] }).bases.push(f);
      // 종류마다 맞춤본이 하나뿐이면 그걸 고른 채로 연다(PDF·docx 우선)
      for (const g of Object.values(groups)) {
        const sent = g.tailored.filter((f) => [".pdf", ".docx", ".hwp"].includes(f.ext));
        const one = sent.length === 1 ? sent[0] : g.tailored.length === 1 ? g.tailored[0] : null;
        if (one) picked.add(one.path);
      }
    }
    const fileRow = (f, tag) => h("label", { class: "sb-file" },
      h("input", { type: "checkbox", checked: picked.has(f.path) || null, onchange: (e) => { e.target.checked ? picked.add(f.path) : picked.delete(f.path); } }),
      h("span", { class: "sb-name" }, nice(f.name)), h("small", null, `${tag} · ${String(f.modified).slice(0, 10)}`));
    const lists = Object.keys(KIND).filter((k) => groups[k]).map((k) => h("fieldset", { class: "sb-kind" },
      h("legend", null, KIND[k]),
      ...groups[k].tailored.map((f) => fileRow(f, "이 공고 맞춤본")),
      ...groups[k].bases.map((f) => fileRow(f, "기본본"))));
    const btn = h("button", { type: "submit", class: "btn btn-primary" }, "제출 완료로 기록");
    const d = dialog("dlg-wide",
      h("form", { method: "dialog", onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        const files = { resume: [], portfolio: [], essay: [] };
        for (const [k, g] of Object.entries(groups)) for (const f of [...g.tailored, ...g.bases]) if (picked.has(f.path)) files[k].push(f.path);
        try {
          // 공고 폴더의 파일을 냈으면 맞춤본, 아니면 기본본 그대로 (따로 묻지 않는다)
          const tailor = Object.values(groups).some((g) => g.tailored.some((f) => picked.has(f.path))) ? "완전" : "범용";
          const r = await api("/api/submit", { id: p.id, doc: p.doc, expect: p.submit, files, tailor });
          d.close();
          await App.reload("job");
          S.versions = null;
          toast(r.message, { undo: async () => { try { await api("/api/status", { id: p.id, action: "undo" }); } catch (err) { toast(err.message, { error: true }); } await App.reload("job"); } });
        } catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
      } },
        h("h2", null, `${p.company} 제출 완료`),
        h("p", { class: "card-sub" }, "제출한 파일을 고르면 그대로 보관해 둬요"),
        note ? h("p", { class: "empty-note" }, note) : null,
        lists.length ? h("div", { class: "sb-lists" }, ...lists) : (cand ? h("p", { class: "empty-note" }, "공고 폴더에서 이력서·포트폴리오·자소서로 보이는 파일을 찾지 못했어요.") : null),
        h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"), btn)));
  }

  const svgIcon = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "dc-ico"); const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.append(p); return s; };
  const ICON = {
    resume: "M7 3.5h7L18.5 8v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.500 19V5A1.5 1.5 0 0 1 7 3.500zM12 9.500a1.800 1.800 0 1 0 0.010 0M8.800 17c.500-2 1.700-2.800 3.200-2.800s2.700.8 3.200 2.800",
    portfolio: "M5 7.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.500 18V9A1.5 1.5 0 0 1 5 7.500zM9 7.500V6a1.500 1.500 0 0 1 1.500-1.500h3A1.500 1.500 0 0 1 15 6v1.500M3.500 12.500h17",
    essay: "M5 19l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L9 18zM14.500 6.500l3 3",
    other: "M7 3.5h7L18.5 8v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.500 19V5A1.5 1.5 0 0 1 7 3.500z",
  };
  const kindIcon = (k) => h("span", { class: `dc-tile ${k || "other"}`, title: KIND[k] || "문서" }, svgIcon(ICON[k] || ICON.other));
  // 화면에는 확장자와 밑줄 없이 보여 준다
  const nice = (name) => String(name || "").replace(/\.(md|markdown|txt|pdf|docx?|hwpx?)$/i, "").replace(/_/g, " ");
  const day = (s) => { const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[2])}월 ${Number(m[3])}일` : s || ""; };

  function versionBar(doc) {
    const state = h("small", { class: "dc-state" }), list = h("div", { class: "dc-hist", hidden: true });
    const save = h("button", { type: "button", class: "btn-sm" }, "버전 저장"), more = h("button", { type: "button", class: "more", hidden: true });
    async function act(url, body) {
      try { const r = await api(url, body); toast(r.message); S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); }
    }
    save.addEventListener("click", () => act("/api/versions/save", { doc, note: "" }));
    more.addEventListener("click", () => { list.hidden = false; more.hidden = true; });
    getJSON(`/api/versions/history?doc=${encodeURIComponent(doc)}`).then((r) => {
      state.textContent = r.dirty ? "저장 안 됨" : "저장됨";
      state.classList.toggle("dirty", r.dirty);
      save.disabled = !r.dirty;
      more.hidden = !r.items.length;
      more.textContent = `지난 버전 ${r.items.length}개 더 보기`;
      list.replaceChildren(...r.items.map((it) => h("div", { class: "dc-ver" }, h("span", null, it.note || day(it.at), h("small", null, it.at.slice(11))),
        r.text && !it.current ? h("button", { type: "button", class: "btn-sm", onclick: () => compare(it.path, doc, null, "지금과 비교") }, "비교") : null,
        it.current ? h("small", null, "현재") : h("button", { type: "button", class: "btn-sm", onclick: () => { if (confirm("이 버전으로 되돌릴까요? 지금 상태는 자동으로 저장돼요.")) act("/api/versions/restore", { doc, file: it.path.split("/").pop() }); } }, "되돌리기"))));
    }).catch((e) => { state.textContent = e.message; });
    return { state, save, more, list };
  }

  /* ---------- 문서 비교 ---------- */

  async function compare(a, b, bases, title = "기본본과 비교") {
    const body = h("div", { class: "df-body" }, h("p", { class: "empty-note" }, "비교하는 중…"));
    const pick = bases && bases.length > 1 ? h("select", { class: "df-pick", "aria-label": "비교할 기본본", onchange: (e) => run(e.target.value) },
      ...bases.map((x) => h("option", { value: x.path, selected: x.path === a || null }, x.name))) : null;
    const head = h("div", { class: "df-head" });
    const d = dialog("dlg-diff", h("div", { class: "df-top" }, h("h2", null, title), pick, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "닫기")), head, body);
    async function run(base) {
      try {
        const r = await getJSON(`/api/versions/diff?a=${encodeURIComponent(base)}&b=${encodeURIComponent(b)}`);
        head.replaceChildren(
          h("span", null, h("b", null, nice(r.a.name)), h("small", null, ` ${r.a.modified} · #${r.a.hash}`)), h("span", { "aria-hidden": "true" }, "→"),
          h("span", null, h("b", null, nice(r.b.name)), h("small", null, ` ${r.b.modified} · #${r.b.hash}`)),
          h("span", { class: "df-stat" }, h("i", { class: "add" }, `+${r.added}`), h("i", { class: "del" }, `−${r.removed}`), ` 비슷한 정도 ${r.same}%`));
        body.replaceChildren(...(r.rows.length ? r.rows.map((x) => h("div", { class: `df-row ${x.t}` }, x.t === "hunk" ? "⋯" : x.s || " ")) : [h("p", { class: "empty-note" }, "두 문서가 같아요.")]),
          r.truncated ? h("p", { class: "empty-note" }, "길어서 앞부분만 보여요.") : null);
      } catch (e) { body.replaceChildren(h("p", { class: "empty-note" }, e.message)); }
    }
    run(a);
  }

  /* ---------- 서류 탭 ---------- */

  async function load(force = false) {
    if (force) { S.versions = null; S.bank = null; }
    if (!S.versions && !S.loadingV) {
      S.loadingV = true;
      const gen = S.gen;
      getJSON("/api/versions").then((v) => { if (gen !== S.gen) { S.loadingV = false; return load(); } S.versions = v; renderVersions(); }).catch((e) => $("#versionsBody").replaceChildren(h("p", { class: "empty-note" }, e.message))).finally(() => { S.loadingV = false; });
    } else if (S.versions) renderVersions();
    switcher();
    loadBank().then(renderBank).catch((e) => $("#bankBody").replaceChildren(h("p", { class: "empty-note" }, e.message)));
  }
  async function loadBank() {
    if (S.bank) return S.bank;
    if (!S.bankP) { const gen = S.gen; const req = getJSON("/api/bank").then((b) => { if (gen === S.gen) S.bank = b; return b; }).finally(() => { if (S.bankP === req) S.bankP = null; }); S.bankP = req; }
    return S.bankP;
  }

  function switcher() {
    const bank = $("#bank");
    if ($("#bankMore")) return;
    bank.hidden = true;
    const btn = h("button", { type: "button", id: "bankMore", class: "more", "data-tab": "docs", onclick: () => { bank.hidden = false; btn.remove(); } }, "경험·문항 더 보기");
    bank.before(btn);
  }

  const basesFor = (kind) => (S.versions ? S.versions.bases.filter((b) => b.kind === kind && b.text) : []);

  const openPost = (id) => { const p = Job.postings().find((q) => q.id === id); if (p) Detail.open(p); };

  /* 위에서 아래로: 원본, 제출한 파일, 공고용 파일 */
  const section = (title, ...kids) => h("section", { class: "dc-sec" }, h("h3", null, title), ...kids);
  // 처음 몇 개만 보이고 나머지는 ‘더 보기’
  function firstFew(nodes, n, label) {
    if (nodes.length <= n) return nodes;
    const rest = nodes.slice(n);
    rest.forEach((el) => { el.hidden = true; });
    const btn = h("button", { type: "button", class: "more", onclick: () => { rest.forEach((el) => { el.hidden = false; }); btn.remove(); } }, label(rest.length));
    return [...nodes, btn];
  }

  function renderVersions() {
    const v = S.versions, box = $("#versionsBody");
    const bases = v.bases.map((b) => {
      const bar = versionBar(b.path);
      return h("article", { class: "dc-base" },
        h("header", null, kindIcon(b.kind), h("div", null, h("b", null, KIND[b.kind] || nice(b.name)), h("small", null, `${day(b.modified)} 고침`)), bar.state),
        h("div", { class: "dc-acts" }, open(b.path, "열기", "btn-sm"), ["resume", "portfolio"].includes(b.kind) ? picker(b.kind, "새 파일 올리기", () => load()) : null, bar.save), bar.list, bar.more);
    });
    const sent = v.versions.map((x) => h("div", { class: "dc-row" },
      kindIcon(x.kind),
      h("div", { class: "dc-main" }, h("b", null, nice(x.name)),
        h("div", { class: "dc-chips" }, ...firstFew(x.uses.map((u) => h("button", { type: "button", class: `dc-chip ${u.result}`, title: `${u.role || ""} ${RESULT[u.result] || ""}`.trim(), onclick: () => openPost(u.id) }, u.company)), 4, (n) => `+${n}`))),
      h("span", { class: x.passed ? "dc-good" : "dc-dim" }, x.decided ? `통과 ${x.passed}/${x.decided}` : "대기")));
    // 같은 회사 공고가 여럿이면 직무로 구분한다
    const roleOf = (c) => v.tailored.filter((x) => x.company === c.company).length > 1 ? (Job.postings().find((p) => p.id === c.id) || {}).role : null;
    const tailored = v.tailored.map((c) => h("div", { class: "dc-row" },
      h("span", { class: "dc-tile company", "aria-hidden": "true" }, c.company.slice(0, 1)),
      h("div", { class: "dc-main" }, h("button", { type: "button", class: "who-open", onclick: () => openPost(c.id) }, c.company), roleOf(c) ? h("small", null, roleOf(c)) : null,
        h("div", { class: "dc-chips" }, ...c.files.map((f) => { const a = open(f.path, KIND[f.kind] || nice(f.name), "dc-chip"); a.title = nice(f.name); return a; })))));
    const none = (text) => h("p", { class: "empty-note" }, text);
    box.replaceChildren(h("div", { class: "dc" },
      section("원본", bases.length ? h("div", { class: "dc-bases" }, ...bases) : none("이력서와 포트폴리오를 올려 두면 여기에 보여요"),
        h("div", { class: "up-row" }, ...["resume", "portfolio"].filter((k) => !v.bases.some((b) => b.kind === k)).map((k) => picker(k, `${KIND[k]} 올리기`, () => load())))),
      section("제출한 파일", ...(sent.length ? firstFew(sent, 4, (n) => `제출한 파일 ${n}개 더 보기`) : [none("제출 완료로 기록하면 여기에 남아요.")])),
      section("공고용", tailored.length ? h("div", { class: "dc-two" }, ...firstFew(tailored, 8, (n) => `공고 ${n}곳 더 보기`)) : none("공고마다 만든 파일이 여기에 모여요."))));
  }

  function renderBank() {
    const b = S.bank, box = $("#bankBody"), q = S.q.trim().toLowerCase();
    const max = Math.max(1, ...b.experiences.map((e) => e.count));
    const exp = h("div", { class: "bk-exp" }, ...b.experiences.map((e) => h("details", { class: "bk-e" },
      h("summary", null, h("b", null, e.name),
        h("span", { class: "bk-bar", title: `${e.count}개 공고에서 씀` }, h("i", { style: `width:${(e.count / max) * 100}%` })),
        h("span", { class: "bk-n" }, `${e.count}곳 · 주력 ${e.main}`), h("span", { class: "bk-n" }, `통과 ${e.decided ? `${e.passed}/${e.decided}` : "-"}`), h("span", { class: "bk-n" }, `색인 답 ${e.index}`)),
      h("ul", { class: "bk-uses" }, ...e.uses.map((u) => h("li", null, h("button", { type: "button", class: "who-open", onclick: () => { const p = Job.postings().find((x) => x.id === u.id); if (p) Detail.open(p); } }, u.company),
        h("small", null, `${u.rank}순위${u.why ? ` · ${u.why}` : ""}`), resultChip(u.result)))))));
    const match = (s) => !q || (s || "").toLowerCase().includes(q);
    const types = b.types.map((t) => {
      const qs = t.questions.filter((x) => match(x.question) || match(x.company));
      const as = t.answers.filter((a) => match(a.summary) || match(a.projects.join(" ")) || match(a.label));
      if (q && !qs.length && !as.length) return null;
      return h("details", { class: "bk-type", open: q ? true : null },
        h("summary", null, h("b", null, t.type), h("span", { class: "bk-n" }, `공고 문항 ${qs.length} · 쓸 수 있는 답 ${as.length}`)),
        qs.length ? h("ul", { class: "bk-qs" }, ...qs.map((x) => h("li", null,
          h("p", null, h("b", null, x.company), " ", x.question, x.limit ? h("small", null, ` (${x.limit}자)`) : null, x.doc ? open(x.doc, "문서") : null),
          x.similar.length ? h("p", { class: "bk-sim" }, "비슷한 문항: ", ...x.similar.map((s, i) => h("span", null, i ? " · " : "", s.doc ? open(s.doc, s.company) : s.company, ` ${s.score}%`))) : null))) : null,
        as.length ? h("table", { class: "bk-ans" }, h("tbody", null, ...as.map((a) => h("tr", null,
          h("td", null, h("span", { class: `st-tag st-${a.status}` }, a.status)), h("td", null, a.projects.join(", ") || "-"),
          h("td", null, a.summary), h("td", null, a.path ? open(a.path, "열기") : h("small", null, a.label)))))) : null);
    }).filter(Boolean);
    const search = h("input", { type: "search", class: "bk-search", placeholder: "문항·회사·프로젝트 검색 (예: 협업, 장애 대응)", value: S.q, "aria-label": "문항 은행 검색",
      oninput: (e) => { S.q = e.target.value; clearTimeout(S.t); S.t = setTimeout(() => { renderBank(); const el = $(".bk-search"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 200); } });
    box.replaceChildren(
      h("p", { class: "today-group" }, "경험 은행 · 지원전략의 경험 우선순위 기준"), exp,
      h("div", { class: "bk-head" }, h("p", { class: "today-group" }, `문항 은행 · 공고 문항 ${b.questionCount}개`), b.indexDoc ? open(b.indexDoc, "색인 열기") : null),
      search, ...(types.length ? types : [h("p", { class: "empty-note" }, "검색과 맞는 문항이 없어요.")]));
  }

  /* ---------- 리포트 탭 ---------- */

  const monthOf = (s) => (s || "").match(/(\d{4})-(\d{2})/);
  function loadReport() {
    const d = Job.data();
    if (!d) return;
    const posts = Job.postings().filter((p) => p._stage !== "dropped");
    const r = d.results && d.results.total ? d.results.total : null;
    const months = new Map();
    for (const p of posts) {
      const sub = (p.log || []).find((l) => /제출\s*완료/.test(l.event)), m = sub && monthOf(sub.date);
      const state = { passed: "pass", rejected: "fail", submitted: "wait" }[p._stage];
      if (!m || !state) continue;
      const k = `${m[1]}-${m[2]}`, row = months.get(k) || { pass: 0, fail: 0, wait: 0 };
      row[state]++;
      months.set(k, row);
    }
    const ms = [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
    const mMax = Math.max(1, ...ms.map(([, v]) => v.pass + v.fail + v.wait));
    const RESULT = [["pass", "통과"], ["fail", "탈락"], ["wait", "대기"]];
    const legend = (items) => h("ul", { class: "rp-legend" }, ...items.map(([k, label]) => h("li", null, h("i", { class: k }), label)));
    const columns = () => h("div", { class: "rp-cols" }, ...ms.map(([k, v]) => {
      const total = v.pass + v.fail + v.wait, month = `${Number(k.slice(5))}월`;
      const label = `${month} 제출 ${total}건, ${RESULT.map(([s, n]) => `${n} ${v[s]}`).join(", ")}`;
      return h("div", { class: "rp-col", role: "img", "aria-label": label, title: label }, h("b", null, total),
        h("span", { class: "rp-stack", style: `height:${(total / mMax) * 100}%` }, ...RESULT.filter(([s]) => v[s]).map(([s]) => h("i", { class: s, style: `flex:${v[s]}` }))),
        h("small", null, month));
    }));
    // 경험별: 결과가 나온 공고 하나가 점 하나
    const dots = (rows) => h("div", { class: "rp-dots" }, ...rows.map((e) => h("div", { class: "rp-dotrow", title: `${e.name}: ${e.decided}건 중 ${e.passed}건 통과` },
      h("span", { class: "rp-k" }, e.name),
      h("span", { class: "rp-marks", "aria-hidden": "true" }, ...Array.from({ length: e.decided }, (_, i) => h("i", { class: i < e.passed ? "pass" : "fail" }))),
      h("span", { class: "rp-v" }, `${e.decided}건 중 ${e.passed}건 통과`))));
    // 마감 며칠 전에 냈나: 제출 완료 기록 날짜와 마감일 차이
    const lead = { "당일": 0, "1일 전": 0, "2~3일 전": 0, "4일 이상": 0 };
    let leadN = 0;
    for (const p of posts) {
      const sub = (p.log || []).find((l) => /제출\s*완료/.test(l.event));
      if (!sub || !p.deadline || !p.deadline.date) continue;
      const a = parseDate((sub.date.match(/\d{4}-\d{2}-\d{2}/) || [])[0]), b2 = parseDate(p.deadline.date);
      if (!a || !b2) continue;
      const n = Math.round((b2 - a) / 864e5);
      lead[n <= 0 ? "당일" : n === 1 ? "1일 전" : n <= 3 ? "2~3일 전" : "4일 이상"]++;
      leadN++;
    }
    const lMax = Math.max(1, ...Object.values(lead));
    const kpi = (label, value, sub) => h("div", { class: "rp-kpi" }, h("small", null, label), h("b", null, value), sub ? h("span", null, sub) : null);
    const bars = (rows, maxV, fmt) => h("div", { class: "rp-bars" }, ...rows.map(([k, v, extra]) => h("div", { class: "rp-bar", title: fmt(k, v, extra) },
      h("span", { class: "rp-k" }, k), h("span", { class: "rp-track" }, h("i", { style: `width:${(v / maxV) * 100}%` })), h("span", { class: "rp-v" }, extra ? `${v} · ${extra}` : `${v}`))));
    const applied = r ? r.applied : 0;
    const exp = h("div", { class: "rp-exp" }, h("p", { class: "empty-note" }, "불러오는 중…"));
    $("#reportBody").replaceChildren(
      h("div", { class: "rp-kpis" },
        kpi("찾은 공고", `${posts.length}`, "지원 안 함 제외"),
        kpi("제출", `${applied}`, `${posts.length ? Math.round((applied / posts.length) * 100) : 0}% 제출까지 감`),
        kpi("서류 통과율", r && r.rate != null ? `${r.rate}%` : "-", r ? `결과 나온 ${r.passed + r.rejected}건 중 ${r.passed}건` : ""),
        kpi("결과 대기", `${r ? r.waiting : 0}`, "제출 후 아직 결과 없음")),
      h("div", { class: "grid grid-1-1 rp-grid" },
        h("div", null, h("p", { class: "today-group" }, "월별 제출 (최근 6개월)"),
          ...(ms.length ? [columns(), legend(RESULT)] : [h("p", { class: "empty-note" }, "제출 기록이 없어요")])),
        ...(leadN ? [h("div", null, h("p", { class: "today-group" }, `마감 며칠 전에 냈나 (${leadN}건)`), bars(Object.entries(lead), lMax, (k, v) => `${k} 제출 ${v}건`))] : [])),
      h("p", { class: "today-group" }, "경험별 서류 통과 (결과 나온 공고 기준)"), exp);
    loadBank().then((b) => {
      const rows = b.experiences.filter((e) => e.decided).sort((a, b2) => (b2.rate ?? -1) - (a.rate ?? -1) || b2.decided - a.decided);
      exp.replaceChildren(...(rows.length ? [dots(rows), legend([["pass", "통과"], ["fail", "탈락"]])]
        : [h("p", { class: "empty-note" }, "결과가 나온 공고가 아직 없어요")]));
    }).catch((e) => exp.replaceChildren(h("p", { class: "empty-note" }, e.message)));
  }

  return { start, submit, compare, load, loadReport, invalidate: () => { S.gen++; S.versions = null; S.bank = null; S.bankP = null; } };
})();
