import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Standalone interactive demo. The real components use synthetic objects only.
// CSP and the fetch replacement independently prevent any outgoing requests.
function demo({ Readers, Runtime, batch, preferences }) {
  const prefs = new Map([
    [
      "extensions.paperlens.config.v1",
      JSON.stringify({
        profiles: [
          {
            id: "example",
            name: "阅读助手 · Long model display name",
            baseURL: "https://model.invalid",
            model: "example",
            contextWindow: 32768,
          },
        ],
        tasks: {},
      }),
    ],
  ]);
  const items = Array.from({ length: 18 }, (_, n) => {
    const fields = { title: "A study of sleep duration and working memory " + (n + 1) };
    return {
      id: n + 1,
      key: "demo-" + n,
      libraryID: 1,
      library: { libraryType: "user" },
      isRegularItem: () => true,
      isEditable: () => true,
      getField: (k) => fields[k] || "",
      setField: (k, v) => {
        fields[k] = v;
      },
      saveTx: async () => {},
    };
  });
  const usage = { input: 1200, output: 365, cached: 0, reasoning: 0, estimated: false, costUSD: 0.004 };
  const result = [
    "## 主要发现",
    "在这组模拟数据中，**睡眠时长**与工作记忆成绩呈正相关。",
    "- 样本量为 240 人，观察周期为 8 周。",
    "- 两组的基线差异已纳入分析。",
    "| 分组 | 记忆成绩 |",
    "| --- | --- |",
    "| 短睡眠组 | 71.2 |",
    "| 常规睡眠组 | 78.6 |",
    "> 观察性研究无法证明因果关系。",
  ].join("\n");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  Object.assign(globalThis, {
    PathUtils: { profileDir: "mock", join: () => "mock" },
    Services: { logins: { findLogins: () => [] } },
    Zotero: {
      Prefs: { get: (k) => prefs.get(k), set: (k, v) => prefs.set(k, v) },
      Items: { get: (id) => items[id - 1] },
      Utilities: {
        randomString: () => "example",
        Internal: { openPreferences: () => show("prefs"), copyTextToClipboard: () => {} },
      },
      launchURL: () => {},
    },
    fetch: async () => {
      throw Error("Offline");
    },
  });
  const runtime = new Runtime();
  runtime.ask = async (_, messages, signal, options) => {
    if (!options?.stream && options?.stream === false) {
      await wait(1800);
      return { text: "睡眠时长与工作记忆的关系研究", usage };
    }
    for (const piece of result.match(/.{1,8}|\n/g)) {
      if (signal.aborted) throw Error();
      options?.onText?.(piece);
      await wait(30);
    }
    options?.onRound?.(usage);
    return { text: result, usage };
  };
  const readers = new Readers(runtime);
  const frame = {
    document,
    PDFViewerApplication: {
      pdfViewer: { currentPageNumber: 2 },
      pdfDocument: {
        numPages: 4,
        getPageData: async () => ({
          chars: [{ u: "A synthetic study of sleep duration and working memory." }],
        }),
        getPage: async () => ({
          getViewport: ({ scale }) => ({ width: 700 * scale, height: 900 * scale }),
          render: ({ canvasContext: ctx }) => {
            ctx.fillStyle = "white";
            ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
            ctx.fillStyle = "#2863d6";
            ctx.font = "bold 60px system-ui";
            ctx.fillText("PaperLens", 100, 160);
            for (let i = 0; i < 5; i++) ctx.fillRect(100 + 175 * i, 900 - 120 * i, 100, 120 * (i + 1));
            return { promise: Promise.resolve() };
          },
        }),
      },
    },
  };
  const reader = {
    itemID: 1,
    _window: window,
    _internalReader: { _lastView: { _iframeWindow: frame } },
    navigate: async () => {},
  };
  const toolbar = document.getElementById("tools");
  const event = {
    doc: document,
    reader,
    params: { annotation: { text: "Sleep duration and working memory", position: { pageIndex: 1 } } },
    append: (n) => toolbar.append(n),
  };
  readers.toolbar(event);
  readers.selection(event);
  const host = document.getElementById("preview");
  let release;
  function show(page) {
    release?.();
    release = undefined;
    host.replaceChildren();
    if (page === "prefs") {
      host.style.width = "640px";
      preferences(host, runtime);
      return;
    }
    host.style.width = document.getElementById("width").value + "px";
    reader.itemID = page === "example" ? 2 : 1;
    const state = readers.sessions.get(items[reader.itemID - 1]);
    if (page === "example" && !state.turns.length)
      state.turns.push({
        question: "这项研究有哪些主要发现？",
        answer: result,
        done: true,
        sources: [{ pageIndex: 0 }, { pageIndex: 1 }],
        reading: "正文摘录 2 / 4 页",
        rounds: [usage],
        tools: [],
        budget: {
          used: 6210,
          limit: 32768,
          prompt: 210,
          history: 1000,
          input: 100,
          document: 4900,
          web: 0,
          compressed: false,
        },
      });
    release = readers.mount(host, reader);
  }
  document.getElementById("width").oninput = (e) => {
    host.style.width = e.target.value + "px";
  };
  for (const b of document.querySelectorAll("[data-page]")) b.onclick = () => show(b.dataset.page);
  document.getElementById("batch").onclick = () => batch(runtime, document, items, "title");
  show("empty");
}
const built = await build({
  stdin: {
    contents:
      'import {Readers} from "./src/reader"; import {Runtime} from "./src/runtime"; import {batch} from "./src/batch"; import {preferences} from "./src/preferences"; (' +
      demo.toString() +
      ")({Readers,Runtime,batch,preferences});",
    resolveDir: process.cwd(),
    loader: "js",
  },
  platform: "browser",
  bundle: true,
  write: false,
  format: "iife",
  target: "es2022",
});
const path = join(tmpdir(), "paperlens-0.2.0-preview.html");
writeFileSync(
  path,
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'">
<title>纸镜 0.2.0 · 离线预览</title>
<style>:root{color-scheme:light dark}body{font:14px system-ui;background:light-dark(#eef1f7,#18191b);margin:12px}nav,#tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px}nav button{padding:5px 10px}#preview{max-width:100%;margin:auto}#preview>.pl-prefs{background:Canvas;padding:15px;border-radius:15px}</style>
<nav>模拟数据 · 离线预览 <button data-page="empty">对话</button><button data-page="example">回答示例</button>
<button id="batch">批量任务</button><button data-page="prefs">设置</button>宽度 260<input id="width" type="range" min="260" max="640" value="350">640</nav>
<div id="tools"></div><div id="preview"></div>
<script>${built.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></html>`,
);
console.log(path);
