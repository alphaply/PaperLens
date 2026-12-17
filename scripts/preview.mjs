import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { version } from "./package.mjs";
import { join } from "node:path";

// Standalone interactive demo. The real components use synthetic objects only.
// CSP and the fetch replacement independently prevent any outgoing requests.
function demo({ Readers, Runtime, batch, preferences, research, detail }) {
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
            effort: "high",
            contextWindow: 32768,
          },
        ],
        tasks: {},
        prompts: [{ name: "检查样本", text: "请检查《{{title}}》的样本是否具有代表性。" }],
        selectionThinking: "expanded",
      }),
    ],
  ]);
  const items = Array.from({ length: 18 }, (_, n) => {
    const fields = {
      title:
        n < 2
          ? "Sleep duration and working memory"
          : n === 2
            ? "A daily diary study of sleep and memory"
            : "A study of sleep duration and working memory " + (n + 1),
      date: "2024",
      abstractNote:
        n === 2
          ? "A diary study of 88 participants compared sleep quality with attention and working memory over four weeks."
          : "",
      DOI: n < 2 ? "10.1234/demo" : "",
    };
    const tags = [
      { tag: "文献阅读", type: 0 },
      { tag: "Sleep", type: 1 },
    ];
    return {
      id: n + 1,
      key: "demo-" + n,
      libraryID: 1,
      library: { libraryType: "user" },
      isRegularItem: () => n !== 17,
      parentID: n === 17 ? 2 : undefined,
      getAttachments: () => (n === 1 ? [18] : []),
      getTags: () => tags.slice(),
      addTag: (tag, type) => {
        tags.push({ tag, type });
        return true;
      },
      removeTag: (tag) => {
        const index = tags.findIndex((t) => t.tag === tag);
        if (index >= 0) tags.splice(index, 1);
        return index >= 0;
      },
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
    "- 样本量为 240 人，观察周期为 8 周。原句「We followed 240 participants for eight weeks.」",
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
      Search: class {
        addCondition() {}
        async search() {
          return [1, 2, 3];
        }
      },
      PDFWorker: {
        getFullText: async () => ({
          text: "We followed 240 participants for eight weeks. Mean working memory scores were 71.2 and 78.6. Self-reported sleep may introduce measurement error.",
        }),
      },
      Item: class {
        setNote(text) {
          this.text = text;
        }
        async saveTx() {
          document.getElementById("jump").textContent = "模拟笔记已保存 · " + this.text.length + " 字符";
        }
      },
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
    fetch: async (url) => {
      if (String(url).startsWith("https://api.crossref.org/works"))
        return Response.json({
          message: {
            title: [items[0].getField("title")],
            DOI: "10.1234/demo",
            published: { "date-parts": [[2024]] },
            abstract:
              "We followed 240 participants for eight weeks to examine sleep duration and working memory.",
          },
        });
      throw Error("Offline");
    },
  });
  let number = 0;
  const quotes = [
    "We followed 240 participants for eight weeks.",
    "Mean scores were 71.2 and 78.6 in the two groups.",
    "Self-reported sleep may introduce measurement error.",
  ];
  const excerpt =
    "We followed 240 participants for eight weeks. Participants logged daily sleep duration and completed a weekly cognitive task. " +
    "Mean scores were 71.2 and 78.6 in the two groups. Self-reported sleep may introduce measurement error. " +
    "The difference in performance does not establish causality. Future studies should use objective measurements and account for work schedules, stress and exercise.";
  const runtime = new Runtime();
  runtime.ask = async (_, messages, signal, options) => {
    if (messages[0].content.includes("中文文献阅读助手")) {
      await wait(200);
      const diary = messages[1].content.includes("diary");
      return {
        usage,
        text: messages[0].content.includes("推荐")
          ? JSON.stringify(["睡眠时长", "工作记忆", "认知表现", "纵向研究"])
          : messages[0].content.includes("对比表")
            ? JSON.stringify({
                question: diary ? "睡眠质量与注意力" : "睡眠时长与工作记忆",
                method: diary ? "睡眠日记" : "观察性随访",
                evidence: diary ? "88 人，4 周" : "240 人，8 周",
                finding: diary ? "材料未说明" : "两组均值相差 7.4 分",
                limit: diary ? "材料未说明" : "自报数据可能引入误差",
              })
            : diary
              ? "该研究以 88 名参与者的四周睡眠日记为依据，分析睡眠质量与注意力和工作记忆之间的关系。材料未报告具体结果。"
              : "模拟研究随访了 240 名参与者，观察睡眠时长和工作记忆的关系。观察周期为八周，结论需结合原文核对。",
      };
    }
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
    if (messages[1]?.content === excerpt || messages[0].content.startsWith("将下面的学术文本翻译")) {
      const long = messages[1].content === excerpt;
      const translation = long
        ? [
            "我们对 240 名参与者进行了为期八周的随访。参与者每天记录睡眠时长，并每周完成一项认知任务。",
            "两组的平均得分分别为 **71.2 分**和 **78.6 分**。参与者自行报告的睡眠时间可能引入测量误差。",
            "表现上的差异不能证明因果关系。未来的研究应采用客观测量方法，并考虑工作安排、压力水平和运动情况。",
          ].join("\n\n")
        : "睡眠时长与工作记忆的关系研究";
      if (options?.onThinking && !["deepseek", "none"].includes(options.translationEffort)) {
        const samples = long
          ? ["模拟状态 · 已收到选文。", "\n模拟状态 · 正在处理术语。", "\n模拟状态 · 即将返回正文。"]
          : ["模拟状态"];
        for (const sample of samples) {
          if (signal.aborted) throw Error();
          options.onThinking(sample);
          await wait(long ? 1150 : 320);
        }
      } else await wait(long ? 500 : 200);
      for (const part of translation.match(/[\s\S]{1,4}/g)) {
        if (signal.aborted) throw Error();
        options?.onText?.(part);
        await wait(long ? 155 : 360);
      }
      return { text: translation, usage };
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
  const toolbar = document.getElementById("selection");
  const event = {
    doc: document,
    reader,
    params: { annotation: { text: excerpt, position: { pageIndex: 1 } } },
    append: (n) => toolbar.append(n),
  };
  const slot = document.querySelector(".toolbar .end .custom-sections");
  readers.toolbar({
    ...event,
    append(n) {
      const wrap = document.createElement("div");
      wrap.className = "section";
      wrap.append(n);
      slot.prepend(wrap);
    },
  });
  const narrow = document.getElementById("narrow");
  narrow.onclick = () => {
    const active = document.getElementById("paper").classList.toggle("narrow");
    narrow.setAttribute("aria-pressed", String(active));
    narrow.textContent = active ? "恢复工具栏" : "紧凑工具栏";
  };
  const host = document.getElementById("preview");
  const settings = document.getElementById("settings");
  const normalConfirm = window.confirm;
  function show(page) {
    document.querySelector('.pl-answer [aria-label="关闭结果"]')?.click();
    settings.hidden = !["prefs", "tasks", "detail", "commands", "reading"].includes(page);
    host.hidden = !settings.hidden;
    if (!settings.hidden) {
      settings.replaceChildren();
      if (page === "detail") detail(settings, items[0], runtime);
      else preferences(settings, runtime, undefined, "", page === "prefs" ? "models" : page);
      return;
    }
    reader.itemID = page === "empty" ? 1 : 2;
    toolbar.replaceChildren();
    readers.selection(event);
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
    for (const update of state.observers) update();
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
  document.getElementById("stream").onclick = () => {
    if (host.hidden) show("example");
    toolbar.querySelector("button").click();
  };
  document.getElementById("batch").onclick = () => batch(runtime, document, items.slice(0, 16), "title");
  document.getElementById("toast").onclick = () => {
    batch(runtime, document, items.slice(0, 16), "title");
    const click = (name) =>
      Array.from(document.querySelectorAll(".pl-batch button"))
        .find((b) => b.textContent === name && !b.hidden)
        ?.click();
    click("继续新批次");
    click("开始翻译");
    click("转到后台");
  };
  for (const b of document.querySelectorAll("[data-work]"))
    b.onclick = () =>
      research(runtime, document, items.slice(0, b.dataset.work === "tags" ? 2 : 3), b.dataset.work);
  document.getElementById("empty-abstract").onclick = () =>
    batch(runtime, document, items.slice(0, 3), "abstractNote");
  show("example");
}
const built = await build({
  stdin: {
    contents:
      'import {Readers} from "./src/reader"; import {Runtime} from "./src/runtime"; import {batch,detail} from "./src/batch"; import {research} from "./src/researchView"; import {preferences} from "./src/preferences"; (' +
      demo.toString() +
      ")({Readers,Runtime,batch,preferences,research,detail});",
    resolveDir: process.cwd(),
    loader: "js",
  },
  platform: "browser",
  bundle: true,
  write: false,
  format: "iife",
  target: "es2022",
});
mkdirSync("dist", { recursive: true });
const path = join("dist", "PaperLens-" + version + "-preview.html");
writeFileSync(
  path,
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'">
<title>纸镜 ${version} · 离线预览</title>
<style>:root:has(.pl-mini) :is(button,progress){height:26px!important;max-height:26px!important}nav button{height:auto!important;max-height:none!important}:root{color-scheme:light dark}body{font:14px system-ui;background:light-dark(#eef1f7,#18191b);margin:12px}nav,#tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px}nav button{padding:5px 10px}[hidden]{display:none!important}#preview{display:flex;height:calc(100vh - 180px);min-height:320px;border:1px solid #80808044;background:Canvas;overflow:hidden}#paper{flex:1;min-width:0;overflow:auto;background:light-dark(#dde1e6,#23252b);box-sizing:border-box}
#preview[hidden],body:has(#preview[hidden]) #tools{display:none!important}
#paper .toolbar{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;box-sizing:border-box;padding:0 4px 0 8px;height:41px;border-bottom:1px solid #8884;background:light-dark(#f7f8fa,#282a2e);font:14px system-ui;color:light-dark(#474b51,#d9dce2);z-index:2}
#paper .toolbar :is(.start,.center,.end,.custom-sections){display:flex;align-items:center;gap:9px;white-space:nowrap}
#paper .toolbar .custom-sections{gap:3px;padding:0 3px}
#paper .toolbar .section{display:flex;align-items:center}
#paper .toolbar .start{font-variant-numeric:tabular-nums}
#paper .toolbar .center{gap:14px;font-size:16px}
#paper .toolbar .center i{width:15px;height:15px;border-radius:50%;background:#f6ca48;box-shadow:inset 0 0 0 1px #9995}
#paper .toolbar .plugin{font:bold 10px system-ui;color:#d3444e;padding:4px}
#paper.narrow .toolbar{max-width:350px}
#paper article{max-width:640px;margin:18px auto;padding:clamp(18px,4vw,64px);background:Canvas;font:17px/1.65 Georgia,serif}#paper small{font:12px system-ui;color:light-dark(#2863d6,#94baff)}#paper h1{font-size:1.85em;line-height:1.24}#paper h2{font-size:1.2em}#paper figure{display:grid;gap:12px;margin:25px 0}#paper figure b{color:white;background:#2863d6;padding:5px 12px}#settings{max-width:680px;margin:auto}#settings>.pl-root{background:Canvas;padding:15px;border-radius:15px}</style>
<nav>纸镜 ${version} · 离线预览 <button data-page="empty">对话</button><button data-page="example">回答示例</button>
<button data-page="outline">AI 大纲</button><button data-page="notes">AI 批注</button>
<button id="narrow" aria-pressed="false">紧凑工具栏</button><button id="toast">后台提醒 · 限高 26px</button><button id="batch">批量任务</button>
<button data-page="detail">空摘要详情</button><button id="empty-abstract">翻译原摘要</button><button data-work="summary">AI 中文摘要</button><button data-work="tags">AI 推荐标签</button><button data-work="compare">AI 文献对比</button><button data-page="commands">快捷指令</button><button data-page="reading">阅读与历史</button><button data-page="tasks">任务分配</button><button data-page="prefs">设置</button>拖动分隔线调整宽度 · 双击恢复</nav>
<div id="tools"><span id="jump">模拟 PDF · 第 2 / 4 页</span><span id="selection"></span><button id="stream">长选文流式翻译</button><small>模拟思考片段在正文到达时隐藏</small></div><div id="preview"><main id="paper">
<div class="toolbar" data-tabstop="1">
<div class="start" aria-hidden="true"><span>◧　−　＋　↔</span><span>2 / 4</span></div>
<div class="center" aria-hidden="true"><span>▰　U̲　T　✎</span><i></i><span>⌄</span></div>
<div class="end"><div class="custom-sections"><div class="section plugin">PDF</div></div>
<span id="appearance">Aa</span><svg width="20" height="20" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 12l5 5" stroke="currentColor" stroke-width="1.6"/></svg></div>
</div><article>
<small>RESEARCH ARTICLE　 /　 02</small><h1>Sleep duration and working memory</h1>
<p>We followed 240 participants for eight weeks. Participants logged daily sleep duration and completed a weekly cognitive task.</p>
<h2>Differences in working memory</h2><p>Mean scores were 71.2 and 78.6 in the two groups.</p>
<figure><b style="width:71%">71.2</b><b style="width:79%">78.6</b><small>Figure 1. Simulated mean scores by sleep duration.</small></figure>
<h2>Limitations</h2><p>Self-reported sleep may introduce measurement error.</p><p>We cannot draw causal conclusions from this observational design.</p>
</article></main></div><div id="settings" hidden></div>
<script>${built.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></html>`,
);
console.log(path);
