/* 서류를 기호 없이 글만 보여 주고 고친다. 손대지 않은 줄은 원문 그대로 저장한다. */
const DocLines = (() => {
  const plain = (t) => t.replace(/<br\s*\/?>/gi, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1$2").replace(/\\([*_|#`-])/g, "$1");
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());

  function parse(raw) {
    const out = [];
    let front = raw.startsWith("---\n"), comment = false, fence = false;
    raw.split("\n").forEach((line, i) => {
      const hide = () => out.push({ type: "hidden", raw: line });
      if (front) { if (i > 0 && line.trim() === "---") front = false; return hide(); }
      if (comment || line.trim().startsWith("<!--")) { comment = !line.includes("-->"); return hide(); }
      if (/^\s*```/.test(line)) { fence = !fence; return hide(); }
      if (fence) return out.push({ type: "code", raw: line, prefix: "", text: line });
      if (!line.trim()) return out.push({ type: "blank", raw: line });
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return out.push({ type: "rule", raw: line });
      if (/^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/.test(line)) return hide();
      if (/^\s*\|.*\|\s*$/.test(line)) return out.push({ type: "row", raw: line, cells: cells(line), texts: cells(line).map(plain) });
      const m = line.match(/^(#{1,6}\s+)(.*)$/) || line.match(/^(\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?)(.*)$/) || line.match(/^(\s*(?:>\s?)+)(.*)$/);
      const prefix = m ? m[1] : "", body = m ? m[2] : line;
      const type = prefix.startsWith("#") ? `h${Math.min(prefix.trim().length, 3)}` : prefix.includes(">") ? "quote" : prefix ? "item" : "text";
      out.push({ type, raw: line, prefix, text: plain(body) });
    });
    return out;
  }

  const lineOut = (l) => {
    if (l.gone) return null;
    if (l.type === "row") return l.next && l.next.some((t, i) => t !== l.texts[i]) ? `| ${l.next.map((t, i) => (t === l.texts[i] ? l.cells[i] : t.replace(/\|/g, "\\|"))).join(" | ")} |` : l.raw;
    return l.next === undefined || l.next === l.text ? l.raw : l.prefix + l.next;
  };
  const serialize = (lines) => lines.map(lineOut).filter((s) => s !== null).join("\n");

  /* editable 이면 줄마다 바로 고칠 수 있다. value() 가 저장할 글을 돌려준다 */
  function view(raw, editable) {
    const lines = parse(raw), el = document.createElement("div");
    el.className = `dl${editable ? " dl-edit" : ""}`;
    const cell = (tag, text, onInput) => {
      const n = document.createElement(tag);
      n.textContent = text;
      if (editable) { n.contentEditable = "plaintext-only"; n.spellcheck = false; n.addEventListener("input", () => onInput(n.textContent.replace(/\n/g, " "))); }
      return n;
    };
    function node(l) {
      if (l.type === "rule") return document.createElement("hr");
      if (l.type === "row") {
        const n = document.createElement("div");
        n.className = "dl-row";
        l.next = [...l.texts];
        n.append(...l.texts.map((t, i) => cell("span", t, (v) => { l.next[i] = v; })));
        return n;
      }
      const n = cell("p", l.text, (v) => { l.next = v; });
      n.className = `dl-${l.type}`;
      if (editable) n.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          const prefix = l.type === "item" ? l.prefix : "";
          const added = { type: prefix ? "item" : "text", raw: prefix, prefix, text: "" };
          lines.splice(lines.indexOf(l) + 1, 0, added);
          const next = node(added);
          n.after(next);
          next.focus();
        } else if (e.key === "Backspace" && !n.textContent) {
          e.preventDefault();
          l.gone = true;
          const prev = n.previousElementSibling;
          n.remove();
          if (prev && prev.focus) prev.focus();
        }
      });
      return n;
    }
    el.append(...lines.filter((l) => l.type !== "hidden" && l.type !== "blank").map(node));
    return { el, value: () => serialize(lines) };
  }

  return { view, parse, serialize, plain };
})();
if (typeof module !== "undefined") module.exports = DocLines;
