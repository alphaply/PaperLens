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
    "<html><body><div id='host'></div><div id='popup'></div></body></html>",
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
  assert.equal(host.querySelector('[aria-label="自动阅读当前 PDF"]')!.getAttribute("aria-pressed"), "true");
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
test("toolbar opens native section, shared draft and opt-in reset across views, stale windows cannot send", async () => {
  const { document, window, host, readers, reader, event, click, state, runtime, type } = setup();
  reader.tabID = "first";
  readers.paneID = "custom";
  const context = document.createElement("div");
  context.id = "zotero-context-pane";
  const details = document.createElement("div");
  details.id = "first-context";
  const section = document.createElement("collapsible-section");
  let scrolled = false;
  Object.assign(details, {
    getEnabledPane: (id: string) => (id === "custom" ? details : undefined),
    scrollToPane: (id: string) => {
      scrolled = id === "custom";
    },
  });
  document.body.append(context, details);
  details.append(section);
  section.append(host);
  const release = readers.mount(host, reader);
  readers.toolbar(event);
  click("纸镜对话");
  await tick();
  assert.equal((context as any).mode, "item");
  assert.equal((context as any).collapsed, false);
  assert.equal((section as any).open, true);
  assert.ok(scrolled);
  assert.equal(readers.extra.size, 0);
  click("展开对话");
  const floating = document.querySelector(".pl-floating")!;
  const rings = Array.from(document.querySelectorAll(".pl-context-ring"));
  assert.equal(rings.length, 2);
  assert.notEqual(rings[0].getAttribute("aria-controls"), rings[1].getAttribute("aria-controls"));
  type("draft");
  click("本次联网搜索", host);
  assert.equal(floating.querySelector("textarea")!.value, "draft");
  assert.match(floating.querySelector(".pl-query")!.textContent!, /Tavily.*draft/);
  window.confirm = () => true;
  click("清空对话", floating);
  assert.equal(state.search, undefined);
  assert.equal(host.querySelector("textarea")!.value, "");
  assert.equal(host.querySelector(".pl-query")!.textContent, "");
  reader.itemID = 9;
  type("stale");
  click("发送", host);
  await tick();
  assert.match(host.querySelector(".pl-bottom")!.textContent!, /附件已切换/);
  assert.equal(state.turns.length, 0);
  click("关闭纸镜", floating);
  release();
  readers.dispose();
  await runtime.stop();
  assert.equal(listeners.size, 0);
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
  assert.ok(document.querySelector(".pl-floating .pl-chat"));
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
  assert.equal(readers.extra.has(reader), false);
  assert.equal(listeners.size, 0);
});
