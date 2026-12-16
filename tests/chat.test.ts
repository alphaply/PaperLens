import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { Readers } from "../src/reader";
import { markdown } from "../src/markdown";
import { Runtime } from "../src/runtime";
import { changed } from "../src/chat";
import { listeners } from "../src/config";

const usage = { input: 8, output: 12, reasoning: 0, cached: 0, estimated: false, costUSD: null };
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
function setup() {
  const { document, window } = parseHTML(
    "<html><body><tab-content><browser></browser></tab-content><div id='host'></div><div id='popup'></div></body></html>",
  );
  const proto = Object.getPrototypeOf(document.createElement("select"));
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value")!;
  if (!descriptor.set)
    Object.defineProperty(proto, "value", {
      ...descriptor,
      set(this: HTMLSelectElement, v: string) {
        const opt = Array.from(this.options).find((o) => o.value === v);
        if (opt) opt.selected = true;
      },
    });
  const config = {
    profiles: [
      { name: "Test", id: "demo", model: "m", baseURL: "https://demo.invalid", contextWindow: 8192 },
    ],
    tasks: {},
  };
  const urls: string[] = [],
    copies: string[] = [],
    pages: number[] = [];
  const item = { id: 1, key: "K", libraryID: 1, getField: () => "Synthetic title" } as unknown as PaperItem;
  const reader = {
    itemID: 1,
    _window: window,
    _iframe: document.querySelector("browser"),
    navigate: async ({ pageIndex }: any) => {
      pages.push(pageIndex);
    },
  } as unknown as ReaderHost;
  Object.assign(globalThis, {
    PathUtils: { profileDir: "mock", join: () => "mock" },
    Services: {
      logins: {
        findLogins: (_: unknown, _form: unknown, realm: string) =>
          realm === "PaperLens Search Tavily"
            ? [{ username: "https://api.tavily.com/search", password: "fixture" }]
            : [],
      },
    },
    Zotero: {
      Items: { get: () => item },
      Prefs: { get: (k: string) => (k.endsWith("provider") ? "Tavily" : JSON.stringify(config)) },
      Utilities: { Internal: { copyTextToClipboard: (v: string) => copies.push(v) } },
      launchURL: (url: string) => urls.push(url),
    },
  });
  const runtime = new Runtime();
  const readers = new Readers(runtime);
  const state = readers.sessions.get(item);
  const host = document.getElementById("host")!,
    popup = document.getElementById("popup")!;
  const event = {
    doc: document,
    reader,
    params: { annotation: { text: "private selection", position: { pageIndex: 2 } } },
    append: (node: HTMLElement) => popup.append(node),
  };
  const click = (title: string, scope: ParentNode = document) => {
    const b = Array.from(scope.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === title || b.textContent === title,
    );
    assert.ok(b, "missing " + title);
    b.click();
  };
  const type = (value: string) => {
    const area = host.querySelector("textarea")!;
    area.value = value;
    area.dispatchEvent(new window.Event("input"));
  };
  return {
    document,
    window,
    config,
    urls,
    copies,
    pages,
    item,
    reader,
    runtime,
    readers,
    state,
    host,
    popup,
    event,
    click,
    type,
  };
}
test("safe markdown retains useful structure, ignores HTML and images, only deliberate valid links launch", () => {
  const { host, urls } = setup();
  markdown(
    host,
    [
      "# Heading",
      "**bold** and *em*",
      "***combined***",
      "---",
      "***",
      "_ _ _",
      "1. one",
      "2. two",
      "- list",
      "> quote",
      "|a|b|",
      "|---|---|",
      "|x|y|",
      "~~~js",
      "<img src=x>",
      "~~~",
      "[ok](https://example.invalid) ![img](https://remote.invalid/x) [bad](javascript:x) <script>x</script>",
    ].join("\n"),
  );
  for (const s of ["h2", "strong", "em", "ol", "ul", "blockquote", "tbody td", "pre code"])
    assert.ok(host.querySelector(s), s);
  assert.equal(host.querySelectorAll("hr").length, 3);
  assert.equal(host.querySelector("strong em")!.textContent, "combined");
  assert.equal(host.querySelectorAll("a,img,script,iframe,[href],[src]").length, 0);
  assert.equal(host.querySelectorAll("button").length, 1);
  assert.deepEqual(urls, []);
  host.querySelector("button")!.click();
  assert.deepEqual(urls, ["https://example.invalid/"]);
});
test("context ring uses an exact arc, keyboard disclosure, live breakdown and a clean zero after reset", async () => {
  const { window, document, host, reader, readers, state, runtime, click } = setup();
  const release = readers.mount(host, reader);
  const ring = host.querySelector<HTMLButtonElement>(".pl-actions .pl-context-ring")!;
  const details = host.querySelector<HTMLElement>(".pl-context-panel")!;
  assert.equal(document.getElementById(ring.getAttribute("aria-controls")!), details);
  assert.equal(ring.type, "button");
  assert.equal(ring.previousElementSibling!.getAttribute("aria-label"), "本次联网搜索");
  assert.equal(ring.nextElementSibling!.getAttribute("aria-label"), "自动阅读当前 PDF");
  assert.equal(host.querySelectorAll(".pl-context-ring").length, 1);
  assert.equal(host.querySelector(".pl-meter"), null);
  assert.equal(ring.querySelectorAll("svg").length, 1);
  assert.equal(ring.querySelectorAll("svg circle").length, 2);
  const arc = ring.querySelector("circle.pl-context-arc")!;
  const length = 2 * Math.PI * Number(arc.getAttribute("r"));
  assert.ok(length > 0);
  assert.equal(Number(arc.getAttribute("stroke-dasharray")), length);
  assert.equal(arc.getAttribute("transform"), "rotate(-90 18 18)");
  assert.equal(arc.getAttribute("stroke-linecap"), "round");
  const check = (fraction: number, label: string, level: string) => {
    assert.equal(ring.textContent, label);
    assert.equal(ring.dataset.level, level);
    assert.equal(arc.getAttribute("opacity"), fraction === 0 ? "0" : "1");
    const offset = Number(arc.getAttribute("stroke-dashoffset"));
    assert.ok(Math.abs((length - offset) / length - fraction) < 1e-12);
  };
  const open = (visible: boolean) => {
    assert.equal(details.hidden, !visible);
    assert.equal(ring.getAttribute("aria-expanded"), String(visible));
  };
  const key = (key: string) =>
    ring.dispatchEvent(
      Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key }),
    );
  check(0, "0%", "normal");
  open(false);
  assert.match(ring.title, /上下文 0% · 已用 0 \/ 8192 tokens · 点击查看/);
  key("Enter");
  open(true);
  assert.match(details.textContent!, /发送后.*用量与费用.*暂无用量/s);
  key(" ");
  open(false);
  ring.click();
  open(true);
  const budget = {
    used: 6210,
    limit: 32768,
    prompt: 210,
    document: 4700,
    history: 1000,
    web: 200,
    input: 100,
    compressed: true,
  };
  state.turns.push({
    question: "question",
    answer: "answer",
    done: true,
    tools: [],
    rounds: [],
    sources: [],
    budget,
  });
  changed(state);
  open(true);
  check(6210 / 32768, "19%", "normal");
  assert.equal(ring.title, "上下文 19% · 已用 6210 / 32768 tokens · 点击查看");
  assert.match(ring.getAttribute("aria-label")!, /6210 \/ 32768/);
  assert.deepEqual(
    Array.from(details.querySelectorAll(".pl-context-row"), (line) =>
      Array.from(line.children, (cell) => cell.textContent),
    ),
    [
      ["Prompt", "210 tokens", "0.6%"],
      ["正文与自动页图", "4700 tokens", "14.3%"],
      ["历史", "1000 tokens", "3.1%"],
      ["搜索", "200 tokens", "0.6%"],
      ["输入与附图", "100 tokens", "0.3%"],
    ],
  );
  assert.match(details.textContent!, /已压缩/);
  key("Escape");
  open(false);
  for (const [used, label, level] of [
    [1, "<1%", "normal"],
    [7499, "75%", "normal"],
    [7500, "75%", "high"],
    [8999, "90%", "high"],
    [9000, "90%", "critical"],
    [10000, "100%", "critical"],
    [10500, "100%", "critical"],
  ] as const) {
    Object.assign(budget, { used, limit: 10000 });
    changed(state);
    check(Math.min(1, used / 10000), label, level);
  }
  assert.ok(ring.querySelector(".pl-context-value.pl-full"));
  ring.click();
  open(true);
  window.confirm = () => true;
  click("清空对话");
  check(0, "0%", "normal");
  open(false);
  assert.doesNotMatch(details.textContent!, /已压缩|4700 tokens/);
  assert.equal(ring.querySelector(".pl-full"), null);
  assert.match(ring.title, /0 \/ 8192/);
  release();
  readers.dispose();
  await runtime.stop();
});
test("one-shot web opt-in sends only trimmed typed query, locks shared draft, shows sources, supports cancellation and clear", async (t) => {
  const { window, document, host, state, reader, readers, runtime, click, type, urls, pages, config } =
    setup();
  const release = readers.mount(host, reader);
  assert.equal(host.querySelectorAll(".pl-prompt").length, 4);
  const scope = host.querySelector<HTMLSelectElement>('[aria-label="自动阅读当前 PDF"]')!;
  assert.equal(scope.value, "auto");
  assert.match(scope.title, /附扫描页图/);
  const calls: string[] = [];
  const searches: RequestInit[] = [];
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    searches.push(init);
    await gate;
    return Response.json({
      results: [{ title: "Web result", url: "https://paper.invalid", content: "external text" }],
    });
  });
  runtime.ask = async (_, messages, _signal, options) => {
    calls.push(JSON.stringify(messages));
    options?.onText?.("**reply**");
    return { text: "**reply**", usage };
  };
  state.selection = { text: "private selection", source: { pageIndex: 8 } };
  state.images = [{ pageIndex: 5, url: "data:image/jpeg;base64,AAAA" }];
  state.turns.push({
    question: "history question",
    answer: "history answer",
    done: true,
    rounds: [],
    sources: [],
    tools: [],
  });
  changed(state);
  type("  only query  ");
  click("本次联网搜索");
  assert.match(host.querySelector(".pl-query")!.textContent!, /Tavily.*only query/);
  click("发送");
  assert.deepEqual(JSON.parse(String(searches[0].body)), {
    query: "only query",
    max_results: 5,
    search_depth: "basic",
  });
  assert.ok(host.querySelector("textarea")!.readOnly);
  for (const selector of [
    "select",
    "[aria-label=移除选文]",
    "[aria-label=移除图片]",
    "[aria-label=本次联网搜索]",
    '[aria-label="自动阅读当前 PDF"]',
  ]) {
    assert.ok(host.querySelector<HTMLButtonElement>(selector)!.disabled);
  }
  click("停止");
  await tick();
  assert.equal(state.turns.length, 1);
  assert.equal(state.draft, "  only query  ");
  assert.equal(calls.length, 0);
  assert.ok(searches[0].signal!.aborted);
  resume();
  click("发送");
  await tick();
  assert.equal(calls.length, 1);
  for (const s of ["private selection", "history answer", "external text", "AAAA"])
    assert.ok(calls[0].includes(s));
  assert.equal(host.querySelector(".pl-markdown strong")!.textContent, "reply");
  click("Web result");
  assert.deepEqual(urls, ["https://paper.invalid/"]);
  click("PDF 第 9 页");
  assert.deepEqual(pages, [8]);
  assert.equal(host.querySelector('[aria-label="本次联网搜索"]')!.getAttribute("aria-pressed"), "false");
  const ring = host.querySelector<HTMLButtonElement>(".pl-context-ring")!;
  assert.ok(ring.title.includes("已用 " + state.turns.at(-1)!.budget!.used + " / 8192"));
  ring.click();
  assert.match(
    host.querySelector(".pl-context-panel:not([hidden])")!.textContent!,
    /8192.*Prompt.*历史.*搜索/s,
  );
  ring.click();
  config.profiles[0].baseURL = "https://other.invalid";
  type("another");
  click("发送");
  await tick();
  assert.equal(calls.length, 1);
  assert.match(host.querySelector(".pl-bottom")!.textContent!, /服务地址已变更/);
  window.confirm = () => false;
  click("清空对话");
  assert.equal(state.turns.length, 2);
  window.confirm = () => true;
  click("清空对话");
  assert.equal(state.turns.length, 0);
  assert.equal(state.endpoint, undefined);
  assert.equal(document.querySelectorAll(".pl-prompt").length, 4);
  release();
  readers.dispose();
  await runtime.stop();
  assert.equal(listeners.size, 0);
});
test("web errors preserve the draft, no hidden fallback and model changes during search block submission", async (t) => {
  const { reader, readers, host, config, state, runtime, click, type } = setup();
  const release = readers.mount(host, reader);
  let calls = 0,
    fail = true;
  runtime.ask = async () => {
    calls++;
    return { text: "ok", usage };
  };
  t.mock.method(globalThis, "fetch", async () => {
    if (fail) throw Error("private failure");
    config.profiles[0].baseURL = "https://other.invalid";
    return Response.json({ results: [{ title: "Demo", url: "https://source.invalid", content: "data" }] });
  });
  click("本次联网搜索");
  type("example");
  click("发送");
  await tick();
  assert.equal(state.draft, "example");
  assert.match(state.notice!, /联网失败.*关闭联网/);
  assert.doesNotMatch(state.notice!, /private/);
  assert.equal(calls, 0);
  fail = false;
  click("发送");
  await tick();
  assert.match(state.notice!, /服务已变化/);
  assert.equal(calls, 0);
  click("本次联网搜索");
  click("发送");
  await tick();
  assert.equal(calls, 1);
  release();
  readers.dispose();
  await runtime.stop();
});
test("toolbar docks once without moving the browser or scrolling details, preserving draft, opt-in and isolation", async () => {
  const { document, window, readers, reader, event, click, state, runtime, host } = setup();
  const frame = reader._iframe!,
    parent = frame.parentElement!;
  let size = 1100;
  Object.defineProperty(parent, "clientWidth", { get: () => size });
  const saved: number[] = [];
  Zotero.Prefs.set = (_: string, v: number) => saved.push(v);
  const original = frame.parentNode;
  const context = document.createElement("div");
  context.id = "zotero-context-pane";
  document.body.append(context);
  const release = readers.launcher(host, reader);
  readers.toolbar(event);
  click("纸镜对话");
  const dock = document.querySelector<HTMLElement>(".pl-dock")!;
  assert.equal(frame.parentNode, original);
  assert.equal(dock.parentElement, parent);
  assert.equal(parent.firstElementChild, frame);
  assert.equal((context as any).collapsed, undefined);
  assert.equal(document.querySelectorAll(".pl-floating,.pl-chat").length, 1);
  assert.equal(host.querySelector(".pl-chat"), null);
  assert.equal(dock.style.width, "332px");
  click("展开侧栏");
  assert.equal(dock.style.width, "510px");
  click("还原侧栏");
  assert.equal(dock.style.width, "332px");
  const split = document.querySelector<HTMLElement>(".pl-splitter")!;
  split.onkeydown!({ key: "ArrowLeft", preventDefault() {} } as KeyboardEvent);
  assert.equal(dock.style.width, "348px");
  assert.deepEqual(saved, [348]);
  split.setPointerCapture = () => {};
  split.onpointerdown!({ pointerId: 4, button: 0, clientX: 500, preventDefault() {} } as PointerEvent);
  split.onpointermove!({ pointerId: 4, clientX: 401 } as PointerEvent);
  split.onpointerup!({ pointerId: 4 } as PointerEvent);
  assert.equal(dock.style.width, "447px");
  assert.deepEqual(saved, [348, 447]);
  size = 600;
  window.dispatchEvent(new window.Event("resize"));
  assert.equal(dock.style.width, "288px");
  reader._internalReader = { _state: { sidebarOpen: true, sidebarWidth: 170 } };
  window.dispatchEvent(new window.Event("resize"));
  assert.equal(parent.dataset.plDocked, "stack");
  reader._internalReader._state.sidebarOpen = false;
  size = 500;
  window.dispatchEvent(new window.Event("resize"));
  assert.equal(parent.dataset.plDocked, "stack");
  size = 1100;
  window.dispatchEvent(new window.Event("resize"));
  assert.equal(dock.style.width, "447px");
  split.ondblclick!({} as MouseEvent);
  assert.equal(dock.style.width, "332px");
  const area = dock.querySelector("textarea")!;
  const type = (value: string) => {
    area.value = value;
    area.dispatchEvent(new window.Event("input"));
  };
  type("draft");
  click("本次联网搜索");
  click("关闭纸镜");
  assert.equal(dock.hidden, true);
  assert.equal(parent.hasAttribute("data-pl-docked"), false);
  click("AI 大纲", host);
  assert.equal(dock.hidden, false);
  assert.equal(dock.querySelector<HTMLElement>(".pl-outline")!.hidden, false);
  click("打开纸镜", host);
  assert.equal(dock.querySelector("textarea"), area);
  assert.equal(document.querySelectorAll(".pl-context-ring").length, 1);
  assert.equal(area.value, "draft");
  assert.match(dock.querySelector(".pl-query")!.textContent!, /Tavily.*draft/);
  window.confirm = () => true;
  click("更多操作");
  click("清空对话");
  assert.equal(state.search, undefined);
  assert.equal(area.value, "");
  assert.equal(dock.querySelector(".pl-query")!.textContent, "");
  reader.itemID = 9;
  type("stale");
  click("发送");
  await tick();
  assert.match(dock.querySelector(".pl-bottom")!.textContent!, /附件已切换/);
  assert.equal(state.turns.length, 0);
  release();
  readers.dispose();
  await runtime.stop();
  assert.equal(document.querySelectorAll(".pl-dock,.pl-splitter,[data-pl-pdf],[data-pl-docked]").length, 0);
  assert.equal(listeners.size, 0);
});

