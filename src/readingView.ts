import { button, el, root } from "./ui";
import type { Turn } from "./session";

import { styleReader } from "./commands";
const paths = {
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2",
  chevron: "m6 9 6 6 6-6",
  bolt: "M13 2 4 14h7l-1 8 10-13h-8z",
  pin: "M8 3h8l-1 7 4 4H5l4-4zM12 14v7",
  more: "M4 12h.4m7.4 0h.4m7.4 0h.4",
  plus: "M5 12h14M12 5v14",
  lens: "M10 21H4V3h14v5M8 7h6M8 11h2M20 15.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0M19 19l3 3",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  settings: "M4 7h4m4 0h8M4 17h8m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  expand: "M14 4h6v6m0-6-7 7M4 14v6h6m-6 0 7-7",
  close: "M6 6l12 12M6 18 18 6",
  copy: "M8 8h12v13H8zM15 5V3H4v13h1",
  outline: "M4 5h1m4 0h11M4.5 9v9h3M4.5 12h3M11 12h9m-9 6h7",
  highlight: "m6 13 10-10 5 5-10 10-5-5Zm1 1-3 4h5l1-1m-6 4h16",
  summary: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  page: "M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1v14",
  chart: "M4 3v17h17M8 15v-4m5 4V5m5 10V8",
  limits: "M12 3 2 20h20L12 3Zm0 6v5m0 3v.1",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  send: "M12 20V4m-7 7 7-7 7 7",
  stop: "M6 6h12v12H6z",
  web: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  image: "M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  crop: "M6 3v15h15M3 6h15v15",
};
type Icon = keyof typeof paths;
export function icon(parent: HTMLElement, key: Icon) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = parent.ownerDocument.createElementNS(ns, "svg");
  const path = parent.ownerDocument.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "17");
  svg.setAttribute("height", "17");
  path.setAttribute("d", paths[key]);
  path.setAttribute("fill", key === "stop" ? "currentColor" : "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-linecap", "round");
  svg.append(path);
  parent.append(svg);
}
export function action(parent: HTMLElement, key: Icon, title: string, click: () => void, label = "") {
  const b = button(parent, "", click, "pl-icon");
  b.title = title;
  b.setAttribute("aria-label", title);
  icon(b, key);
  if (label) el(b, "span", label);
  return b;
}

