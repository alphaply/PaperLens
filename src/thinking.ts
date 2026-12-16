import { button, el } from "./ui";
import type { ThinkingDisplay } from "./translation";

const limit = 2048;

// The temporary selection display owns its buffer. It never shares a text node,
// a copy handler or a Markdown renderer with the answer.
export function thinkingPreview(body: HTMLElement, mode: ThinkingDisplay, started: number) {
  const panel = el(body.parentElement!, "div", "", "pl-thinking");
  body.before(panel);
  panel.tabIndex = -1;
  panel.hidden = true;
  const header = el(panel, "div", "", "pl-thinking-head");
  const status = el(header, "span");
  status.setAttribute("role", "status");
  let expanded = mode === "expanded";
  const toggle = button(header, "", () => {
    expanded = !expanded;
    render();
  });
  toggle.hidden = mode === "status";
  const content = el(panel, "div", "", "pl-thinking-text");
  content.tabIndex = 0;
  content.setAttribute("aria-label", "临时思考片段");
  let active = false,
    cleared = false,
    buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    if (active) status.textContent = "思考中 · " + Math.floor((Date.now() - started) / 1000) + " 秒";
    return active;
  }
  function render() {
    clearTimeout(timer);
    timer = undefined;
    if (!active) return;
    toggle.textContent = expanded ? "收起" : "临时查看";
    toggle.setAttribute("aria-expanded", String(expanded));
    const tail = content.hidden || content.scrollHeight - content.clientHeight - content.scrollTop < 16;
    content.hidden = !expanded;
    content.textContent = expanded ? buffer : "";
    if (expanded && tail) content.scrollTop = content.scrollHeight;
  }
  function push(delta: string) {
    if (cleared || !delta) return;
    if (mode !== "status") buffer = (buffer + delta.slice(-limit)).slice(-limit);
    if (!active) {
      active = true;
      panel.hidden = false;
      if (body.ownerDocument.activeElement === body) panel.focus({ preventScroll: true });
      body.hidden = true;
      tick();
      render();
    } else if (expanded && timer === undefined) timer = setTimeout(render, 60);
  }
  function clear() {
    if (cleared) return;
    cleared = true;
    active = false;
    clearTimeout(timer);
    buffer = "";
    content.textContent = "";
    toggle.onclick = null;
    body.hidden = false;
    if (panel.contains(body.ownerDocument.activeElement)) body.focus({ preventScroll: true });
    panel.remove();
  }
  return { push, tick, clear };
}
