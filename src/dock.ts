import { el } from "./ui";
const WIDTH = "extensions.paperlens.reader.width";
const baseWidth = 332;
export function dockWidth(available: number, desired: number) {
  const minPDF = Math.min(420, Math.max(300, Math.floor(available * 0.51)));
  const max = Math.max(260, Math.min(640, Math.floor(available - minPDF - 6)));
  return { width: Math.round(Math.max(260, Math.min(max, desired))), max };
}

// Only decorate the browser's parent while the dock is visible. Moving a XUL
// browser, even within the same window, can destroy its content docshell.
export function attachDock(frame: HTMLElement, reader: ReaderHost, onDestroy: () => void) {
  const container = frame.parentElement!;
  const doc = frame.ownerDocument;
  const win = doc.defaultView!;
  const splitter = el(container, "div", "", "pl-splitter");
  const host = el(container, "aside", "", "pl-dock");
  host.setAttribute("aria-label", "纸镜阅读助手");
  el(
    host,
    "style",
    `
    [data-pl-docked] {display:flex!important;flex-flow:row nowrap!important;align-items:stretch!important;min-width:0!important;min-height:0!important}
    [data-pl-docked]>[data-pl-pdf] {flex:1 1 0%!important;min-width:0!important;min-height:0!important;width:auto!important;height:auto!important;align-self:stretch!important}
    [data-pl-docked]:has(>.pl-splitter[data-drag])>[data-pl-pdf]{pointer-events:none!important}
    [data-pl-docked]>.pl-dock {display:flex;flex:none;align-self:stretch;min-height:0;min-width:0;overflow:hidden;box-sizing:border-box;padding-bottom:var(--pl-reserved,0px)}
    .pl-dock[hidden],.pl-splitter[hidden] {display:none!important}
    .pl-splitter {flex:0 0 6px;cursor:col-resize;touch-action:none;user-select:none;position:relative;-moz-window-dragging:no-drag}
    .pl-splitter::before {content:"";position:absolute;inset:0 2px 0 3px;background:color-mix(in srgb,CanvasText 15%,transparent)}
    .pl-splitter:is(:hover,:focus-visible,[data-drag])::before {inset:0 1px;background:#4278de}
    [data-pl-docked=stack] {flex-direction:column!important}
    [data-pl-docked=stack]>.pl-dock {width:100%!important;flex:0 1 53%;max-height:520px}
    [data-pl-docked=stack]>.pl-splitter {cursor:default;flex-basis:1px;background:color-mix(in srgb,CanvasText 16%,transparent)}
  `,
  );
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-orientation", "vertical");
  splitter.setAttribute("aria-label", "调整纸镜宽度");
  splitter.title = "拖动或按左右键调整宽度 · 双击恢复默认";
  splitter.tabIndex = 0;
  const stored = Number(Zotero.Prefs.get(WIDTH, true));
  let preferred = stored >= 260 && stored <= 640 ? stored : baseWidth;
  let wide = false,
    open = true,
    dead = false,
    stack = false,
    width = preferred;
  let drag: { id: number; x: number; start: number; previous: number } | undefined;
  const rtl = () => win.getComputedStyle?.(container).direction === "rtl";
  function availableWidth() {
    const size = container.clientWidth || container.getBoundingClientRect().width || win.innerWidth || 900;
    // The built-in thumbnails live inside the browser, so reserve their space too.
    const state = reader._internalReader?._state;
    return size - (state?.sidebarOpen ? Math.max(0, Number(state.sidebarWidth) || 0) : 0);
  }
  function layout() {
    if (dead || !open) return;
    const size = availableWidth();
    stack = size < 566;
    container.setAttribute("data-pl-docked", stack ? "stack" : "side");
    const dims = dockWidth(size, wide ? Math.max(preferred + 100, 510) : preferred);
    width = dims.width;
    host.style.width = width + "px";
    splitter.tabIndex = stack ? -1 : 0;
    splitter.setAttribute("aria-hidden", String(stack));
    splitter.setAttribute("aria-valuemin", "260");
    splitter.setAttribute("aria-valuemax", String(dims.max));
    splitter.setAttribute("aria-valuenow", String(width));
    host.toggleAttribute("data-wide", wide);
    const button = host.querySelector<HTMLButtonElement>(
      '.pl-tabs button[aria-label="展开侧栏"],.pl-tabs button[aria-label="还原侧栏"]',
    );
    if (button) {
      button.title = wide ? "还原侧栏" : "展开侧栏";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(wide));
      button.disabled = stack || dims.max <= preferred;
    }
  }
  const persist = () => {
    try {
      Zotero.Prefs.set(WIDTH, preferred, true);
    } catch {
      /* Resizing remains usable without prefs. */
    }
  };
  function adjust(n: number, save = true) {
    wide = false;
    preferred = dockWidth(availableWidth(), n).width;
    layout();
    if (save) persist();
  }
  splitter.onpointerdown = (e) => {
    if (e.button !== 0 || stack || drag) return;
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, start: width, previous: preferred };
    splitter.setAttribute("data-drag", "");
  };
  splitter.onpointermove = (e) => {
    if (drag?.id === e.pointerId) adjust(drag.start + (drag.x - e.clientX) * (rtl() ? -1 : 1), false);
  };
  function end(cancel: boolean) {
    if (!drag) return;
    const { id, previous } = drag;
    drag = undefined;
    splitter.removeAttribute("data-drag");
    if (splitter.hasPointerCapture?.(id)) splitter.releasePointerCapture(id);
    if (cancel) {
      preferred = previous;
      layout();
    } else persist();
  }
  splitter.onpointerup = () => end(false);
  splitter.onpointercancel = splitter.onlostpointercapture = () => end(true);
  splitter.ondblclick = () => {
    wide = false;
    preferred = baseWidth;
    layout();
    persist();
  };
  splitter.onkeydown = (e) => {
    if (stack || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    adjust(width + (e.key === "ArrowLeft" ? 16 : -16) * (rtl() ? -1 : 1));
  };
  const reserve = (height: number) =>
    host.style.setProperty("--pl-reserved", Math.max(0, height || 0) + "px");
  const bottom = (e: Event) => reserve((e as CustomEvent).detail?.height);
  reserve(reader._bottomPlaceholderHeight ?? 0);
  container.addEventListener("tab-bottom-placeholder-resize", bottom);
  const resize = win.ResizeObserver ? new win.ResizeObserver(layout) : undefined;
  resize?.observe(container);
  win.addEventListener("resize", layout);
  const watch = win.MutationObserver
    ? new win.MutationObserver(() => {
        if (
          !frame.isConnected ||
          frame.parentElement !== container ||
          !host.isConnected ||
          !splitter.isConnected
        )
          destroy();
      })
    : undefined;
  watch?.observe(container, { childList: true });
  if (container.parentElement) watch?.observe(container.parentElement, { childList: true });
  const child = reader._iframeWindow;
  const thumbnails = win.MutationObserver ? new win.MutationObserver(layout) : undefined;
  try {
    if (child?.document?.body) {
      thumbnails?.observe(child.document.body, { attributes: true, attributeFilter: ["class"] });
      thumbnails?.observe(child.document.documentElement, { attributes: true, attributeFilter: ["style"] });
    }
  } catch {
    /* The inner reader may already be unloading. */
  }
  win.addEventListener("unload", destroy, { once: true });
  child?.addEventListener("unload", destroy, { once: true });
  function show(yes: boolean) {
    if (dead) return;
    end(true);
    open = yes;
    host.hidden = splitter.hidden = !yes;
    frame.toggleAttribute("data-pl-pdf", yes);
    if (yes) layout();
    else container.removeAttribute("data-pl-docked");
  }
  function destroy() {
    if (dead) return;
    show(false);
    dead = true;
    watch?.disconnect();
    resize?.disconnect();
    win.removeEventListener("resize", layout);
    win.removeEventListener("unload", destroy);
    try {
      thumbnails?.disconnect();
      child?.removeEventListener("unload", destroy);
    } catch {
      /* discarded content window */
    }
    container.removeEventListener("tab-bottom-placeholder-resize", bottom);
    host.remove();
    splitter.remove();
    onDestroy();
  }
  show(true);
  return {
    host,
    show,
    destroy,
    get visible() {
      return open;
    },
    expand() {
      wide = !wide;
      layout();
      return wide;
    },
  };
}