let contextID = 0;
export function contextRing(actions: HTMLElement, panel: HTMLElement, summary: () => string) {
  const ring = button(actions, "", () => expand(details.hidden), "pl-context-ring");
  const ns = "http://www.w3.org/2000/svg";
  const doc = ring.ownerDocument;
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 36 36");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  ring.append(svg);
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  function circle(cls: string) {
    const node = doc.createElementNS(ns, "circle");
    node.setAttribute("class", cls);
    node.setAttribute("cx", "18");
    node.setAttribute("cy", "18");
    node.setAttribute("r", String(radius));
    node.setAttribute("fill", "none");
    node.setAttribute("stroke-width", "2.6");
    svg.append(node);
    return node;
  }
  circle("pl-context-track");
  const arc = circle("pl-context-arc");
  arc.setAttribute("transform", "rotate(-90 18 18)");
  arc.setAttribute("stroke-linecap", "round");
  arc.setAttribute("stroke-dasharray", String(circumference));
  const value = el(ring, "span", "", "pl-context-value");
  const details = el(panel, "section", "", "pl-context-panel");
  details.id = "pl-context-" + ++contextID;
  details.tabIndex = 0;
  details.setAttribute("aria-label", "上下文用量明细");
  ring.setAttribute("aria-controls", details.id);
  const title = el(details, "strong");
  const total = el(details, "div", "", "pl-context-total");
  const rows = (
    [
      ["prompt", "Prompt"],
      ["document", "正文与自动页图"],
      ["history", "历史"],
      ["web", "搜索"],
      ["input", "输入与附图"],
    ] as const
  ).map(([key, name]) => {
    const line = el(details, "div", "", "pl-context-row");
    line.dataset.part = key;
    el(line, "span", name);
    return { key, tokens: el(line, "span"), percent: el(line, "span") };
  });
  const note = el(details, "div", "", "pl-meta");
  const fees = el(details, "div", "", "pl-meta pl-context-fees");
  function expand(open: boolean) {
    details.hidden = !open;
    ring.setAttribute("aria-expanded", String(open));
    if (open) {
      fees.textContent = "用量与费用 · " + summary();
      details.scrollTop = 0;
    }
  }
  expand(false);
  ring.onkeydown = (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) ring.click();
  };
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || details.hidden || e.isComposing) return;
    if (e.target !== ring && e.target !== details) return;
    e.stopPropagation();
    expand(false);
    ring.focus();
  });
  panel.addEventListener("pointerdown", (e) => {
    const target = e.target as Node;
    if (!details.hidden && !details.contains(target) && !ring.contains(target)) expand(false);
  });

  let hadBudget = false;
  function update(budget: Turn["budget"], modelLimit = 32768) {
    if (hadBudget && !budget) expand(false);
    hadBudget = !!budget;
    const limit = budget?.limit ?? modelLimit;
    const used = budget?.used ?? 0;
    const ratio = Math.min(1, Math.max(0, used / limit));
    const pct = ratio > 0 && ratio < 0.01 ? "<1%" : Math.round(ratio * 100) + "%";
    // Keep the stroke independent of the rounded label. A zero-length dash
    // with round caps still paints a dot, so hide the foreground at zero.
    arc.setAttribute("stroke-dashoffset", String(circumference * (1 - ratio)));
    arc.setAttribute("opacity", ratio === 0 ? "0" : "1");
    ring.dataset.level = ratio >= 0.9 ? "critical" : ratio >= 0.75 ? "high" : "normal";
    value.textContent = pct;
    value.classList.toggle("pl-full", pct === "100%");
    const info = "上下文 " + pct + " · 已用 " + used + " / " + limit + " tokens";
    ring.setAttribute("aria-label", info);
    ring.title = info + " · 点击查看";
    title.textContent = budget ? "上次上下文估算" : "上下文估算";
    total.textContent = used + " / " + limit + " tokens · " + pct;
    for (const { key, tokens, percent } of rows) {
      const amount = budget?.[key] ?? 0;
      tokens.textContent = amount + " tokens";
      const share = (100 * amount) / limit;
      percent.textContent = share > 0 && share < 0.1 ? "<0.1%" : Math.round(share * 10) / 10 + "%";
    }
    note.textContent = !budget
      ? "发送后显示实际使用材料的估算值。"
      : budget.compressed
        ? "已压缩历史或截短输入，界面保留完整对话。"
        : "各项占模型窗口的比例，已预留回答空间。";
    if (!details.hidden) fees.textContent = "用量与费用 · " + summary();
  }
  return { update, close: () => expand(false) };
}
export function copyText(value: string, note: HTMLElement) {
  try {
    Zotero.Utilities.Internal.copyTextToClipboard(value);
    note.textContent = "已复制";
  } catch {
    note.textContent = "请选中文字后手动复制。";
  }
}
export function readingRoot(host: HTMLElement, cls: string) {
  const panel = root(host, "pl-reading " + cls);
  el(panel, "style", styles);
  styleReader(panel);
  return panel;
}
const styles = `
.pl-root.pl-reading {
 --blue:#2863d6; --violet:#7552c6; --paper:#fff; --ink:#20293b; --quiet:#627087;
 --pl-amber:#c9650a; --pl-red:#ce3548; --pl-teal:#16857f;
 --line:#e0e5ef; --wash:#f1f5fd; --lilac:#f1edff; --pl-accent:var(--blue);
 font:13px/1.6 system-ui,sans-serif; color:var(--ink);color-scheme:light dark; text-align:start;letter-spacing:normal;
}
@media(prefers-color-scheme:dark){.pl-root.pl-reading {
 --blue:#94baff;--violet:#ccb9ff;--paper:#23252b;--ink:#edf1fa;--quiet:#a9b4cb;
 --pl-amber:#ffb66c; --pl-red:#ff8594; --pl-teal:#5bd3bd;
 --line:#404550;--wash:#2b3445;--lilac:#38314f
}}
.pl-root.pl-reading * {box-sizing:border-box; min-width:0}
.pl-root.pl-reading button {
 appearance:none!important; min-width:0!important; min-height:0!important; margin:0!important; padding:0;
 background:transparent!important; border:0!important; box-shadow:none!important; color:var(--ink)!important;
 font:inherit; line-height:1.4; text-shadow:none; text-transform:none; cursor:pointer; width:auto; height:auto;
 display:inline-flex; align-items:center; justify-content:center; gap:5px; border-radius:8px;
}
.pl-root.pl-reading svg {display:block;flex:none;width:17px!important;height:17px!important;pointer-events:none;color:inherit}
.pl-root.pl-reading svg path {stroke:currentColor!important}
.pl-root.pl-reading button.pl-icon {min-height:29px!important;min-width:29px!important;padding:4px 6px!important;color:var(--quiet)!important;font-size:12px}
.pl-root.pl-reading button:is(:hover:enabled,[aria-pressed=true]) {background:var(--wash)!important;color:var(--blue)!important}
.pl-root.pl-reading button:disabled {opacity:.56;cursor:default}
.pl-root.pl-reading :focus-visible {outline:2px solid var(--blue)!important;outline-offset:-2px}
.pl-root.pl-reading .pl-meta {font-size:11.5px;color:var(--quiet);white-space:pre-wrap;line-height:1.55}
.pl-root.pl-reading .pl-meta:empty {display:none}
.pl-root.pl-reading .pl-head {
 display:flex;align-items:center;gap:3px;padding:9px 10px;border-bottom:1px solid var(--line);
 background:var(--paper);
}
.pl-root.pl-reading .pl-head>svg {color:var(--blue);width:19px!important;height:19px!important}
.pl-root.pl-reading .pl-head>strong {flex:1;margin-inline-start:4px;font-size:14px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pl-root.pl-reading.pl-chat {
 position:relative; display:grid; grid-template-rows:auto minmax(0,1fr) auto; grid-template-columns:minmax(0,1fr);
 width:100%;height:100%; min-height:0; margin:0; background:var(--paper);overflow:hidden;
 container:plchat / size;box-sizing:border-box;
}
.pl-root.pl-reading [hidden]{display:none!important}
.pl-root.pl-reading .pl-tabs {grid-area:1 / 1;display:flex;gap:1px;align-items:center;padding:0 7px;border-bottom:1px solid var(--line)}
.pl-root.pl-reading .pl-tabs .pl-icon[aria-label="更多操作"] svg path {stroke-width:3.1!important}
.pl-root.pl-reading .pl-tablist {display:flex;flex:auto;max-width:220px;margin-inline-end:auto}
.pl-root.pl-reading .pl-tablist button {flex:1;height:43px;position:relative;border-radius:0;color:var(--quiet)!important;font-size:13px;font-weight:500}
.pl-root.pl-reading .pl-tablist button[aria-selected=true]{color:var(--blue)!important;font-weight:650}
.pl-root.pl-reading .pl-tablist button[aria-selected=true]::after{content:"";position:absolute;bottom:-1px;height:2px;border-radius:2px;background:currentColor;inset-inline:19%}
.pl-root.pl-reading .pl-menu{position:absolute;right:8px;top:40px;z-index:5;padding:5px;border:1px solid var(--line);background:var(--paper);box-shadow:0 4px 20px #12203222;border-radius:10px;max-height:75%;overflow:auto}
.pl-root.pl-reading .pl-add{top:auto;right:auto;left:12px;bottom:min(95px,36%)}
.pl-root.pl-reading .pl-menu button.pl-icon{display:flex;justify-content:start;padding:7px 10px!important;width:100%;gap:9px;color:var(--ink)!important}
.pl-root.pl-reading .pl-study {grid-area:2 / 1 / -1 / 2;min-height:0;display:grid;grid-template-rows:minmax(0,1fr) auto;overflow:hidden}
.pl-root.pl-reading .pl-study-scroll{min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:10px 14px;user-select:text}
.pl-root.pl-reading .pl-study-scroll>.pl-row {position:sticky;top:-10px;z-index:1;background:var(--paper)}
.pl-root.pl-reading .pl-study-scroll>.pl-row .pl-meta{flex:1}
.pl-root.pl-reading .pl-study-scroll>.pl-row button{color:var(--blue)!important;padding:5px!important}
.pl-root.pl-reading .pl-study .pl-setup{margin:0 0 10px;border-bottom:1px solid var(--line);padding:0 0 10px}
.pl-root.pl-reading .pl-study summary {font-size:13px;color:var(--ink);font-weight:600;line-height:1.65;white-space:normal}
.pl-root.pl-reading .pl-study .pl-setup .pl-row {margin:10px 0;gap:6px}
.pl-root.pl-reading .pl-study .pl-setup .pl-row select{flex:1.5 1 90px}
.pl-root.pl-reading .pl-study textarea{margin-block:7px!important;resize:vertical;line-height:1.65;font-size:13px}
.pl-root.pl-reading .pl-study button.pl-primary{background:#2863d6!important;color:white!important;padding:7px 14px!important;font-weight:550;font-size:12px;margin-block:8px!important}
.pl-root.pl-reading .pl-study button.pl-primary:hover:enabled{background:#184fb6!important}
.pl-root.pl-reading .pl-study .pl-results>.pl-row .pl-meta{flex:1}
.pl-root.pl-reading .pl-results .pl-section{padding:8px 0;border-top:1px solid var(--line);color:var(--ink);font-size:13px}
.pl-root.pl-reading .pl-results .pl-section .pl-section{border:0;border-inline-start:2px solid var(--line);padding:3px 0 3px 10px}
.pl-root.pl-reading .pl-section .pl-source{margin-block-start:6px!important}
.pl-root.pl-reading .pl-section :is(ul,p){margin:6px 0}
.pl-root.pl-reading .pl-section ul {padding-inline-start:1.3em;list-style:disc}
.pl-root.pl-reading .pl-results .pl-note{padding:7px 0;border-top:1px solid var(--line)}
.pl-root.pl-reading .pl-note strong{padding-inline-start:6px;margin-inline-end:auto;font-size:12px}
.pl-root.pl-reading :is(.pl-note,.pl-note-select) input[type=checkbox]{appearance:auto!important;width:15px;height:15px;accent-color:var(--blue);margin-right:4px!important}
.pl-root.pl-reading .pl-note blockquote{margin:8px 0;white-space:pre-wrap;color:var(--quiet)}
.pl-root.pl-reading .pl-study-actions:not(:empty){display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px 6px;padding:0 10px;border-top:1px solid var(--line);background:var(--paper);max-height:35cqh;overflow:auto}
.pl-root.pl-reading .pl-note-select{display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer}
.pl-root.pl-reading .pl-study-actions button.pl-primary{padding:6px 9px!important;margin:6px 0!important}
.pl-root.pl-reading .pl-flow {grid-area:2 / 1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:16px 14px}
.pl-root.pl-reading .pl-empty {padding:10px 0;max-width:380px;margin:auto}
.pl-root.pl-reading .pl-empty h3 {font:600 15px/1.5 system-ui,sans-serif;color:var(--ink);margin:0 4px 5px}
.pl-root.pl-reading .pl-empty p {font-size:12px;color:var(--quiet);margin:0 4px 15px}
.pl-root.pl-reading button.pl-prompt {display:flex;width:100%;justify-content:flex-start;gap:10px;padding:9px 5px!important;text-align:start;font-weight:500;border-radius:6px}
.pl-root.pl-reading .pl-prompt>span:first-child {display:grid;place-items:center;color:var(--blue);width:20px;height:20px}
.pl-root.pl-reading .pl-markdown hr {height:1px;border:0;margin:13px 0;background:var(--line)}
.pl-root.pl-reading .pl-markdown strong {font-weight:670}
.pl-prompt>svg {margin-inline-start:auto;color:var(--quiet);opacity:.7}
.pl-root.pl-reading .pl-user {white-space:pre-wrap;user-select:text;background:var(--wash);border-radius:13px 13px 3px 13px;
 padding:7px 10px;margin:10px 0 9px auto;width:fit-content;max-width:90%;line-height:1.6}
.pl-root.pl-reading .pl-flow .pl-reading-status{font-size:11px;text-align:end;margin:-4px 0 9px}
.pl-root.pl-reading .pl-flow>article:first-child .pl-user {margin-top:0}
.pl-root.pl-reading article+article {padding-top:6px;border-top:1px solid var(--line);margin-top:10px}
.pl-root.pl-reading .pl-markdown {user-select:text;cursor:text;white-space:normal;line-height:1.76;font-size:13.5px;overflow-wrap:anywhere}
.pl-root.pl-reading .pl-markdown :is(p,blockquote,pre,ol,ul,h2,h3,h4,h5,h6) {margin:9px 0;color:inherit}
.pl-root.pl-reading .pl-markdown :is(h2,h3,h4,h5,h6) {font-weight:650;line-height:1.5;font-size:14.5px}
.pl-root.pl-reading .pl-markdown h2 {font-size:16px}
.pl-root.pl-reading .pl-markdown :is(ol,ul) {padding-inline-start:1.55em;list-style:revert}
.pl-root.pl-reading .pl-markdown li {display:list-item;margin:3px 0}
.pl-root.pl-reading .pl-markdown blockquote {border-left:3px solid var(--blue);padding-left:10px;color:var(--quiet)}
.pl-root.pl-reading .pl-markdown :is(code,pre) {background:var(--wash);border-radius:5px;font:12px/1.6 monospace;padding:2px}
.pl-root.pl-reading .pl-markdown pre,.pl-root.pl-reading .pl-table {overflow:auto;white-space:pre;padding:10px;max-width:100%}
.pl-root.pl-reading table {border-collapse:collapse;font-size:12px}
.pl-root.pl-reading :is(td,th){padding:4px 8px;border:1px solid var(--line);white-space:normal;min-width:5em}
.pl-root.pl-reading th {background:var(--wash)}
.pl-root.pl-reading button.pl-link {color:var(--blue)!important;display:inline;white-space:normal;overflow-wrap:anywhere;text-decoration:underline;text-align:start;font:inherit}
.pl-root.pl-reading button.pl-source {color:var(--blue)!important;background:var(--wash)!important;font-size:11px;padding:4px 7px!important;white-space:normal}
.pl-root.pl-reading details {margin:5px 0;padding:0;border:0;color:var(--quiet);font-size:11.5px}
.pl-root.pl-reading summary {font-weight:500;cursor:pointer}
.pl-root.pl-reading .pl-bottom {overflow:auto;scrollbar-width:thin;grid-area:3 / 1;max-height:min(66cqh,calc(100cqh - 46px));padding:4px 10px 10px;border:none}
.pl-root.pl-reading .pl-composer {border:1px solid var(--line);border-radius:12px;background:var(--paper);box-shadow:0 1px 5px #1535640c;padding:6px}
.pl-root.pl-reading .pl-composer:focus-within {border-color:var(--blue)}
.pl-root.pl-reading :is(textarea,input,select) {font:12px/1.5 system-ui,sans-serif;min-width:0!important;min-height:0!important;
 margin:0!important; color:var(--ink)!important;background:var(--wash)!important;box-shadow:none!important; border:0!important;
 text-overflow:ellipsis; padding:5px 6px!important; border-radius:8px; max-width:100%; user-select:text}
.pl-root.pl-reading .pl-composer textarea {display:block;width:100%;font-size:13px;line-height:1.6;background:transparent!important;
 outline:0!important;resize:none;min-height:45px!important;max-height: min(130px,18vh);overflow:auto}
.pl-root.pl-reading .pl-actions {display:flex;gap:3px;align-items:center;flex-wrap:wrap}
.pl-root.pl-reading .pl-controls {display:grid;align-items:center;gap:4px;grid-template-columns:minmax(0,1fr) minmax(72px,26%) 34px;margin-top:2px}
.pl-root.pl-reading .pl-composer select{font-size:11.5px;background:transparent!important;padding:2px 3px!important;cursor:pointer;color:var(--quiet)!important}
.pl-root.pl-reading .pl-composer select:hover{color:var(--blue)!important;background:var(--wash)!important}
.pl-root.pl-reading .pl-actions .pl-scope {width:102px;margin-inline-start:auto!important;color:var(--blue)!important}
@container plchat (min-width:415px){
 .pl-root.pl-reading .pl-composer{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:3px}
 .pl-root.pl-reading .pl-composer>:is(.pl-files,textarea,input){grid-column:1/-1}
 .pl-root.pl-reading .pl-actions .pl-scope{width:87px}
 .pl-root.pl-reading .pl-controls{grid-template-columns:minmax(0,1fr) 68px 34px}
}
.pl-root.pl-reading .pl-controls :is(input,select){width:100%;height:29px}
.pl-root.pl-reading .pl-controls button.pl-send {width:34px!important;height:34px!important;background:#2863d6!important;color:#fff!important;border-radius:50%!important;opacity:1}
.pl-root.pl-reading .pl-controls button.pl-send:hover {background:#194dad!important}
.pl-root.pl-reading .pl-controls button.pl-send svg {width:20px!important;height:20px!important}
.pl-root.pl-reading .pl-controls button.pl-send svg path {stroke:#fff!important;stroke-width:2.2}
.pl-root.pl-reading .pl-controls button.pl-send[aria-label="停止"] svg path {fill:#fff!important}
.pl-root.pl-reading .pl-bottom>.pl-meta:not(:empty) {padding:3px 4px 6px}
.pl-root.pl-reading .pl-files {max-height:104px;overflow:auto;scrollbar-width:thin}
.pl-root.pl-reading .pl-file {display:flex;align-items:center;gap:5px;background:var(--wash);border-radius:10px;padding:4px;margin:4px 0}
.pl-root.pl-reading .pl-file span {flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pl-root.pl-reading .pl-thumb {height:34px;max-width:48px;object-fit:contain;cursor:zoom-in}
.pl-root.pl-reading button.pl-context-ring {
 --pl-ring-color:var(--blue); display:grid;place-items:center;flex:0 0 36px;
 width:36px!important;height:36px!important;padding:0!important;border-radius:50%!important
}
.pl-root.pl-reading .pl-context-ring[data-level=high] {--pl-ring-color:var(--pl-amber)}
.pl-root.pl-reading .pl-context-ring[data-level=critical] {--pl-ring-color:var(--pl-red)}
.pl-root.pl-reading button.pl-context-ring[aria-expanded=true] {background:var(--wash)!important}
.pl-root.pl-reading button.pl-context-ring:focus-visible {outline-offset:1px}
.pl-root.pl-reading .pl-context-ring svg {grid-area:1 / 1;width:36px!important;height:36px!important}
.pl-root.pl-reading .pl-context-ring circle {fill:none!important}
.pl-root.pl-reading .pl-context-track {stroke:var(--line)!important}
.pl-root.pl-reading .pl-context-arc {stroke:var(--pl-ring-color)!important}
.pl-root.pl-reading .pl-context-value {
 grid-area:1 / 1;pointer-events:none;font:650 10px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;
 color:var(--ink);letter-spacing:-.3px;white-space:nowrap
}
.pl-root.pl-reading .pl-context-value.pl-full {font-size:9px}
.pl-root.pl-reading .pl-context-panel {
 grid-area:2 / 1;align-self:end;z-index:2;margin:6px 10px;max-height:calc(100% - 12px);min-height:0;
 overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:12px;border:1px solid var(--line);
 border-radius:14px;background:var(--paper);box-shadow:0 6px 22px #17285026;
 font-variant-numeric:tabular-nums;font-size:12px;user-select:text
}
.pl-root.pl-reading .pl-context-total {margin:2px 0 8px;color:var(--blue);font-weight:600}
.pl-root.pl-reading .pl-context-row {
 display:grid;grid-template-columns:minmax(0,1fr) max-content 42px;gap:6px;align-items:center;
 padding:3px 0;text-align:end;font-size:11.5px
}
.pl-root.pl-reading .pl-context-row[data-part=prompt] {--dot:var(--violet)}
.pl-root.pl-reading .pl-context-row[data-part=document] {--dot:var(--blue)}
.pl-root.pl-reading .pl-context-row[data-part=history] {--dot:var(--pl-teal)}
.pl-root.pl-reading .pl-context-row[data-part=web] {--dot:var(--pl-amber)}
.pl-root.pl-reading .pl-context-row[data-part=input] {--dot:var(--pl-red)}
.pl-root.pl-reading .pl-context-row span:first-child {display:flex;align-items:center;gap:6px;text-align:start}
.pl-root.pl-reading .pl-context-row span:first-child::before {
 content:"";flex:none;width:7px;height:7px;border-radius:50%;background:var(--dot)
}
.pl-root.pl-reading .pl-context-row span:last-child {color:var(--quiet)}
.pl-root.pl-reading .pl-context-panel .pl-meta {margin-top:8px}
.pl-root.pl-reading .pl-context-fees {padding-top:8px;border-top:1px solid var(--line)}
.pl-root.pl-reading .pl-query {max-height:75px;overflow:auto;white-space:pre-wrap;user-select:text;color:var(--blue)}
.pl-root.pl-reading.pl-tools, .pl-root.pl-reading.pl-tools button {-moz-window-dragging:no-drag!important}
.pl-root.pl-reading.pl-tools {display:inline-flex;align-items:center;gap:2px;white-space:nowrap;vertical-align:middle}
.pl-root.pl-reading.pl-tools.pl-launcher {display:flex;gap:5px;flex-wrap:wrap}
.pl-root.pl-reading.pl-tools button {background:var(--wash)!important;color:var(--blue)!important;font-size:12px!important;padding:4px 7px!important;line-height:1.5!important;border-radius:8px!important}
.pl-root.pl-reading.pl-tools button:hover {background:#2863d6!important;color:#fff!important}
.pl-root.pl-reading.pl-floating {position:fixed;z-index:2147483640;top:min(60px,8vh);right:min(20px,3vw);width:min(475px,94vw);
 border:1px solid var(--line);background:var(--paper);border-radius:17px;overflow:hidden;box-shadow:0 12px 45px #15254134}
.pl-root.pl-reading.pl-answer {display:flex;flex-direction:column;max-height:84vh;width:min(500px,94vw)}
.pl-root.pl-reading.pl-answer .pl-result {flex:1 1 auto;min-height:0;overflow:auto;padding:12px 17px;overscroll-behavior:contain;overflow-wrap:anywhere;line-height:1.65;overflow-anchor:none}
.pl-root.pl-reading.pl-answer .pl-thinking {padding:10px 16px;min-height:0;overflow:auto;color:var(--quiet);font-size:12px}
.pl-root.pl-reading .pl-thinking-head {display:flex;align-items:center;justify-content:space-between;gap:8px}
.pl-root.pl-reading .pl-thinking-head button {color:var(--blue)!important;background:var(--wash)!important;padding:5px 9px!important}
.pl-root.pl-reading .pl-thinking-text {max-height:min(18vh,7.5em);overflow:auto;overscroll-behavior:contain;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;padding-inline-start:9px;border-inline-start:2px solid var(--line);margin-top:7px;user-select:none}
.pl-root.pl-reading.pl-answer .pl-waiting {color:var(--quiet);font-size:13px;padding-block:6px}
.pl-root.pl-reading.pl-answer .pl-foot {padding:8px 14px;border-top:1px solid var(--line);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pl-root.pl-reading .pl-foot .pl-meta {flex:1 1 120px}
.pl-root.pl-reading .pl-foot button {padding:6px 9px!important;color:var(--blue)!important;background:var(--wash)!important}

/* Shared reader surfaces. Keep the host's paper and text colours in both themes. */
.pl-root.pl-reading {
 --paper:var(--material-sidepane,Canvas);--ink:var(--fill-primary,CanvasText);
 --blue:var(--accent-blue,var(--pl-accent-base,#2267ce));--quiet:var(--fill-secondary,color-mix(in srgb,var(--ink) 72%,var(--paper)));
 --line:var(--color-border,color-mix(in srgb,var(--ink) 14%,var(--paper)));
 --wash:color-mix(in srgb,var(--blue) 7%,var(--paper));
 --soft:color-mix(in srgb,var(--ink) 4%,var(--paper));--pad:14px;
}
@media(prefers-color-scheme:dark){.pl-root.pl-reading{--pl-accent-base:#96bdff}}
.pl-root.pl-reading.pl-compact{--pad:8px}
.pl-root.pl-reading .pl-chat-header{grid-area:1/1}
.pl-root.pl-reading .pl-tablist button{height:37px}
.pl-root.pl-reading .pl-threads {display:flex;align-items:center;gap:4px;padding:3px 8px;border-bottom:1px solid var(--line)}
.pl-root.pl-reading .pl-threads button:first-child{flex:1;justify-content:start;text-align:start;gap:8px}
.pl-root.pl-reading .pl-threads button:first-child span{max-width:calc(100% - 49px);overflow:hidden;text-overflow:ellipsis;font-weight:550;color:var(--ink)}
.pl-root.pl-reading .pl-threads button:first-child svg:last-child{width:13px!important}
.pl-root.pl-reading .pl-tabs,.pl-root.pl-reading .pl-threads,.pl-root.pl-reading .pl-head{background:var(--paper)}
.pl-root.pl-reading .pl-menu{border-radius:8px;max-width:calc(100% - 16px);box-shadow:0 4px 18px #101b3020}
.pl-root.pl-reading :is(.pl-history,.pl-palette){inset-inline:8px;max-height:62cqh;padding:8px}
.pl-root.pl-reading .pl-history {top:70px}
.pl-root.pl-reading .pl-palette{top:auto;bottom:min(124px,34cqh)}
.pl-root.pl-reading :is(.pl-history,.pl-palette) input{width:100%;padding:8px!important}
.pl-root.pl-reading .pl-thread{border-bottom:1px solid var(--line);padding-block:5px}
.pl-root.pl-reading .pl-thread>button:first-child{display:block;text-align:left;overflow:hidden;text-overflow:ellipsis;width:100%;padding:5px 7px!important;font-weight:600}
.pl-root.pl-reading .pl-thread .pl-meta{margin-inline-end:auto}
.pl-root.pl-reading .pl-history .pl-row{margin:0;gap:3px}
.pl-root.pl-reading :is(.pl-history,.pl-palette,.pl-more-actions,.pl-message-actions,.pl-proof) button{padding:5px!important;font-size:12px;color:var(--quiet)!important}
.pl-root.pl-reading .pl-palette>div button{display:flex;width:100%;gap:4px;justify-content:space-between;text-align:start;padding:7px 9px!important;white-space:normal}
.pl-root.pl-reading .pl-palette button[aria-current=true]{color:var(--blue)!important;background:var(--wash)!important}
.pl-root.pl-reading .pl-palette small{flex:none;opacity:.85}
.pl-root.pl-reading .pl-palette>button{color:var(--blue)!important;border-top:1px solid var(--line)!important;width:100%;margin-top:6px!important}
.pl-root.pl-reading .pl-kicker{font-size:11.5px;color:var(--quiet);margin:14px 4px 6px;font-variant-numeric:tabular-nums}
.pl-root.pl-reading .pl-empty{padding:0;max-width:460px}
.pl-root.pl-reading .pl-empty h3{font-size:16px;line-height:1.42;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.pl-root.pl-reading .pl-empty p{line-height:1.6;margin:8px 4px 16px}
.pl-root.pl-reading .pl-empty .pl-prompt{padding:10px 6px!important;border-radius:6px;white-space:normal}
.pl-root.pl-reading .pl-prompt>span:nth-child(2){overflow-wrap:anywhere}
.pl-root.pl-reading .pl-prompt>span:first-child{background:var(--wash);border-radius:6px;flex:none;width:27px;height:27px}
.pl-root.pl-reading .pl-empty :is(.pl-all-prompts,.pl-recent){display:block;width:100%;text-align:start;padding:7px!important;overflow:hidden;text-overflow:ellipsis;font-size:12px}
.pl-root.pl-reading .pl-empty .pl-all-prompts{color:var(--blue)!important;padding:9px 6px!important;border-bottom:1px solid var(--line)!important;border-radius:0}
.pl-root.pl-reading .pl-flow{padding:var(--pad);overflow-anchor:none;overflow-wrap:anywhere}
.pl-root.pl-reading .pl-markdown,.pl-root.pl-reading .pl-pending>.pl-text,.pl-root.pl-reading .pl-study :is(p,li,blockquote),.pl-root.pl-reading.pl-answer .pl-result{font-size:var(--pl-body,14px);line-height:var(--pl-leading,1.65)}
.pl-root.pl-reading .pl-markdown :is(h2,h3,h4,h5,h6){font-size:1.08em;line-height:1.45;margin:1em 0 .4em}
.pl-root.pl-reading .pl-markdown h2{font-size:1.18em}
.pl-root.pl-reading .pl-markdown table{font-size:.92em;width:100%}
.pl-root.pl-reading .pl-markdown td,.pl-root.pl-reading .pl-markdown th{min-width:6.5em;vertical-align:top}
.pl-root.pl-reading .pl-markdown pre{background:var(--soft)}
.pl-root.pl-reading .pl-copy-code{display:block;position:sticky;left:0;color:var(--blue)!important;margin-bottom:6px!important}
.pl-root.pl-reading .pl-user,.pl-root.pl-reading .pl-long-question{background:var(--soft);padding:10px 12px;border-radius:6px;line-height:1.55;font-size:var(--pl-body,14px);margin:0 0 10px}
.pl-root.pl-reading .pl-user{max-height:35cqh;overflow:auto}
.pl-root.pl-reading .pl-long-question .pl-user{margin:0;padding:8px 0}
.pl-root.pl-reading article+article{padding-top:var(--pad);margin-top:var(--pad)}
.pl-root.pl-reading .pl-message-actions{gap:2px;margin-top:8px;align-items:center}
.pl-root.pl-reading .pl-message-actions>details{margin-left:auto;max-width:100%;font-variant-numeric:tabular-nums}
.pl-root.pl-reading .pl-message-actions>details[open]{flex-basis:100%}
.pl-root.pl-reading .pl-message-actions button.pl-icon{gap:4px;min-width:24px!important}
.pl-root.pl-reading .pl-message-actions svg{width:14px!important;height:14px!important}
.pl-root.pl-reading .pl-more-actions{display:flex;flex-wrap:wrap;gap:4px;padding:4px;background:var(--soft);border-radius:6px}
.pl-root.pl-reading .pl-proof blockquote{margin:6px 0;padding-left:9px;border-left:2px solid var(--line);font-size:13px;user-select:text}
.pl-root.pl-reading .pl-caution {color:var(--pl-amber);padding:3px 10px}
.pl-root.pl-reading .pl-tail{grid-area:2/1;align-self:end;justify-self:center;z-index:2;padding:5px 12px!important;font-size:12px;border-radius:20px;background:var(--paper)!important;color:var(--blue)!important;border:1px solid var(--line)!important;margin:6px!important}
.pl-root.pl-reading .pl-composer{box-shadow:none;border-radius:10px}
.pl-root.pl-reading .pl-composer textarea{max-height:35cqh}
.pl-root.pl-reading .pl-actions{flex-wrap:nowrap}
.pl-root.pl-reading .pl-actions .pl-scope{min-width:0;width:96px}
.pl-root.pl-reading .pl-actions button.pl-icon{padding-inline:4px!important}
.pl-root.pl-reading .pl-bottom{max-height:min(58cqh,calc(100cqh - 90px))}
.pl-root.pl-reading .pl-files{max-height:16cqh}
.pl-root.pl-reading .pl-bottom .pl-meta{overflow-wrap:anywhere}
.pl-root.pl-reading .pl-study-scroll>.pl-row{flex-wrap:wrap}
.pl-root.pl-reading .pl-study-scroll{padding-inline:var(--pad)}
.pl-root.pl-reading .pl-results>.pl-row{margin-bottom:8px}
.pl-root.pl-reading .pl-results>.pl-row>.pl-meta{flex-basis:100%}
.pl-root.pl-reading .pl-study-actions{background:var(--paper)}
.pl-root.pl-reading .pl-study .pl-section>summary{font-size:var(--pl-body,14px)}
.pl-root.pl-reading.pl-floating{border-radius:10px;box-shadow:0 5px 24px #131c3024;resize:both;min-width:min(280px,94vw);max-width:96vw}
.pl-root.pl-reading.pl-floating .pl-head{padding:6px 10px;cursor:move}
.pl-root.pl-reading .pl-original{white-space:pre-wrap;user-select:text;overflow:auto;max-height:24vh;overflow-wrap:anywhere;padding:12px 16px;background:var(--soft);border-bottom:1px solid var(--line);font-size:var(--pl-body,14px);line-height:var(--pl-leading)}
.pl-root.pl-reading.pl-compact .pl-markdown :is(p,blockquote,pre,ol,ul){margin:4px 0}
.pl-root.pl-reading.pl-compact .pl-empty .pl-prompt{padding:5px!important}
.pl-root.pl-reading.pl-compact .pl-user{padding:6px 8px}
@container plchat (max-width:340px){
 .pl-root.pl-reading .pl-message-actions button:has(span) svg{display:none}
 .pl-root.pl-reading .pl-message-actions button{font-size:11.5px}
 .pl-root.pl-reading .pl-actions .pl-scope{width:86px}
 .pl-root.pl-reading .pl-head{font-size:12px}
}
@container plchat (min-width:415px) and (max-width:490px){
 .pl-root.pl-reading .pl-composer{display:block}
}
@container plchat (max-height:430px){
 .pl-root.pl-reading .pl-threads{padding:0 6px}
 .pl-root.pl-reading .pl-tablist button{height:30px}
 .pl-root.pl-reading .pl-actions button.pl-icon{min-height:24px!important}
 .pl-root.pl-reading .pl-composer textarea{min-height:32px!important}
}

@container plchat (max-width:300px){
 .pl-root.pl-reading .pl-flow {padding:11px 9px}
 .pl-root.pl-reading .pl-bottom {padding:3px 6px 7px}
 .pl-root.pl-reading .pl-composer {padding:6px}
 .pl-root.pl-reading .pl-head {padding:7px}
 .pl-root.pl-reading .pl-actions {gap:1px}
 .pl-root.pl-reading .pl-tabs {padding-inline:3px}
 .pl-root.pl-reading .pl-study-scroll {padding-inline:9px}
 .pl-root.pl-reading .pl-context-panel {margin-inline:6px;padding:10px}
 .pl-root.pl-reading .pl-context-row {gap:4px;font-size:11px}
}
`;