test("study tabs persist across collapse, require confirmation, preserve edits and create only explicit highlights", async () => {
  const { readers, reader, item, window, click, copies, pages, runtime, state, document, event } = setup();
  const quote = "Original result is based on a synthetic cohort of 240 participants.";
  const chars = Array.from(quote, (c, i) => ({ c, rect: [10 + i * 5, 500, 15 + i * 5, 510] }));
  const writes: any[] = [],
    calls: string[] = [];
  Object.assign(item, {
    isPDFAttachment: () => true,
    isEditable: () => true,
    getAnnotations: () => [],
    library: { libraryType: "group" },
  });
  Zotero.DataObjectUtilities = { generateKey: () => "ABCDEF12" };
  Zotero.Items.getByLibraryAndKey = () => false;
  Zotero.Annotations = {
    saveFromJSON: async (_: unknown, n: any) => {
      writes.push(n);
    },
  };
  reader._internalReader = {
    _primaryView: {
      _iframeWindow: {
        PDFViewerApplication: {
          pdfViewer: { currentPageNumber: 3 },
          pdfDocument: {
            numPages: 3,
            getPageData: async () => ({ chars, viewBox: [0, 0, 600, 800] }),
            getPage: async () => ({ view: [0, 0, 600, 800] }),
          },
        },
      },
    },
  };
  state.search = "Tavily";
  state.draft = "private draft";
  state.effort = "high";
  runtime.ask = async (config, messages, signal, options) => {
    if (options?.stream !== false) return { usage, text: "选文解释" };
    assert.equal(config.effort, "high");
    assert.ok(!signal.aborted);
    assert.doesNotMatch(JSON.stringify(messages), /Tavily|private draft/);
    calls.push(messages[0].content);
    return {
      usage,
      text: JSON.stringify(
        messages[0].content.includes("annotations")
          ? [{ quote, comment: "评注", page: 3 }]
          : [{ title: "样本", summary: "摘要", points: ["数据"], page: 3 }],
      ),
    };
  };
  const prompts: string[] = [];
  window.confirm = () => false;
  readers.reveal(reader, "outline");
  click("生成AI 大纲");
  await tick();
  assert.equal(calls.length, 0);
  window.confirm = (s?: string) => {
    prompts.push(s!);
    return true;
  };
  click("生成AI 大纲");
  await tick();
  assert.match(prompts[0], /3–3.*计费/);
  assert.equal(calls.length, 1);
  click("复制 Markdown");
  assert.match(copies[0], /## 样本.*- 数据/s);
  click("第 3 页");
  assert.deepEqual(pages, [2]);
  click("批注");
  click("生成AI 批注");
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(writes.length, 0);
  const note = document.querySelector<HTMLElement>(".pl-note")!;
  const box = note.querySelector("input")!,
    comment = note.querySelector("textarea")!;
  assert.equal(box.disabled, false);
  assert.ok(!box.checked);
  comment.value = "编辑过的评论";
  comment.dispatchEvent(new window.Event("input"));
  box.checked = true;
  box.dispatchEvent(new window.Event("change"));
  click("关闭纸镜");
  readers.reveal(reader);
  click("大纲");
  assert.equal(document.querySelectorAll(".pl-section").length, 1);
  click("批注");
  assert.equal(document.querySelector(".pl-note textarea"), comment);
  window.confirm = () => false;
  click("写入所选（1）");
  await tick();
  assert.equal(writes.length, 0);
  window.confirm = (s?: string) => {
    prompts.push(s!);
    return true;
  };
  click("写入所选（1）");
  await tick();
  assert.match(prompts.at(-1)!, /群组/);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].comment, "编辑过的评论");
  assert.ok(document.querySelector<HTMLInputElement>(".pl-note input")!.disabled);
  readers.selection({
    ...event,
    params: {
      annotation: { text: "private selection", position: { pageIndex: 2, rects: [[15, 500, 130, 512]] } },
    },
  });
  click("解释");
  await tick();
  click("预览批注");
  await tick();
  assert.equal(document.querySelectorAll(".pl-chat").length, 1);
  assert.equal(document.querySelectorAll(".pl-note").length, 2);
  assert.match(document.querySelector(".pl-note")!.textContent!, /来自本机划选/);
  assert.equal(document.querySelector<HTMLTextAreaElement>(".pl-note textarea")!.value, "选文解释");
  assert.equal(writes.length, 1);
  assert.equal(state.draft, "private draft");
  assert.equal(state.search, "Tavily");
  readers.dispose();
  await runtime.stop();
});
test("note select-all handles mixed eligibility, tri-state, live read-only changes, failed saves and retries", async () => {
  const { readers, reader, item, window, document, click, runtime } = setup();
  const quotes = ["First observation.", "Second observation.", "Third observation."];
  const chars = Array.from(quotes.join(" "), (c, i) => ({ c, rect: [5 * i, 200, 5 * i + 5, 210] }));
  const writes: string[] = [];
  let readOnly = false,
    fail = true;
  window.confirm = () => true;
  Object.assign(item, {
    isPDFAttachment: () => true,
    isEditable: () => !readOnly,
    library: { libraryType: "user" },
    getAnnotations: () => [
      { annotationPosition: JSON.stringify({ pageIndex: 0, rects: [] }), annotationText: quotes[2] },
    ],
  });
  reader._internalReader = {
    _primaryView: {
      _iframeWindow: {
        PDFViewerApplication: {
          pdfViewer: { currentPageNumber: 1 },
          pdfDocument: { numPages: 1, getPageData: async () => ({ viewBox: [0, 0, 600, 800], chars }) },
        },
      },
    },
  };
  Zotero.DataObjectUtilities = { generateKey: () => "ABCDEF12" };
  Zotero.Items.getByLibraryAndKey = () => false;
  Zotero.Annotations = {
    saveFromJSON: async (_: unknown, n: any) => {
      if (n.text === quotes[1] && fail) throw Error("simulated");
      writes.push(n.text);
    },
  };
  runtime.ask = async () => ({
    usage,
    text: JSON.stringify(
      [...quotes, "Missing quote.", quotes[1]].map((quote) => ({ quote, page: 1, comment: "评注" })),
    ),
  });
  readers.reveal(reader, "notes");
  click("生成AI 批注");
  await tick();
  const all = () => document.querySelector<HTMLInputElement>(".pl-note-all")!;
  const inputs = () => Array.from(document.querySelectorAll<HTMLInputElement>(".pl-note input"));
  const change = (input: HTMLInputElement, val: boolean) => {
    input.checked = val;
    input.dispatchEvent(new window.Event("change"));
  };
  assert.deepEqual(
    inputs().map((b) => !!b.disabled),
    [false, false, true, true, true],
  );
  change(inputs()[0], true);
  assert.equal(all().indeterminate, true);
  change(all(), true);
  assert.deepEqual(
    inputs().map((b) => b.checked),
    [true, true, false, false, false],
  );
  assert.equal(all().indeterminate, false);
  assert.equal(writes.length, 0);
  assert.match(document.querySelector(".pl-note-select")!.textContent!, /取消全选.*2 \/ 2/);
  change(all(), false);
  assert.ok(inputs().every((b) => !b.checked));
  readOnly = true;
  click("对话");
  click("批注");
  assert.ok(all().disabled);
  readOnly = false;
  click("对话");
  click("批注");
  change(all(), true);
  click("写入所选（2）");
  await tick();
  assert.deepEqual(writes, [quotes[0]]);
  assert.equal(inputs()[0].disabled, true);
  assert.equal(all().checked, true);
  assert.match(document.querySelector(".pl-note-select")!.textContent!, /1 \/ 1/);
  fail = false;
  click("写入所选（1）");
  await tick();
  assert.deepEqual(writes, quotes.slice(0, 2));
  assert.ok(all().disabled);
  assert.equal(all().indeterminate, false);
  readers.dispose();
  await runtime.stop();
});
test("two readers, stream continuity, separate attachment state, tab teardown and unavailable docking", async () => {
  const { document, reader, readers, window, runtime, item, click, state } = setup();
  window.confirm = () => true;
  const other = { ...item, id: 2, key: "TWO" };
  Zotero.Items.get = (id: number) => (id === 1 ? item : other);
  const parent = document.createElement("div");
  parent.id = "zotero-reader";
  document.body.append(parent);
  const frame = document.createElement("browser");
  parent.append(frame);
  const second = { ...reader, itemID: 2, _iframe: frame };
  readers.reveal(reader);
  readers.reveal(second);
  assert.equal(readers.docks.size, 2);
  assert.equal(document.querySelectorAll(".pl-chat").length, 2);
  const first = reader._iframe!.parentElement!;
  const area = first.querySelector("textarea")!;
  let calls = 0,
    complete!: () => void;
  runtime.ask = async (_, __, signal, options) => {
    calls++;
    options?.onText?.("first");
    await new Promise<void>((r) => {
      complete = r;
    });
    assert.ok(!signal.aborted);
    return { text: "first last", usage };
  };
  state.autoRead = false;
  area.value = "question";
  area.dispatchEvent(new window.Event("input"));
  click("发送", first);
  await tick();
  click("关闭纸镜", first);
  readers.reveal(reader, "outline");
  assert.equal(calls, 1);
  complete();
  await tick();
  readers.reveal(reader, "chat");
  assert.match(first.querySelector(".pl-flow")!.textContent!, /first last/);
  assert.doesNotMatch(parent.querySelector(".pl-flow")!.textContent!, /first last/);
  assert.equal(readers.sessions.get(other).turns.length, 0);
  frame.remove();
  await tick();
  assert.equal(readers.docks.size, 1);
  assert.equal(parent.querySelector(".pl-dock"), null);
  let warned = false;
  window.alert = () => {
    warned = true;
  };
  readers.reveal(second);
  assert.ok(warned);
  assert.equal(document.querySelector(".pl-floating"), null);
  readers.dispose();
  await runtime.stop();
});
test("stopping a pending analysis and unloading the reader abort requests and discard late output", async () => {
  const { reader, readers, window, document, click, runtime } = setup();
  window.confirm = () => true;
  reader._internalReader = {
    _primaryView: {
      _iframeWindow: {
        PDFViewerApplication: {
          pdfViewer: { currentPageNumber: 1 },
          pdfDocument: {
            numPages: 1,
            getPageData: async () => ({
              chars: [{ c: "An adequate length of sample text for the current page." }],
            }),
          },
        },
      },
    },
  };
  let pending!: AbortSignal, finish!: () => void;
  runtime.ask = async (_, __, signal) => {
    pending = signal;
    await new Promise<void>((r) => {
      finish = r;
    });
    return { text: JSON.stringify([{ title: "discard", page: 1, summary: "discard" }]), usage };
  };
  readers.reveal(reader, "outline");
  const root = document.querySelector(".pl-outline")!;
  click("生成AI 大纲", root);
  await tick();
  click("停止", root);
  assert.ok(pending.aborted);
  finish();
  await tick();
  assert.doesNotMatch(root.textContent!, /discard/);
  assert.match(root.textContent!, /已停止/);
  click("生成AI 大纲", root);
  await tick();
  assert.ok(!pending.aborted);
  readers.dispose();
  assert.ok(pending.aborted);
  finish();
  await tick();
  assert.equal(runtime.active.size, 0);
  await runtime.stop();
});

