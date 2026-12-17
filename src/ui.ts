import { Notice } from "./config";
export function el<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = "", cls = "") {
  const node = parent.ownerDocument.createElementNS(
    "http://www.w3.org/1999/xhtml",
    tag,
  ) as HTMLElementTagNameMap[K];
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}
export const row = (parent: HTMLElement) => el(parent, "div", "", "pl-row");
export function button(parent: HTMLElement, label: string, click: () => void, cls = "") {
  const b = el(parent, "button", label, cls);
  b.type = "button";
  b.title = label;
  b.onclick = click;
  return b;
}
export function input(parent: HTMLElement, placeholder: string, value = "", type = "text") {
  const control = el(parent, "input");
  control.setAttribute("aria-label", placeholder);
  control.type = type;
  control.placeholder = placeholder;
  control.value = value;
  return control;
}
export function option(select: HTMLSelectElement, label: string, value: string) {
  el(select, "option", label).value = value;
}
export function status(parent: HTMLElement) {
  const node = el(parent, "div", "", "pl-meta");
  node.setAttribute("role", "status");
  return node;
}
export function imeGuard(target: HTMLElement, action: (e: KeyboardEvent) => void) {
  let composing = false,
    lock = 0;
  target.addEventListener("compositionstart", () => {
    composing = true;
  });
  target.addEventListener("compositionend", () => {
    composing = false;
    lock = Date.now() + 50;
  });
  target.addEventListener("keydown", (e) => {
    if (e.isComposing || composing || e.keyCode === 229 || Date.now() < lock) return;
    action(e);
  });
}
export function root(parent: HTMLElement, cls = "") {
  const panel = el(parent, "div", "", "pl-root " + cls);
  el(panel, "style", styles);
  return panel;
}
export function overlay(doc: Document, label: string) {
  if (!doc.documentElement) throw new Notice("窗口已关闭。");
  const outer = root(doc.documentElement, "pl-overlay");
  const box = el(outer, "section", "", "pl-box");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", label);
  box.setAttribute("aria-modal", "true");
  el(box, "strong", label);
  return { outer, box };
}
const styles = `
.pl-root {
  --pl-border:var(--color-border, color-mix(in srgb, currentColor 18%,transparent));
  --pl-accent:var(--accent-blue,#0969da);
  --pl-danger:#bf2635;
  --pl-subtle:color-mix(in srgb,var(--pl-accent) 10%,transparent);
  --pl-main:var(--material-background, Canvas);
  color:var(--fill-primary,CanvasText); font:13px/1.55 system-ui,sans-serif;
  text-align:start; min-width:0; overflow-wrap:anywhere;
}
@media(prefers-color-scheme:dark){.pl-root {--pl-accent:var(--accent-blue,#5aa3ff);--pl-danger:#ff756d}}
.pl-root :is(button,select,input,textarea) {
  font:12px/1.4 system-ui,sans-serif; border-radius:5px; color:inherit; box-shadow:none;
  background-color:transparent; border:1px solid var(--pl-border);
  padding:4px 6px; min-width:0; min-height:26px; max-width:100%; margin:0; box-sizing:border-box;
}
.pl-root button {appearance:none!important; background-image:none!important;text-shadow:none!important;cursor:pointer; white-space:nowrap; flex:none}
.pl-root button:hover:not(:disabled) { background-color:var(--pl-subtle); color:var(--pl-accent) }
.pl-root.pl-root button.pl-primary {background:#2863d6!important;color:#fff!important;border-color:transparent!important}
.pl-root.pl-root button.pl-primary:hover:not(:disabled) {background:#194dad!important;color:#fff!important}
.pl-root button:disabled {opacity:.5;cursor:default}
.pl-root :focus-visible {outline:2px solid var(--pl-accent);outline-offset:-1px}
.pl-root .pl-row {display:flex; align-items:center; flex-wrap:wrap; gap:4px; margin:4px 0}
.pl-root .pl-row :is(select,input:not([type=checkbox])) {flex:1 1 60px}
.pl-root .pl-meta {color:var(--fill-secondary,currentColor); font-size:11px; line-height:1.45; font-variant-numeric:tabular-nums; white-space:pre-wrap}
.pl-root .pl-error {color:var(--pl-danger); border-left:2px solid; padding-left:6px}
.pl-root .pl-text {white-space:pre-wrap; user-select:text; cursor:text}
.pl-root .pl-user {background:var(--pl-subtle); padding:6px 8px; margin-block:10px 6px}
.pl-root .pl-source {border:none; background:var(--pl-subtle); color:var(--pl-accent); border-radius:20px; font-size:11px}
.pl-root textarea {width:100%; min-height:44px;max-height:140px;resize:none;font-size:13px;display:block}
.pl-root .pl-thumb {max-width:46px;height:44px; object-fit:contain;cursor:zoom-in;border:1px solid var(--pl-border)}
.pl-root.pl-overlay {position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgb(0 0 0 / .32)}
.pl-root .pl-box {background:Canvas;color:CanvasText; width:min(680px,90vw);padding:16px;border-radius:8px;
 max-height:90vh;overflow:auto;box-sizing:border-box;box-shadow:0 5px 20px rgb(0 0 0 / .2)}
.pl-root .pl-expanded {overflow-wrap:anywhere;user-select:text;font:15px/1.75 system-ui,sans-serif}
.pl-root .pl-expanded :is(pre,.pl-table){overflow:auto}
.pl-root .pl-expanded table{border-collapse:collapse}
.pl-root .pl-expanded :is(th,td){padding:6px;border:1px solid var(--pl-border);min-width:6em}
.pl-root .pl-notebook {display:grid;gap:12px}
.pl-root .pl-notebook textarea {height:44vh;max-height:54vh;resize:vertical;line-height:1.65;padding:10px;user-select:text}
.pl-root .pl-notebook>input {width:100%;font-size:14px;padding:8px;user-select:text}
.pl-root .pl-notebook .pl-row{justify-content:flex-end}
.pl-root .pl-notebook .pl-row button:first-child{margin-right:auto}
.pl-root .pl-notebook input[type=checkbox]{min-height:0;vertical-align:middle}
.pl-root .pl-form {display:grid;grid-template-columns:minmax(76px,auto) minmax(0,1fr);gap:8px;align-items:center;margin-block:12px}
.pl-root details {margin-block:8px;border-top:1px solid var(--pl-border);padding:8px 0}
.pl-root summary {cursor:pointer;font-weight:600}
.pl-root [hidden] {display:none!important}
`;
