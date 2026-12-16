import { safeURL } from "./search";
import { button, el } from "./ui";

// A bounded Markdown subset. No HTML parser, dynamic attributes or image loads.
export function external(parent: HTMLElement, title: string, url: string) {
  const target = safeURL(url);
  if (!target) {
    parent.append(title);
    return;
  }
  const link = button(parent, title, () => Zotero.launchURL(target), "pl-link");
  link.setAttribute("role", "link");
  link.title = target;
}
function inline(parent: HTMLElement, value: string, depth = 0) {
  if (depth > 3 || value.length > 40000) {
    parent.append(value);
    return;
  }
  const pattern =
    /\x60([^\x60\n]{1,1000})\x60|(!?)\[([^\]\n]{1,512})\]\(([^()\s]{1,2048})\)|(\*\*\*|___|\*\*|__|~~|\*|_)([^\n]{1,600}?)\5|<(https?:\/\/[^\s<>]{1,2048})>/gi;
  let offset = 0;
  for (const m of value.matchAll(pattern)) {
    parent.append(value.slice(offset, m.index));
    if (m[1]) el(parent, "code", m[1]);
    else if (m[3]) {
      if (m[2]) parent.append(m[3]);
      else external(parent, m[3], m[4]);
    } else if (m[5]) {
      const tag = m[5] === "~~" ? "del" : m[5].length === 2 ? "strong" : "em";
      const target = m[5].length === 3 ? el(parent, "strong") : parent;
      inline(el(target, tag), m[6], depth + 1);
    } else external(parent, m[7], m[7]);
    offset = m.index + m[0].length;
  }
  parent.append(value.slice(offset));
}
const cells = (s: string) =>
  s
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((v) => v.trim());
export function markdown(parent: HTMLElement, text: string) {
  parent.classList.add("pl-markdown");
  parent.replaceChildren();
  if (text.length > 180000) {
    el(parent, "div", text, "pl-text");
    return;
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 4000 || (text.match(/[|_*\x60\[~]/g)?.length ?? 0) > 12000) {
    el(parent, "div", text, "pl-text");
    return;
  }
  let block: HTMLElement | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      block = undefined;
      continue;
    }
    const fence = line.match(/^ {0,3}(\x60{3,}|~{3,})/);
    if (fence) {
      const start = ++i;
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[1])) i++;
      el(el(parent, "pre"), "code", lines.slice(start, i).join("\n"));
      block = undefined;
      continue;
    }
    if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      el(parent, "hr");
      block = undefined;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      inline(el(parent, (["h2", "h3", "h4", "h5", "h6", "h6"] as const)[heading[1].length - 1]), heading[2]);
      block = undefined;
      continue;
    }
    if (
      line.includes("|") &&
      lines[i + 1]?.includes("|") &&
      cells(lines[i + 1]).every((v) => /^:?-{2,}:?$/.test(v))
    ) {
      const table = el(el(parent, "div", "", "pl-table"), "table");
      const head = el(el(table, "thead"), "tr");
      for (const c of cells(line)) inline(el(head, "th"), c);
      const body = el(table, "tbody");
      i++;
      while (lines[i + 1]?.includes("|")) {
        const tr = el(body, "tr");
        for (const c of cells(lines[++i])) inline(el(tr, "td"), c);
      }
      block = undefined;
      continue;
    }
    const list = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)/);
    const tag = list ? (list[1] ? "ul" : "ol") : /^>\s?/.test(line) ? "blockquote" : "p";
    if (block?.localName !== tag) {
      block = el(parent, tag);
      if (tag === "ol" && list?.[2]) block.setAttribute("start", list[2]);
    } else if (!list) el(block, "br");
    inline(list ? el(block, "li") : block, list ? list[3] : line.replace(/^>\s?/, ""));
  }
}
