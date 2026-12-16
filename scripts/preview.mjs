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
      isPDFAttachment: () => true,
      annotations: [],
      getAnnotations() {
        return this.annotations;
      },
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
      Items: { get: (id) => items[id - 1], getByLibraryAndKey: () => undefined },
      DataObjectUtilities: { generateKey: () => "DEMO" + String(++number).padStart(4, "0") },
      Annotations: {
        saveFromJSON: async (item, a) => {
          item.annotations.push({ annotationText: a.text, annotationPosition: JSON.stringify(a.position) });
          for (const paragraph of document.querySelectorAll("#paper p"))
            if (paragraph.textContent.includes(a.text)) {
              paragraph.style.background = a.color;
              paragraph.style.color = "#222";
              paragraph.title = a.comment;
            }
        },
      },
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
  let number = 0;
  const quotes = [
    "We followed 240 participants for eight weeks.",
    "Mean scores were 71.2 and 78.6 in the two groups.",
    "Self-reported sleep may introduce measurement error.",
  ];
  const runtime = new Runtime();
  runtime.ask = async (_, messages, signal, options) => {
    if (options?.stream === false && messages[0].content.includes("只返回合法 JSON")) {
      await wait(180);
      const page = Number(messages[1].content.match(/PDF 第 (\d+) 页/)[1]);
      const sections = [
        {
          title: "研究设计与人群",
          summary: "连续八周跟踪 240 名参与者，关注睡眠与工作记忆之间的关联。",
          page,
          points: ["记录每日睡眠时长", "比较两组工作记忆任务成绩"],
          children: [{ title: "测量方法", summary: "参与者填写睡眠日记，每周完成一次认知任务。", page }],
        },
        {
          title: "组间表现与关键数据",
          summary: "常规睡眠组平均得分高出 7.4 分。",
          page,
          points: ["短睡眠组 71.2 分", "常规睡眠组 78.6 分"],
        },
        { title: "证据边界", summary: "自报数据可能带来测量偏差，观察性研究无法推断因果。", page },
      ];
      const annotations = quotes.map((quote, i) => ({
        page,
        quote,
        category: ["方法", "数据", "风险"][i],
        comment: sections[i].summary,
      }));
      return {
        text: JSON.stringify(messages[0].content.includes("annotations") ? { annotations } : { sections }),
        usage,
      };
    }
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
        getPageData: async ({ pageIndex }) => ({
          viewBox: [0, 0, 700, 900],
          chars: (pageIndex === 1
            ? quotes
            : ["Page " + (pageIndex + 1) + " in the synthetic study of sleep and working memory."]
          ).flatMap((s, j) =>
            Array.from(s, (c, i) => ({
              c,
              rect: [45 + i * 8, 740 - j * 40, 53 + i * 8, 752 - j * 40],
              lineBreakAfter: i === s.length - 1,
            })),
          ),
        }),
        getPage: async () => ({
          view: [0, 0, 700, 900],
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
    _iframe: document.getElementById("paper"),
    _internalReader: { _lastView: { _iframeWindow: frame } },
    navigate: async ({ pageIndex }) => {
      document.getElementById("jump").textContent = "模拟定位至 PDF 第 " + (pageIndex + 1) + " 页";
    },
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
  const settings = document.getElementById("settings");
  const normalConfirm = window.confirm;
  function show(page) {
    settings.hidden = page !== "prefs";
    host.hidden = !settings.hidden;
    if (!settings.hidden) {
      if (!settings.childElementCount) preferences(settings, runtime);
      return;
    }
    reader.itemID = page === "empty" ? 1 : 2;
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
    const mode = ["outline", "notes"].includes(page) ? page : "chat";
    readers.reveal(reader, mode);
    if (mode !== "chat") {
      const panel = host.querySelector(".pl-" + mode);
      if (!panel.querySelector(".pl-results").childElementCount) {
        window.confirm = () => true;
        try {
          panel.querySelector(".pl-setup button").click();
        } finally {
          window.confirm = normalConfirm;
        }
      }
    }
  }
  for (const b of document.querySelectorAll("[data-page]")) b.onclick = () => show(b.dataset.page);
  document.getElementById("batch").onclick = () => batch(runtime, document, items, "title");
  show("example");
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
const path = join(tmpdir(), "paperlens-0.3.0-preview.html");
writeFileSync(
  path,
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'">
<title>纸镜 0.3.0 · 离线预览</title>
<style>:root{color-scheme:light dark}body{font:14px system-ui;background:light-dark(#eef1f7,#18191b);margin:12px}nav,#tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px}nav button{padding:5px 10px}[hidden]{display:none!important}#preview{display:flex;height:calc(100vh - 128px);min-height:320px;border:1px solid #80808044;background:Canvas;overflow:hidden}#paper{flex:1;overflow:auto;background:light-dark(#dde1e6,#23252b);padding:18px;box-sizing:border-box}#paper article{max-width:640px;margin:auto;padding:clamp(18px,4vw,64px);background:Canvas;font:17px/1.65 Georgia,serif}#paper small{font:12px system-ui;color:light-dark(#2863d6,#94baff)}#paper h1{font-size:1.85em;line-height:1.24}#paper h2{font-size:1.2em}#paper figure{display:grid;gap:12px;margin:25px 0}#paper figure b{color:white;background:#2863d6;padding:5px 12px}#settings{max-width:680px;margin:auto}#settings>.pl-prefs{background:Canvas;padding:15px;border-radius:15px}</style>
<nav>模拟数据 · 离线预览 <button data-page="empty">对话</button><button data-page="example">回答示例</button>
<button data-page="outline">AI 大纲</button><button data-page="notes">AI 批注</button>
<button id="batch">批量任务</button><button data-page="prefs">设置</button>拖动分隔线调整宽度 · 双击恢复</nav>
<div id="tools"><span id="jump">模拟 PDF · 第 2 / 4 页</span></div><div id="preview"><main id="paper"><article>
<small>RESEARCH ARTICLE　 /　 02</small><h1>Sleep duration and working memory</h1>
<p>We followed 240 participants for eight weeks. Participants logged daily sleep duration and completed a weekly cognitive task.</p>
<h2>Differences in working memory</h2><p>Mean scores were 71.2 and 78.6 in the two groups.</p>
<figure><b style="width:71%">71.2</b><b style="width:79%">78.6</b><small>Figure 1. Simulated mean scores by sleep duration.</small></figure>
<h2>Limitations</h2><p>Self-reported sleep may introduce measurement error.</p><p>We cannot draw causal conclusions from this observational design.</p>
</article></main></div><div id="settings" hidden></div>
<script>${built.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></html>`,
);
console.log(path);