test("unmount cancels pending PDF read, leaving the draft and no charged model call", async () => {
  const { host, readers, reader, state, runtime, type, click } = setup();
  let calls = 0,
    reads = 0;
  reader._internalReader = {
    _primaryView: {
      _iframeWindow: {
        PDFViewerApplication: {
          pdfViewer: { currentPageNumber: 1 },
          pdfDocument: {
            numPages: 1,
            getPageData: () => {
              reads++;
              return new Promise(() => {});
            },
          },
        },
      },
    },
  };
  runtime.ask = async () => {
    calls++;
    return { text: "unexpected", usage };
  };
  const release = readers.mount(host, reader);
  type("draft");
  click("发送");
  await tick();
  assert.equal(reads, 1);
  assert.ok(state.active);
  release();
  await tick();
  assert.equal(calls, 0);
  assert.equal(state.draft, "draft");
  assert.equal(state.active, undefined);
  assert.equal(runtime.active.size, 0);
  readers.dispose();
  await runtime.stop();
});

test("native popup may disappear mid-stream, independent result can copy, transfer, stop, and unload safely", async () => {
  const { reader, readers, document, popup, event, click, copies, state, runtime } = setup();
  readers.toolbar(event);
  assert.match(popup.textContent!, /纸镜对话/);
  readers.selection(event);
  let finish!: (v: any) => void;
  let active!: AbortSignal;
  runtime.ask = async (_, m, signal, options) => {
    assert.equal(m.at(-1)!.content, "private selection");
    active = signal;
    options?.onText?.("partial");
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  click("翻译", popup);
  popup.replaceChildren();
  assert.ok(!active.aborted);
  assert.match(document.querySelector(".pl-result")!.textContent!, /partial/);
  finish({ text: "**结果**", usage });
  await tick();
  assert.ok(document.querySelector(".pl-result strong"));
  click("复制结果");
  assert.deepEqual(copies, ["**结果**"]);
  click("送到侧栏");
  await tick();
  assert.ok(!document.querySelector(".pl-answer"));
  assert.equal(state.turns[0].sources[0].pageIndex, 2);
  assert.equal(state.endpoint, "https://demo.invalid");
  assert.ok(document.querySelector(".pl-dock .pl-chat"));
  readers.selection(event);
  click("解释", popup);
  click("停止", document.querySelector(".pl-answer")!);
  assert.ok(active.aborted);
  finish({ text: "discard", usage });
  await tick();
  assert.doesNotMatch(document.querySelector(".pl-result")!.textContent!, /discard/);
  click("关闭结果");
  readers.dispose();
  await runtime.stop();
  assert.equal(document.querySelectorAll(".pl-floating,.pl-tools").length, 0);
  assert.equal(readers.docks.has(reader._iframe!), false);
  assert.equal(listeners.size, 0);
});
