"use strict";
/* 서류가 없을 때의 진입: 끌어다 놓기, 칸 단위로 저장하는 빈 양식, 링크로 프로젝트 등록, 작은 안내.
   원칙은 공고 먼저, 서류는 나중. 여기 것은 어느 것도 공고 관리를 막지 않는다. */
const Starter = (() => {
  const KIND = { resume: "이력서", portfolio: "포트폴리오" };
  const FIRST = ["이름", "직무", "경력·프로젝트"], LATER = ["기술", "학력"];
  const HINT = { "이름": "홍길동", "직무": "서버 개발", "경력·프로젝트": "주문 서버 응답 시간을 1.2초에서 0.3초로 줄였어요", "기술": "Java, Spring, MySQL", "학력": "OO대학교 컴퓨터공학" };
  const BANNER = "docsBannerClosed";
  let bases = null, queue = Promise.resolve();

  const textual = (path) => /\.(md|markdown|txt)$/i.test(path || "");
  const baseOf = (kind) => (bases || []).find((b) => b.kind === kind);
  const hasDocs = () => bases === null || bases.some((b) => b.kind === "resume" || b.kind === "portfolio");

  async function refresh() {
    const data = await (await fetch("/api/versions")).json();
    if (data.bases) bases = data.bases;
    return bases;
  }
  const readText = async (path) => (await fetch(`/api/docs/file?p=${encodeURIComponent(path)}`)).text();

  const sectionRe = (name) => new RegExp(`^## ${name}[ \\t]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m");
  const section = (text, name) => ((text.match(sectionRe(name)) || [])[1] || "").trim();
  function withSection(text, name, value) {
    const block = `## ${name}\n\n${value}\n\n`;
    return sectionRe(name).test(text) ? text.replace(sectionRe(name), () => block) : `${text.trimEnd()}\n\n${block}`;
  }
  const percent = (text) => Math.round(([...FIRST, ...LATER].filter((n) => section(text, n)).length / (FIRST.length + LATER.length)) * 100);

  /* 앱의 양식으로 적던 이력서에만 채움 정도를 보여 준다 */
  async function progress(path, el) {
    if (!textual(path)) return;
    const text = await readText(path);
    if ([...FIRST, ...LATER].some((n) => sectionRe(n).test(text))) el.textContent = `${percent(text)}% 채움`;
  }

  const encode = (text) => {
    let bin = "";
    new TextEncoder().encode(text).forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  };

  /* 저장은 한 번에 하나씩. 파일이 없으면 만들고, 있으면 그 파일을 고친다 */
  function save(kind, change) {
    const run = queue.then(async () => {
      await refresh();
      const base = baseOf(kind);
      if (base && !textual(base.path)) throw new Error("PDF나 워드는 여기서 고칠 수 없어요. 고친 파일을 다시 올려 주세요");
      const next = change(base ? await readText(base.path) : `# ${KIND[kind]}\n`);
      if (base) await api("/api/docs/save", { path: base.path, text: next });
      else await api("/api/docs/upload", { kind, name: `${KIND[kind]}.md`, data: encode(next), auto: true });
      await refresh();
    });
    queue = run.catch(() => {});
    return run;
  }

  async function changed() {
    await queue;
    Docs.invalidate();
    Docs.load();
    banner();
  }

  function dialog(title, ...kids) {
    const d = h("dialog", { class: "dlg dlg-starter", "aria-label": title }, h("h2", null, title), ...kids);
    d.addEventListener("close", () => { d.remove(); changed(); });
    document.body.append(d);
    d.showModal();
    return d;
  }
  const field = (label, control) => h("label", { class: "st-row" }, h("span", null, label), control);
  const closer = (d, label, ...more) => h("div", { class: "dlg-actions" }, h("button", { type: "button", class: "btn", onclick: () => d().close() }, label), ...more);

  /* 빈 양식: 세 칸부터. 칸을 벗어날 때마다 저장한다 */
  async function writeResume() {
    await refresh();
    const base = baseOf("resume");
    if (base && !textual(base.path)) return toast("PDF나 워드는 여기서 고칠 수 없어요. 고친 파일을 다시 올려 주세요", { error: true });
    const text = base ? await readText(base.path) : "";
    const state = h("p", { class: "st-note", role: "status" }, text ? `${percent(text)}% 채움` : "적는 대로 저장돼요");
    const make = (name) => {
      const el = h(name === "경력·프로젝트" ? "textarea" : "input", { class: "st-input", placeholder: HINT[name] });
      el.value = section(text, name);
      el.addEventListener("change", async () => {
        try {
          let after = "";
          await save("resume", (t) => (after = withSection(t, name, el.value.trim())));
          state.textContent = `저장했어요. ${percent(after)}% 채움`;
        } catch (e) { state.textContent = e.message; }
      });
      return field(name, el);
    };
    const more = h("button", { type: "button", class: "more" }, "기술과 학력도 적기");
    more.addEventListener("click", () => more.replaceWith(...LATER.map(make)));
    const d = dialog("이력서 채우기", ...FIRST.map(make), more, state, closer(() => d, "닫기"));
  }

  /* 프로젝트는 직접 적는다. 제목만 있어도 되고, 링크만 넣어도 된다 */
  function addProject() {
    const input = (placeholder, tag = "input") => h(tag, { class: "st-input", placeholder });
    const title = input("주문 서버 개선"), summary = input("동시 주문 오류를 없앴어요"), link = input("GitHub, 노션, 블로그 주소");
    const parts = [["문제", "주문이 몰리면 결제가 늦어졌어요"], ["선택", "재고 확인을 캐시로 옮겼어요"], ["결과", "동시 주문 500건에서 오류가 사라졌어요"]]
      .map(([name, hint]) => [name, input(hint, "textarea")]);
    const state = h("p", { class: "st-note", role: "status" });
    const add = async () => {
      const url = link.value.trim();
      if (url && !/^https?:\/\/\S+$/i.test(url)) { state.textContent = "링크는 http로 시작하는 주소로 넣어 주세요"; return; }
      const name = title.value.trim() || url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
      if (!name) { state.textContent = "제목이나 링크 중 하나는 넣어 주세요"; return; }
      const body = [summary.value.trim(), ...parts.map(([label, el]) => el.value.trim() && `### ${label}\n\n${el.value.trim()}`), url].filter(Boolean).join("\n\n");
      try {
        await save("portfolio", (t) => `${t.trimEnd()}\n\n## ${name}\n\n${body}\n`);
        toast("프로젝트를 넣었어요");
        d.close();
      } catch (e) { state.textContent = e.message; }
    };
    const ok = h("button", { type: "button", class: "btn btn-primary", onclick: add }, "저장");
    const d = dialog("프로젝트 작성", field("제목", title), field("한 줄 설명", summary), ...parts.map(([label, el]) => field(label, el)), field("링크", link), state,
      closer(() => d, "취소", ok));
    const check = () => { ok.disabled = !(title.value.trim() || link.value.trim()); state.textContent = ok.disabled ? "제목이나 링크 중 하나는 넣어 주세요" : ""; };
    d.addEventListener("input", check);
    check();
  }

  const write = (kind) => (kind === "portfolio" ? addProject() : writeResume());

  /* ---------- 파일 끌어다 놓기 ---------- */

  const guess = (name) => (/포트폴리오|portfolio/i.test(name.normalize("NFC")) ? "portfolio" : /이력서|resume|(^|[^a-z])cv([^a-z]|$)/i.test(name.normalize("NFC")) ? "resume" : null);

  function upload(kind, file) {
    location.hash = "#/job/docs";
    Docs.askUpload(kind, file, changed);
  }

  function ask(file) {
    const pick = (kind) => h("button", { type: "button", class: "btn", onclick: () => { d.close(); upload(kind, file); } }, KIND[kind] || "경력기술서");
    const d = dialog("어떤 서류인가요?", h("p", { class: "st-note" }, file.name), h("div", { class: "dlg-actions" }, pick("resume"), pick("portfolio"), pick("career")));
  }

  const isFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  document.addEventListener("dragover", (e) => { if (isFile(e)) e.preventDefault(); });
  document.addEventListener("drop", (e) => {
    if (!isFile(e) || e.defaultPrevented) return;
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (e.dataTransfer.files.length > 1) return toast("파일은 한 번에 하나만 올릴 수 있어요", { error: true });
    const kind = e.target.closest?.("[data-kind]")?.dataset.kind || guess(file.name);
    if (["resume", "portfolio", "career"].includes(kind)) upload(kind, file);
    else ask(file);
  });

  /* ---------- 현황의 작은 안내 ---------- */

  async function banner() {
    const box = $("#docsBanner");
    if (!box) return;
    try { await refresh(); } catch (e) { return; }
    box.hidden = hasDocs() || !Job.postings().length || localStorage.getItem(BANNER) === "1";
    if (box.hidden) return;
    box.replaceChildren(h("span", null, "이력서를 올리면 제출한 버전까지 남아요"),
      h("button", { type: "button", class: "more", onclick: () => { location.hash = "#/job/docs"; } }, "올리러 가기"),
      h("button", { type: "button", class: "banner-x", "aria-label": "안내 닫기", onclick: () => { localStorage.setItem(BANNER, "1"); box.hidden = true; } }, "✕"));
  }

  return { write, banner, hasDocs, progress };
})();
