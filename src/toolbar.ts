import type { ReadingTab } from "./chat";
import type { ReaderEvent } from "./reader";
import { icon } from "./readingView";
import { el } from "./ui";

const slotSelector = ".toolbar .end .custom-sections";
const actions = [
  ["chat", "纸镜对话", "lens"],
  ["outline", "AI 大纲", "outline"],
  ["notes", "AI 批注", "highlight"],
] as const;
const styles = `
.pl-reader-section {order:-1;display:flex;align-items:center;flex:none}
.pl-reader-tools {--lens:#235fc7;display:flex;align-items:center;gap:1px;flex:none;color:var(--fill-secondary,#414957)}
@media(prefers-color-scheme:dark){.pl-reader-tools{--lens:#8dbbff;color:var(--fill-secondary,#d6dae1)}}
.pl-reader-tools,.pl-reader-tools * {-moz-window-dragging:no-drag!important}
.pl-reader-tools>button.pl-reader-action {appearance:none!important;display:grid!important;place-items:center;flex:none;box-sizing:border-box;width:28px!important;height:28px!important;min-width:0!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;border-radius:5px!important;color:inherit!important;background:transparent!important;box-shadow:none!important;cursor:pointer}
.pl-reader-tools>button.pl-reader-action svg {width:19px!important;height:19px!important;display:block;pointer-events:none}
.pl-reader-tools>button.pl-reader-action:is([data-mode=chat],[aria-pressed=true]) {color:var(--lens)!important}
.pl-reader-tools>button.pl-reader-action:hover {background:color-mix(in srgb,currentColor 10%,transparent)!important}
.pl-reader-tools>button.pl-reader-action[aria-pressed=true] {background:color-mix(in srgb,var(--lens) 16%,transparent)!important}
.pl-reader-tools>button.pl-reader-action:focus-visible {outline:2px solid var(--lens)!important;outline-offset:-2px}
.pl-reader-tools[data-size=compact]>button.pl-reader-action {width:22px!important}
.pl-reader-tools[data-size=compact]>button.pl-reader-action svg {width:17px!important;height:17px!important}
.pl-reader-tools>button.pl-reader-action[hidden] {display:none!important}
/* Only if the native controls themselves overflow. Keep them reachable by scrolling
   and leave the extension slot, appearance and search buttons in their normal order. */
.toolbar:has(>.end .pl-reader-tools[data-overflow])>:is(.start,.center) {min-width:0;overflow-x:auto;scrollbar-width:thin}
.toolbar:has(>.end .pl-reader-tools[data-overflow])>:is(.start,.center)>* {flex-shrink:0}
`;

type Bar = ReturnType<typeof makeBar>;
type Activate = (reader: ReaderHost, mode: ReadingTab) => void;
type Current = (reader: ReaderHost) => ReadingTab | undefined;

