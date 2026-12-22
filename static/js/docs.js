/* 서류 탭(문서 버전 · 경험/문항 은행) · 리포트 탭 · 제출 창 · 문서 비교 창 */
const Docs = (() => {
  const KIND = { resume: "이력서", portfolio: "포트폴리오", essay: "자소서" };
  const RESULT = { passed: "통과", rejected: "탈락", waiting: "대기", none: "미제출" };
  const S = { versions: null, bank: null, loadingV: false, loadingB: false, q: "" };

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
    let tailor = picked.size ? "완전" : "범용";
    const fileRow = (f, tag) => h("label", { class: "sb-file" },
      h("input", { type: "checkbox", checked: picked.has(f.path) || null, onchange: (e) => { e.target.checked ? picked.add(f.path) : picked.delete(f.path); } }),
      h("span", { class: "sb-name" }, f.name), h("small", null, `${tag} · ${f.modified} · #${f.hash}`));
    const lists = Object.keys(KIND).filter((k) => groups[k]).map((k) => h("fieldset", { class: "sb-kind" },
      h("legend", null, KIND[k]),
      ...groups[k].tailored.map((f) => fileRow(f, "이 공고 맞춤본")),
      ...groups[k].bases.map((f) => fileRow(f, "기본본"))));
    const radios = h("div", { class: "sgb-group", role: "radiogroup", "aria-label": "맞춤 정도" }, ...["범용", "부분", "완전"].map((t) =>
      h("button", { type: "button", class: "sgb", role: "radio", "aria-checked": t === tailor, "aria-pressed": t === tailor, onclick: (e) => {
        tailor = t; [...e.currentTarget.parentNode.children].forEach((b) => { b.setAttribute("aria-pressed", b.textContent === t); b.setAttribute("aria-checked", b.textContent === t); });
      } }, t)));
    const btn = h("button", { type: "submit", class: "btn btn-primary" }, "제출 완료로 기록");
    const d = dialog("dlg-wide",
      h("form", { method: "dialog", onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        const files = { resume: [], portfolio: [], essay: [] };
        for (const [k, g] of Object.entries(groups)) for (const f of [...g.tailored, ...g.bases]) if (picked.has(f.path)) files[k].push(f.path);
        try {
          const r = await api("/api/submit", { id: p.id, doc: p.doc, expect: p.submit, files, tailor });
          d.close();
          await App.reload("job");
          S.versions = null;
          toast(r.message, { undo: async () => { try { await api("/api/status", { id: p.id, action: "undo" }); } catch (err) { toast(err.message, { error: true }); } await App.reload("job"); } });
        } catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
      } },
        h("h2", null, `${p.company} 제출 완료`),
        h("p", { class: "card-sub" }, "낸 파일을 고르면 공고 폴더의 제출본/오늘 날짜/ 에 복사하고, 제출·결과 기록에 파일 이름과 버전(해시)을 남겨요. 고르지 않으면 기록만 남깁니다."),
        note ? h("p", { class: "empty-note" }, note) : null,
        lists.length ? h("div", { class: "sb-lists" }, ...lists) : (cand ? h("p", { class: "empty-note" }, "공고 폴더에서 이력서·포트폴리오·자소서로 보이는 파일을 찾지 못했어요.") : null),
        h("div", { class: "fld" }, h("span", null, "맞춤 정도"), radios, h("em", { class: "fld-hint" }, "범용: 기본본 그대로 · 부분: 일부 문장만 · 완전: 이 공고용으로 다시 씀")),
        h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "취소"), btn)));
  }

  /* 기본본의 버전 기록: 저장, 이전과 비교, 되돌리기 */
  function historyPanel(doc) {
    const list = h("div", { class: "hs-list" }), head = h("p", { class: "dv-state" });
    const note = h("input", { type: "text", class: "hs-note", placeholder: "메모 (예: 프로젝트 순서 변경)", "aria-label": "버전 메모", maxlength: 80 });
    async function act(url, body) {
      try { const r = await api(url, body); toast(r.message); note.value = ""; S.versions = null; await load(); }
      catch (e) { toast(e.message, { error: true }); }
    }
    (async () => {
      const r = await getJSON(`/api/versions/history?doc=${encodeURIComponent(doc)}`);
      head.replaceChildren(h("span", { class: r.dirty ? "hs-dirty" : "hs-clean" }, r.dirty ? (r.items.length ? "저장 안 된 변경이 있어요" : "아직 저장한 버전이 없어요") : "마지막 저장과 같아요"));
      list.replaceChildren(...(r.items.length ? r.items.map((it, i) => h("div", { class: `hs-row${it.current ? " cur" : ""}` },
        h("div", null, h("span", { class: "dv-note" }, it.note || "메모 없음"), h("small", null, `${it.at} · #${it.hash}`),
          it.delta ? h("span", { class: "df-stat" }, h("i", { class: "add" }, `+${it.delta.add}`), h("i", { class: "del" }, `−${it.delta.rem}`)) : null,
          it.current ? h("span", { class: "rs rs-passed" }, "현재") : null),
        h("div", { class: "hs-acts" },
          r.text && r.items[i + 1] ? h("button", { type: "button", class: "btn-sm", onclick: () => compare(r.items[i + 1].path, it.path, null, "이전 버전과 비교") }, "이전과 비교") : null,
          r.text && !it.current ? h("button", { type: "button", class: "btn-sm", onclick: () => compare(it.path, doc, null, "현재와 비교") }, "현재와 비교") : null,
          !it.current ? h("button", { type: "button", class: "btn-sm", onclick: () => { if (confirm("이 버전으로 되돌릴까요? 지금 상태는 기록에 자동 저장돼요.")) act("/api/versions/restore", { doc, file: it.path.split("/").pop() }); } }, "되돌리기") : null)))
        : [h("p", { class: "empty-note" }, "저장하면 여기에 쌓여요. 고치기 전에 한 번 남겨 두면 언제든 되돌릴 수 있어요.")]));
    })().catch((e) => list.replaceChildren(h("p", { class: "empty-note" }, e.message)));
    return [head, h("div", { class: "hs-save" }, note, h("button", { type: "button", class: "btn btn-primary", onclick: () => act("/api/versions/save", { doc, note: note.value }) }, "지금 상태 저장")), list];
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
          h("span", null, h("b", null, r.a.name), h("small", null, ` ${r.a.modified} · #${r.a.hash}`)), h("span", { "aria-hidden": "true" }, "→"),
          h("span", null, h("b", null, r.b.name), h("small", null, ` ${r.b.modified} · #${r.b.hash}`)),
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
      getJSON("/api/versions").then((v) => { S.versions = v; renderVersions(); }).catch((e) => $("#versionsBody").replaceChildren(h("p", { class: "empty-note" }, e.message))).finally(() => { S.loadingV = false; });
    } else if (S.versions) renderVersions();
    switcher();
    loadBank().then(renderBank).catch((e) => $("#bankBody").replaceChildren(h("p", { class: "empty-note" }, e.message)));
  }
  async function loadBank() {
    if (S.bank) return S.bank;
    if (!S.bankP) S.bankP = getJSON("/api/bank").then((b) => { S.bank = b; return b; }).finally(() => { S.bankP = null; });
    return S.bankP;
  }

  function switcher() {
    const view = document.body.dataset.docs || "versions";
    for (const id of ["versions", "bank"]) {
      const head = $(`#${id} .card-h`);
      let box = head.querySelector(".dk-segs");
      if (!box) { box = h("div", { class: "dk-segs dv-switch", role: "tablist", "aria-label": "서류 나눠 보기" }); head.append(box); }
      box.replaceChildren(...[["versions", "버전 관리"], ["bank", "경험·문항"]].map(([v, name]) =>
        h("button", { type: "button", role: "tab", "aria-selected": String(v === view), onclick: () => { document.body.dataset.docs = v; switcher(); } }, name)));
    }
  }

  const basesFor = (kind) => (S.versions ? S.versions.bases.filter((b) => b.kind === kind && b.text) : []);

  const openPost = (id) => { const p = Job.postings().find((q) => q.id === id); if (p) Detail.open(p); };

  /* 두 칸: 왼쪽에서 문서를 고르면 오른쪽에 그 버전의 관리 이력 */
  function renderVersions() {
    const v = S.versions, box = $("#versionsBody");
    const items = [
      ...v.bases.map((b) => ({ key: `b:${b.path}`, group: "내 원본", title: b.name, sub: `${KIND[b.kind] || "문서"} · ${b.modified} 수정`, base: b })),
      ...v.versions.map((x) => ({ key: `v:${x.kind}:${x.hash}`, group: "제출한 파일", title: x.name, sub: `${KIND[x.kind]} · ${x.count}곳에 냄`, side: x.decided ? `통과 ${x.passed}/${x.decided}` : "대기", ver: x })),
      ...v.tailored.map((c) => ({ key: `t:${c.id}`, group: "공고용으로 고친 것", title: c.company, sub: c.role, side: `${c.files.length}개`, co: c })),
    ];
    const cur = items.find((i) => i.key === S.sel) || items[0];
    const nav = h("nav", { class: "dv-list", "aria-label": "문서 목록" });
    let group = "";
    for (const i of items) {
      if (i.group !== group) { group = i.group; nav.append(h("p", { class: "dv-group" }, group)); }
      nav.append(h("button", { type: "button", class: "dv-item", "aria-pressed": String(i === cur), onclick: () => { S.sel = i.key; const top = nav.scrollTop; renderVersions(); $(".dv-list").scrollTop = top; } },
        h("span", null, h("span", { class: "dv-title" }, i.title), h("small", null, i.sub)), i.side ? h("small", { class: "dv-side" }, i.side) : null));
    }
    const pane = h("div", { class: "dv-pane" });
    const stat = (label, value) => h("div", null, h("small", null, label), h("span", null, value));
    if (!cur) pane.append(h("p", { class: "empty-note" }, "이력서와 포트폴리오를 두면 여기에 보여요."));
    else if (cur.base) {
      const b = cur.base, sent = v.versions.filter((x) => x.source === b.path || x.name === b.name).flatMap((x) => x.uses);
      pane.append(h("header", { class: "dv-head" }, h("h3", null, b.name), open(b.path, "문서 열기", "btn btn-sm")), h("p", { class: "dv-about" }, "계속 고쳐 쓰는 원본이에요. 고치기 전에 저장해 두면 되돌릴 수 있어요."),
        h("div", { class: "dv-stats" }, stat("종류", KIND[b.kind] || "문서"), stat("마지막 수정", b.modified), stat("지금 버전", `#${b.hash}`), stat("이 파일 그대로 낸 곳", `${sent.length}곳`)),
        ...historyPanel(b.path));
    } else if (cur.ver) {
      const x = cur.ver;
      pane.append(h("header", { class: "dv-head" }, h("h3", null, x.name)), h("p", { class: "dv-about" }, "이 파일을 낸 공고와 결과예요."),
        h("div", { class: "dv-stats" }, stat("종류", KIND[x.kind]), stat("낸 곳", `${x.count}곳`), stat("결과 나온 곳", `${x.decided}곳`), stat("서류 통과", x.decided ? `${x.passed}곳 · ${pct(x.rate)}` : "대기")),
        h("ul", { class: "dv-uses" }, ...x.uses.map((u) => h("li", null, h("button", { type: "button", onclick: () => openPost(u.id) },
          h("span", null, h("span", { class: "dv-title" }, u.company), h("small", null, u.role || "")),
          h("small", null, u.date || "날짜 모름"), h("small", null, u.tailor || "맞춤 정도 모름"), resultChip(u.result))))));
    } else {
      const c = cur.co;
      pane.append(h("header", { class: "dv-head" }, h("h3", null, `${c.company} 맞춤본`), h("button", { type: "button", class: "btn btn-sm", onclick: () => openPost(c.id) }, "공고 보기")), h("p", { class: "dv-about" }, "이 공고에 맞춰 따로 만든 파일이에요."),
        h("ul", { class: "dv-uses files" }, ...c.files.map((f) => h("li", null, h("span", null, h("small", null, KIND[f.kind]), open(f.path, f.name, "dv-file")), h("small", null, `${f.modified} 수정`),
          f.text && basesFor(f.kind).length ? h("button", { type: "button", class: "btn-sm", onclick: () => compare(basesFor(f.kind)[0].path, f.path, basesFor(f.kind)) }, "기본본과 비교") : h("small", null, f.ext.slice(1).toUpperCase())))));
    }
    const missing = v.missing.length ? h("p", { class: "dv-missing" }, `파일 기록 없이 낸 공고 ${v.missing.length}건: ${v.missing.map((m) => m.company).join(", ")}`) : null;
    box.replaceChildren(h("div", { class: "dv" }, nav, pane), ...(missing ? [missing] : []));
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
      h("div", { class: "bk-head" }, h("p", { class: "today-group" }, `문항 은행 · 공고 문항 ${b.questionCount}개`), b.indexDoc ? open(b.indexDoc, "문항유형_색인 열기") : null),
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
    for (const l of d.log || []) {
      const m = monthOf(l.date);
      if (!m) continue;
      const k = `${m[1]}-${m[2]}`, row = months.get(k) || { sub: 0, pass: 0, fail: 0 };
      const ev = l.event.replace(/\s/g, "");
      if (/제출완료/.test(ev)) row.sub++;
      else if (/서류합격|통과|최종합격/.test(ev)) row.pass++;
      else if (/탈락/.test(ev)) row.fail++;
      months.set(k, row);
    }
    const ms = [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
    const mMax = Math.max(1, ...ms.map(([, v]) => v.sub));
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
    const applied = posts.filter((p) => ["submitted", "passed", "rejected"].includes(p._stage)).length;
    const exp = h("div", { class: "rp-exp" }, h("p", { class: "empty-note" }, "불러오는 중…"));
    $("#reportBody").replaceChildren(
      h("div", { class: "rp-kpis" },
        kpi("찾은 공고", `${posts.length}`, "지원 안 함 제외"),
        kpi("제출", `${applied}`, `${posts.length ? Math.round((applied / posts.length) * 100) : 0}% 제출까지 감`),
        kpi("서류 통과율", r && r.rate != null ? `${r.rate}%` : "-", r ? `결과 나온 ${r.passed + r.rejected}건 중 ${r.passed}건` : ""),
        kpi("결과 대기", `${posts.filter((p) => p._stage === "submitted").length}`, "제출 후 아직 결과 없음")),
      h("div", { class: "grid grid-1-1 rp-grid" },
        h("div", null, h("p", { class: "today-group" }, "월별 제출 (최근 6개월)"),
          ms.length ? bars(ms.map(([k, v]) => [`${Number(k.slice(5))}월`, v.sub, v.pass || v.fail ? `통과 ${v.pass} · 탈락 ${v.fail}` : ""]), mMax, (k, v, e) => `${k} 제출 ${v}건${e ? ` (${e})` : ""}`) : h("p", { class: "empty-note" }, "제출 기록이 없어요")),
        h("div", null, h("p", { class: "today-group" }, `마감 며칠 전에 냈나 (${leadN}건)`),
          leadN ? bars(Object.entries(lead), lMax, (k, v) => `${k} 제출 ${v}건`) : h("p", { class: "empty-note" }, "제출일과 마감일이 둘 다 있는 기록이 없어요"))),
      h("p", { class: "today-group" }, "경험별 서류 통과 (결과 나온 공고 기준)"), exp);
    loadBank().then((b) => {
      const rows = b.experiences.filter((e) => e.decided).sort((a, b2) => (b2.rate ?? -1) - (a.rate ?? -1) || b2.decided - a.decided);
      exp.replaceChildren(rows.length ? bars(rows.map((e) => [e.name, e.passed, `${e.decided}건 중 · ${e.rate}%`]), Math.max(1, ...rows.map((e) => e.decided)), (k, v, x) => `${k}: 통과 ${v} (${x})`)
        : h("p", { class: "empty-note" }, "결과가 나온 공고가 아직 없어요"));
    }).catch((e) => exp.replaceChildren(h("p", { class: "empty-note" }, e.message)));
  }

  return { submit, compare, load, loadReport, invalidate: () => { S.versions = null; S.bank = null; } };
})();
