/* 서류 탭(문서 버전 · 경험/문항 은행) · 리포트 탭 · 제출 창 · 문서 비교 창 */
const Docs = (() => {
  const KIND = { resume: "이력서", portfolio: "포트폴리오", career: "경력기술서", essay: "자소서" };
  const MINE = ["resume", "portfolio", "career"];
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

  /* 고치던 내용이 있으면 닫기 전에 물어본다 */
  function leave(box, then) {
    const go = () => { box.close(); if (then) then(); };
    if (!box.dirty || !box.dirty()) return go();
    const ask = dialog("dlg-leave", h("h2", null, "저장하지 않고 닫을까요?"), h("p", null, "고친 내용이 사라져요"),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => ask.close() }, "계속 고치기"),
        h("button", { type: "button", class: "btn btn-primary", onclick: () => { ask.close(); go(); } }, "닫기")));
  }

  /* ---------- 원본 올리기와 고치기 ---------- */
  const ORIGIN = /(^|\/)마스터_(이력서|포트폴리오|경력기술서|자소서)\.(md|txt)$/;
  const ACCEPT = ".pdf,.docx,.hwp,.hwpx,.md,.txt";

  async function readText(rel) {
    const res = await fetch(/\.txt$/i.test(rel) ? `/api/docs/file?p=${encodeURIComponent(rel)}` : `/doc?p=${encodeURIComponent(rel)}`);
    if (!res.ok) throw new Error("파일을 읽지 못했어요");
    return res.text();
  }

  function editDoc(box, rel, raw, btn) {
    if (box.dirty) return; // 이미 고치는 중이면 다시 그리지 않는다. 저장을 누를 때 고친 글이 원래 글로 덮이던 것을 막는다
    const doc = DocLines.view(raw, true);
    box.querySelector(".dlg-doc-body").replaceChildren(doc.el);
    btn.textContent = "저장";
    box.dirty = () => doc.value() !== raw;
    // Esc 도 닫기 버튼과 똑같이 묻는다
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); leave(box); } });
    box.addEventListener("cancel", (e) => { if (box.dirty()) { e.preventDefault(); leave(box); } });
    btn.onclick = async () => {
      btn.disabled = true;
      try { const r = await api("/api/docs/save", { path: rel, text: doc.value() }); toast(r.message); box.close(); S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); btn.disabled = false; }
    };
  }

  const toBase64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = no; r.readAsDataURL(file); });
  const today = () => { const d = new Date(); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 버전`; };

  /* 올릴 때마다 AI 가 자소서 블록으로 나눈다. AI 가 없으면 아무것도 하지 않는다 */
  async function blockify(path) {
    try {
      const s = await api("/api/blockify/start", { path });
      if (!s.started) { if (s.message) toast(s.message); return; }
      toast("AI가 블록으로 나누고 있어요");
      const watch = async () => {
        const j = await api("/api/blockify/get", { path });
        if (j.status === "running") setTimeout(watch, 3000);
        else if (j.status === "done") toast(`블록 ${j.count}개를 만들었어요`);
        else toast(j.error || "블록을 만들지 못했어요", { error: true });
      };
      setTimeout(watch, 3000);
    } catch (e) { toast(e.message, { error: true }); }
  }

  /* 올리기 창: 파일을 고르고 버전 이름을 함께 정한다 */
  function askUpload(kind, first, after) {
    let file = first || null;
    const input = h("input", { type: "file", accept: ACCEPT, hidden: true, "data-kind": kind });
    const picked = h("span", { class: "up-name" }, file ? file.name : "");
    const send = h("button", { type: "submit", class: "btn btn-primary", disabled: !file }, "올리기");
    const name = h("input", { type: "text", maxlength: 80, placeholder: today(), "aria-label": "버전 이름" });
    input.addEventListener("change", () => { file = input.files[0] || null; picked.textContent = file ? file.name : ""; send.disabled = !file; });
    const box = dialog("dlg-name", h("form", { method: "dialog", onsubmit: async (e) => {
      e.preventDefault();
      if (!file) return;
      send.disabled = true;
      try {
        const r = await api("/api/docs/upload", { kind, name: file.name, data: await toBase64(file), label: name.value });
        box.close(); toast(r.message); S.versions = null; await load();
        blockify(r.path);
        if (after) await after(file);
      } catch (err) { toast(err.message, { error: true }); send.disabled = false; }
    } }, h("h2", null, `${KIND[kind]} 업데이트`),
      h("div", { class: "up-pick" }, h("button", { type: "button", class: "btn", onclick: () => input.click() }, "파일 고르기"), picked, input),
      h("label", { class: "up-label" }, "버전 이름", name),
      h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => box.close() }, "취소"), send)));
  }

  function picker(kind, label, after, cls = "btn-sm") {
    return h("button", { type: "button", class: cls, onclick: () => askUpload(kind, null, after) }, label);
  }

  /* 상세보기: 내용을 보고, 이름과 내용을 고치고, 예전 버전은 다시 쓸 수 있다 */
  async function detail({ title, path, doc, item, kind }) {
    const textual = /\.(md|markdown|txt)$/i.test(path || "");
    const current = item && item.current;
    let raw = null;
    const body = h("div", { class: "dlg-doc-body" });
    if (textual) {
      try { raw = await readText(path); body.append(DocLines.view(raw, false).el); }
      catch (e) { body.append(h("p", { class: "empty-note" }, e.message)); }
    } else body.append(h("button", { type: "button", class: "btn", onclick: () => api("/api/docs/open", { path }).then((r) => toast(r.message)).catch((e) => toast(e.message, { error: true })) }, "파일 열기"));
    const name = item ? h("input", { type: "text", class: "dt-name", maxlength: 80, value: title, "aria-label": "버전 이름", onchange: async (e) => {
      try { const r = await api("/api/versions/rename", { doc, file: item.file, name: e.target.value }); toast(r.message); S.versions = null; await load(); }
      catch (err) { toast(err.message, { error: true }); }
    } }) : h("h2", null, title);
    const acts = [];
    let box = null;
    if (current && raw !== null) acts.push(h("button", { type: "button", class: "btn btn-primary", onclick: (e) => editDoc(box, doc, raw, e.currentTarget) }, "수정하기"));
    if (current && raw !== null && (kind === "resume" || kind === "portfolio")) acts.push(h("button", { type: "button", class: "btn", onclick: () => leave(box, () => Starter.write(kind)) }, kind === "resume" ? "이어서 채우기" : "프로젝트 추가"));
    if (item && !current) acts.push(h("button", { type: "button", class: "btn", onclick: async () => {
      try { const r = await api("/api/versions/restore", { doc, file: item.file }); toast("이 버전을 지금 쓰는 파일로 바꿨어요"); box.close(); S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); }
    } }, "이 버전 쓰기"));
    box = dialog("dlg-doc", h("header", null, name, ...acts, h("button", { type: "button", class: "btn", onclick: () => leave(box) }, "닫기")), body);
    box.setAttribute("aria-label", title);
  }

  /* ---------- 문서 읽기 창: 새 창을 띄우지 않고 앱 안에서 연다 ---------- */
  document.addEventListener("click", async (e) => {
    const a = e.target.closest?.('a[href^="/doc?"]');
    if (!a) return;
    e.preventDefault();
    const rel = new URL(a.href).searchParams.get("p") || "";
    if (!/\.(md|markdown|txt)$/i.test(rel)) {
      try { await api("/api/docs/open", { path: rel }); toast("파일을 열었어요"); }
      catch (err) { toast(err.message, { error: true }); }
      return;
    }
    try {
      const raw = await readText(rel);
      const name = nice(rel.split("/").pop());
      let box = null;
      box = dialog("dlg-doc", h("header", null, h("h2", null, name),
        ORIGIN.test(rel.normalize("NFC")) ? h("button", { type: "button", class: "btn dlg-doc-edit", onclick: (ev) => editDoc(box, rel, raw, ev.currentTarget) }, "편집하기") : null,
        h("button", { type: "button", class: "btn", onclick: () => leave(box) }, "닫기")),
        h("div", { class: "dlg-doc-body" }, DocLines.view(raw, false).el));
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
        const sent = g.tailored.filter((f) => [".pdf", ".docx", ".hwp", ".hwpx"].includes(f.ext));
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
        const files = { resume: [], portfolio: [], career: [], essay: [] };
        for (const [k, g] of Object.entries(groups)) for (const f of [...g.tailored, ...g.bases]) if (picked.has(f.path)) files[k].push(f.path);
        try {
          // 맞춤본만 냈으면 완전, 기본본과 섞었으면 부분, 기본본만이면 범용 (따로 묻지 않는다)
          const mine = Object.values(groups).some((g) => g.tailored.some((f) => picked.has(f.path)));
          const base = Object.values(groups).some((g) => g.bases.some((f) => picked.has(f.path)));
          const tailor = mine ? (base ? "부분" : "완전") : "범용";
          const r = await api("/api/submit", { id: p.id, doc: p.doc, name: `${p.company} ${p.role || ""}`, expect: p.submit, files, tailor });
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

  const chip = (u) => h("button", { type: "button", class: `dc-chip ${u.result}`, title: `${u.role || ""} ${RESULT[u.result] || ""}`.trim(), onclick: () => openPost(u.id) }, u.company);
  const node = (name, sub, chips, acts) => h("li", { class: "vt-node" },
    h("div", { class: "vt-line" }, h("b", null, name), sub ? h("small", null, sub) : null, h("span", { class: "vt-acts" }, ...(acts || []))),
    chips && chips.length ? h("div", { class: "vt-branch" }, ...chips) : null);

  /* 서류 한 종류의 가지: 버전마다 낸 회사가 붙고, 공고용으로 고친 파일은 따로 가지가 된다 */
  function tree(kind, doc) {
    const v = S.versions, list = h("ul", { class: "vt-tree" });
    async function act(url, body) {
      try { const r = await api(url, body); toast(r.message); S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); }
    }
    const sent = v.versions.filter((x) => x.kind === kind);
    function fill(items) {
      const hashes = new Set(items.map((i) => i.hash));
      const more = (args) => [h("button", { type: "button", class: "btn-sm", onclick: () => detail(args) }, "상세보기")];
      const mine = items.map((it) => {
        const used = sent.find((x) => x.hash === it.hash);
        const title = it.note || `${day(it.at)} 버전`;
        return node(title, `${day(it.at)} 수정${it.current ? ", 지금 쓰는 파일" : ""}${it.changed ? `, ${it.changed}` : ""}`, used ? used.uses.map(chip) : [],
          more({ title, path: it.current ? doc : it.path, doc, kind, item: { file: it.path.split("/").pop(), current: it.current } }));
      });
      const others = sent.filter((x) => !hashes.has(x.hash)).map((x) => node(nice(x.name), x.uses[0] && x.uses[0].date ? `${day(x.uses[0].date)} 제출` : "", x.uses.map(chip),
        x.source ? more({ title: nice(x.name), path: x.source, kind }) : []));
      const known = new Set([...hashes, ...sent.map((x) => x.hash)]);
      const tailored = v.tailored.flatMap((c) => c.files.filter((f) => f.kind === kind && !known.has(f.hash)).map((f) =>
        node(nice(f.name), `${day(f.modified)} 수정, ${c.company} 공고용`, [], more({ title: nice(f.name), path: f.path, kind }))));
      list.replaceChildren(...firstFew([...mine, ...others, ...tailored], 6, (n) => `${n}개 더 보기`).map((el) => (el.tagName === "LI" ? el : h("li", null, el))));
    }
    if (!doc) fill([]);
    else getJSON(`/api/versions/history?doc=${encodeURIComponent(doc)}`).then((r) => fill(r.items))
      .catch((e) => list.replaceChildren(h("li", { class: "empty-note" }, e.message)));
    return { list };
  }

  /* ---------- 문서 비교 ---------- */

  // 저장해 둔 버전의 파일 이름은 날짜와 내부 번호라 보이지 않는다
  const label = (name) => (/^\d{8}-\d{6}/.test(name) ? "이전 버전" : nice(name));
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
          h("span", null, h("b", null, label(r.a.name)), h("small", null, ` ${r.a.modified}`)), h("span", { "aria-hidden": "true" }, "→"),
          h("span", null, h("b", null, label(r.b.name)), h("small", null, ` ${r.b.modified}`)),
          h("span", { class: "df-stat" }, h("i", { class: "add" }, `+${r.added}`), h("i", { class: "del" }, `−${r.removed}`), ` 비슷한 정도 ${r.same}%`));
        body.replaceChildren(...[...(r.rows.length ? r.rows.map((x) => h("div", { class: `df-row ${x.t}` }, x.t === "hunk" ? "⋯" : x.s || " ")) : [h("p", { class: "empty-note" }, "두 문서가 같아요.")]),
          r.truncated ? h("p", { class: "empty-note" }, "길어서 앞부분만 보여요.") : null].filter(Boolean));
      } catch (e) { body.replaceChildren(h("p", { class: "empty-note" }, e.message)); }
    }
    run(a);
  }

  /* ---------- 서류 탭 ---------- */

  async function load(force = false) {
    if (force) { S.versions = null; }
    if (!S.versions && !S.loadingV) {
      S.loadingV = true;
      const gen = S.gen;
      getJSON("/api/versions").then((v) => { if (gen !== S.gen) { S.loadingV = false; return load(); } S.versions = v; renderVersions(); }).catch((e) => $("#versionsBody").replaceChildren(h("p", { class: "empty-note" }, e.message))).finally(() => { S.loadingV = false; });
    } else if (S.versions) renderVersions();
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

  const starter = (kind) => h("article", { class: "dc-base dc-start", "data-kind": kind },
    h("header", null, kindIcon(kind), h("div", null, h("b", null, KIND[kind]))),
    h("div", { class: "dc-acts" }, kind === "career" ? null : h("button", { type: "button", class: "btn-sm", onclick: () => Starter.write(kind) }, "직접 작성"), picker(kind, "파일 올리기", () => load())),
    h("p", { class: "st-note" }, "파일을 끌어다 놓아보세요"),
    kind === "career" ? null : Sample.preview(kind),
    tree(kind, null).list);

  function renderVersions() {
    const v = S.versions, box = $("#versionsBody");
    const cards = MINE.map((kind) => {
      const b = v.bases.find((x) => x.kind === kind);
      if (!b) return starter(kind);
      const t = tree(kind, b.path);
      return h("article", { class: "dc-base", "data-kind": kind },
        h("header", null, kindIcon(kind), h("div", null, h("b", null, KIND[kind]))),
        h("div", { class: "dc-acts" }, picker(kind, "업데이트하기")), t.list);
    });
    box.replaceChildren(h("div", { class: "dc vt" }, ...cards));
  }

  /* ---------- 리포트 탭 ---------- */

  const monthOf = (s) => (s || "").match(/(\d{4})-(\d{2})/);
  function loadReport() {
    const d = Job.data();
    if (!d) return;
    const posts = Job.postings().filter((p) => p._stage !== "dropped");
    const r = d.results && d.results.total ? d.results.total : null;
    const kpi = (label, value, sub) => h("div", { class: "rp-kpi" }, h("small", null, label), h("b", null, value), sub ? h("span", null, sub) : null);
    const applied = r ? r.applied : 0;
    const none = !posts.length || !applied;
    document.querySelectorAll('[data-tab="report"]:not(#report)').forEach((g) => g.classList.toggle("is-empty", none));
    if (none) return $("#reportBody").replaceChildren(Sample.ghost(
      h("b", null, "아직 리포트가 없어요"),
      h("p", null, posts.length ? "서류 제출하고 채워보세요" : "공고를 등록하고 제출하면 이렇게 채워져요"),
      posts.length ? null : h("button", { type: "button", class: "btn btn-primary", onclick: () => Focus.openIntake() }, "공고 등록")));
    $("#reportBody").replaceChildren(
      h("div", { class: "rp-kpis" },
        kpi("찾은 공고", `${posts.length}`, ""),
        kpi("제출", `${applied}`, `${posts.length ? Math.round((applied / posts.length) * 100) : 0}% 제출까지 갔어요`),
        kpi("서류 통과율", r && r.rate != null ? `${r.rate}%` : "-", r ? `${r.passed + r.rejected}건 중 ${r.passed}건 서류 통과했어요${r.later ? `, 이 중 ${r.later}건은 뒤 전형 탈락` : ""}` : ""),
        kpi("결과 대기", `${r ? r.waiting : 0}`, "결과가 아직 나오지 않았어요")));
  }

  return { submit, askUpload, compare, load, loadReport, invalidate: () => { S.gen++; S.versions = null; } };
})();