function makeBar(
  reader: ReaderHost,
  doc: Document,
  activate: Activate,
  current: Current,
  forget: () => void,
) {
  const win = doc.defaultView;
  const frame = reader._iframe;
  const owner = frame?.ownerDocument.defaultView;
  const group = doc.createElementNS("http://www.w3.org/1999/xhtml", "div") as HTMLElement;
  group.className = "pl-reader-tools";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "纸镜");
  el(group, "style", styles);
  let disposed = false;
  const pdf = !reader._type || reader._type === "pdf";
  const controls = (pdf ? actions : actions.slice(0, 1)).map(([mode, name, glyph]) => {
    const b = el(group, "button", "", "pl-reader-action");
    b.type = "button";
    // Reader's toolbar uses arrow navigation over [tabindex="-1"]:not(.hidden).
    b.setAttribute("tabindex", "-1");
    b.dataset.mode = mode;
    b.setAttribute("aria-label", name);
    icon(b, glyph);
    b.onclick = () => {
      if (!disposed && group.isConnected && !reader._isUninitialized && !reader._isTabClosed)
        activate(reader, mode);
    };
    return { b, mode, name };
  });
  function sync() {
    if (disposed) return;
    const selected = current(reader);
    for (const { b, mode, name } of controls) {
      b.setAttribute("aria-pressed", String(mode === selected));
      b.title = (mode === selected ? "收起" : selected ? "切换到" : "打开") + name;
    }
  }
  let section: HTMLElement | undefined;
  let toolbar: HTMLElement | null = null;
  let parts: HTMLElement[] = [];
  function fit() {
    if (disposed || !toolbar || !toolbar.clientWidth) return;
    // Measure native groups (including other plugins and the titlebar spacer),
    // subtract our own footprint so changing density cannot flip the result.
    const occupied = parts.reduce(
      (n, part) => n + Math.max(part.scrollWidth, part.getBoundingClientRect().width),
      0,
    );
    const space = toolbar.clientWidth - 12 - occupied + group.getBoundingClientRect().width;
    const size = !pdf || space < 68 ? "solo" : space < 90 ? "compact" : "full";
    if (group.dataset.size !== size) group.dataset.size = size;
    group.toggleAttribute("data-overflow", space < 30);
    for (const { b, mode } of controls) {
      const hide = size === "solo" && mode !== "chat";
      b.hidden = hide;
      b.classList.toggle("hidden", hide);
    }
  }
  // Observe each DOM in its own window. Optional observers must never
  // prevent synchronous insertion when a compartment is inaccessible.
  let resize: ResizeObserver | undefined;
  let mutations: MutationObserver | undefined;
  let removal: MutationObserver | undefined;
  try {
    const Observer = win?.MutationObserver ?? owner?.MutationObserver;
    if (Observer) mutations = new Observer(() => mount());
    if (owner?.MutationObserver && frame?.isConnected && frame.parentElement) {
      removal = new owner.MutationObserver(() => {
        if (!frame.isConnected) dispose();
      });
      removal.observe(frame.parentElement, { childList: true });
      if (frame.parentElement.parentElement)
        removal.observe(frame.parentElement.parentElement, { childList: true });
    }
    const Resize = win?.ResizeObserver ?? owner?.ResizeObserver;
    if (Resize) resize = new Resize(fit);
  } catch {
    /* resize events and renderToolbar still work */
  }
  function detach() {
    group.remove();
    if (section && !section.childNodes.length) section.remove();
    else section?.classList.remove("pl-reader-section");
    section = undefined;
  }
  function mount(append?: ReaderEvent["append"]) {
    if (disposed) return;
    const slot = doc.querySelector<HTMLElement>(slotSelector);
    if (group.isConnected && (!slot || slot.contains(group))) {
      fit();
      sync();
      return;
    }
    mutations?.disconnect();
    resize?.disconnect();
    detach();
    // The host append function is valid ONLY on the renderToolbar call stack.
    // Replays and repairs insert a new dedicated section directly into the slot.
    if (append) {
      try {
        append(group);
      } catch {
        /* a stale event can still have a live slot */
      }
    }
    if (!group.parentElement && slot) el(slot, "div", "", "section").append(group);
    if (
      slot &&
      group.parentElement?.parentElement === slot &&
      group.parentElement.classList.contains("section")
    ) {
      section = group.parentElement;
      section.classList.add("pl-reader-section");
    }
    toolbar = slot?.closest<HTMLElement>(".toolbar") ?? null;
    parts = toolbar
      ? (Array.from(toolbar.children).filter((e) => e.matches(".start,.center,.end")) as HTMLElement[])
      : [];
    sync();
    fit();
    if (toolbar) {
      for (const part of [toolbar, ...parts]) resize?.observe(part);
      // Watch the insertion point and its ancestor chain only, never the PDF subtree.
      for (let node: HTMLElement | null = section ?? slot; node; node = node.parentElement)
        mutations?.observe(node, { childList: true });
    } else if (!group.isConnected) {
      mutations?.observe(doc.querySelector("#reader-ui") ?? doc.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    forget();
    try {
      removal?.disconnect();
      mutations?.disconnect();
      resize?.disconnect();
      win?.removeEventListener("resize", fit);
      win?.removeEventListener("unload", dispose);
      for (const { b } of controls) b.onclick = null;
      detach();
    } catch {
      /* discarded reader compartment */
    }
  }
  win?.addEventListener("resize", fit);
  win?.addEventListener("unload", dispose, { once: true });
  return { doc, mount, sync, dispose };
}

export class ReaderToolbars {
  private bars = new Map<Node, Bar>();
  private stopped = false;
  private closed = new WeakSet<Document>();
  constructor(
    private activate: Activate,
    private current: Current,
  ) {}
  private attach(reader: ReaderHost, event?: ReaderEvent) {
    if (this.stopped) return;
    try {
      if (!reader.itemID || reader._isUninitialized || reader._isTabClosed) return;
      const frame = reader._iframe;
      let doc = event?.doc;
      try {
        doc = reader._iframeWindow?.document ?? (frame as HTMLIFrameElement)?.contentDocument ?? doc;
      } catch {
        /* A synchronous event may still provide the reader document. */
      }
      if (
        !doc?.documentElement ||
        this.closed.has(doc) ||
        (frame && (!frame.isConnected || this.closed.has(frame.ownerDocument)))
      )
        return;
      // The event reader and the public Reader proxy can differ. Use the host browser.
      const key = frame ?? doc;
      let bar = this.bars.get(key);
      if (bar && bar.doc !== doc) {
        bar.dispose();
        bar = undefined;
      }
      if (!bar) {
        bar = makeBar(reader, doc, this.activate, this.current, () => this.bars.delete(key));
        this.bars.set(key, bar);
      }
      bar.mount(event?.append);
    } catch {
      /* a reader closing mid-dispatch must not break the next plugin */
    }
  }
  render(event: ReaderEvent) {
    this.attach(event.reader, event);
  }
  attachExisting() {
    // Register first, then catch up once. Zotero does not replay renderToolbar.
    let list;
    try {
      list = Zotero.Reader?._readers;
    } catch {
      return;
    }
    if (!Array.isArray(list)) return;
    for (const reader of list) {
      try {
        if (reader._type && reader._type !== "pdf") continue;
        this.attach(reader);
        if (reader._initPromise && !reader._isReaderInitialized) {
          const owner = new WeakRef(this);
          reader._initPromise.then(
            () => owner.deref()?.attach(reader),
            () => {},
          );
        }
      } catch {
        /* inaccessible or closing window */
      }
    }
  }
  sync(reader: ReaderHost) {
    try {
      if (reader._iframe) this.bars.get(reader._iframe)?.sync();
    } catch {
      /* discarded reader compartment */
    }
  }
  unload(doc: Document) {
    this.closed.add(doc);
    for (const [key, bar] of this.bars) {
      if (bar.doc === doc || key.ownerDocument === doc) bar.dispose();
    }
  }
  dispose() {
    this.stopped = true;
    for (const bar of this.bars.values()) bar.dispose();
  }
}
