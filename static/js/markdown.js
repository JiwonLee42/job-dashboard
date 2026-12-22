"use strict";
/* 작은 마크다운 렌더러. AI 결과 같은 짧은 글을 읽기 좋게 보여 준다.
   지원: 제목(#), 굵게, 코드, 링크, 글머리 기호(중첩 포함), 번호 목록, 인용, 구분선, 표.
   innerHTML을 쓰지 않고 DOM으로 만들어서 글 안의 태그가 실행되지 않는다. */
const Markdown = (() => {
  const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

  function inline(text) {
    return text.split(INLINE).filter(Boolean).map((part) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return h("strong", null, part.slice(2, -2));
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return h("code", null, part.slice(1, -1));
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
      if (m) {
        const safe = /^(https?:|obsidian:|mailto:)/i.test(m[2]);
        return safe ? h("a", { href: m[2], target: "_blank", rel: "noopener noreferrer" }, m[1]) : m[1];
      }
      return part;
    });
  }

  const indentOf = (s) => s.match(/^\s*/)[0].replace(/\t/g, "  ").length;
  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

  /* 들여쓰기로 중첩한 목록을 만든다. start는 lines 안의 첫 줄 번호 */
  function list(lines, start) {
    const base = indentOf(lines[start]);
    const ordered = /^\s*\d/.test(lines[start]);
    const el = h(ordered ? "ol" : "ul", null);
    let i = start;
    while (i < lines.length) {
      const m = LIST.exec(lines[i]);
      if (!m || indentOf(lines[i]) < base) break;
      if (indentOf(lines[i]) > base) {  // 한 단계 안쪽 목록은 앞 항목에 붙인다
        const [sub, next] = list(lines, i);
        (el.lastElementChild || el.appendChild(h("li"))).append(sub);
        i = next;
        continue;
      }
      el.append(h("li", null, ...inline(m[3])));
      i += 1;
    }
    return [el, i];
  }

  function table(rows) {
    const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const head = cells(rows[0]);
    return h("div", { class: "md-tablewrap" }, h("table", null,
      h("thead", null, h("tr", null, ...head.map((c) => h("th", null, ...inline(c))))),
      h("tbody", null, ...rows.slice(2).map((r) => h("tr", null, ...cells(r).map((c) => h("td", null, ...inline(c))))))));
  }

  function render(text) {
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    const root = h("div", { class: "md" });
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      const hd = /^(#{1,4})\s+(.*)$/.exec(line);
      if (hd) { root.append(h(`h${Math.min(hd[1].length + 1, 5)}`, null, ...inline(hd[2]))); i += 1; continue; }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { root.append(h("hr")); i += 1; continue; }
      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
        root.append(h("blockquote", null, ...inline(q.join(" "))));
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || "") && (lines[i + 1] || "").includes("-")) {
        const rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
        root.append(table(rows));
        continue;
      }
      if (LIST.test(line)) { const [el, next] = list(lines, i); root.append(el); i = next; continue; }
      const para = [];  // 빈 줄이나 다른 블록이 나올 때까지 한 문단
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|>|\s*([-*+]|\d+[.)])\s)/.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i])) para.push(lines[i++].trim());
      if (para.length) root.append(h("p", null, ...inline(para.join(" "))));
      else i += 1;
    }
    return root;
  }

  return { render };
})();
