import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { Runtime } from "../src/runtime";
import { research } from "../src/researchView";
import { generateWork, comparisonMarkdown, saveReviewed, tagValues } from "../src/research";
import {
  publicAbstract,
  publicQuery,
  candidates,
  targets,
  reference,
  material,
  localMaterial,
  verifyMaterial,
  matches,
} from "../src/materials";
import { batch, detail } from "../src/batch";
const wait = () => new Promise((r) => setTimeout(r, 15));
const usage = { input: 16, output: 30, cached: 0, reasoning: 0, costUSD: null, estimated: false };
const source = "We observed changes in the attention scores of 240 participants during eight weeks.";
const summary = "该观察研究在八周内记录了参与者的注意力得分变化。";
const signal = new AbortController().signal;
function fixture() {
  const { document, window } = parseHTML("<html><body></body></html>");
  const proto = Object.getPrototypeOf(document.createElement("select"));
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value")!;
  if (!descriptor.set)
    Object.defineProperty(proto, "value", {
      ...descriptor,
      set(this: HTMLSelectElement, value: string) {
        const option = Array.from(this.options).find((o) => o.value === value);
        if (option) option.selected = true;
      },
    });
  const records = new Map<number, PaperItem>();
  const selected = { id: "m", baseURL: "https://mock.invalid", name: "Offline", model: "test" };
  const saved: number[] = [],
    requests: string[] = [],
    copies: string[] = [],
    prompts: string[] = [];
  function article(id: number, abstract = "", pdf = false) {
    const fields: Record<string, string> = {
      title: "Trial of attention and memory " + id,
      date: "2024",
      extra: "custom: keep",
      abstractNote: abstract,
    };
    const tags = [
      { tag: "Color", type: 0 },
      { tag: "Automatic", type: 1 },
    ];
    const item: PaperItem = {
      id,
      key: "R" + id,
      libraryID: 1,
      library: { libraryType: "user" },
      deleted: false,
      isRegularItem: () => !pdf,
      isPDFAttachment: () => pdf,
      isAttachment: () => pdf,
      isEditable: () => true,
      getAttachments: () =>
        Array.from(records.values())
          .filter((r) => r.parentID === id)
          .map((r) => r.id),
      getField: (k) => fields[k] || "",
      setField: (k, v) => {
        fields[k] = v;
      },
      saveTx: async () => {
        saved.push(id);
      },
      getTags: () => structuredClone(tags),
      addTag: (tag, type = 0) => {
        assert.ok(!tags.some((t) => t.tag === tag));
        tags.push({ tag, type });
        return true;
      },
      removeTag: (tag) => {
        tags.splice(
          tags.findIndex((t) => t.tag === tag),
          1,
        );
        return true;
      },
    };
    records.set(id, item);
    return item;
  }
  Object.assign(globalThis, {
    PathUtils: { profileDir: "mock", join: () => "" },
    Services: { logins: { findLogins: () => [] } },
    Zotero: {
      Items: { get: (id: number) => records.get(id) },
      Prefs: {
        get: (k: string) =>
          k.endsWith("config.v1") ? JSON.stringify({ profiles: [selected], tasks: {} }) : undefined,
      },
      Utilities: { Internal: { copyTextToClipboard: (s: string) => copies.push(s) } },
      Search: class {
        libraryID = 0;
        addCondition(field: string, op: string, v: string) {
          assert.ok(["DOI", "title"].includes(field));
          assert.equal(op, "contains");
          assert.ok(v);
        }
        async search() {
          assert.equal(this.libraryID, 1);
          return Array.from(records.keys());
        }
      },
    },
  });
  const runtime = new Runtime();
  runtime.ask = async (_, m, __, opt) => {
    assert.deepEqual(opt, { stream: false });
    requests.push(m[1].content);
    return {
      text: m[0].content.includes("推荐")
        ? '["Automatic","记忆训练","注意力","认知表现"]'
        : m[0].content.includes("对比表")
          ? '{"question":"注意力如何变化","method":"队列 | 对比","finding":"变化","limit":"<img src=x>"}'
          : summary,
      usage,
    };
  };
  window.confirm = (s?: string) => {
    prompts.push(s!);
    return true;
  };
  const click = (name: string, parent: ParentNode = document) => {
    const b = Array.from(parent.querySelectorAll("button")).find((b) => b.textContent === name);
    assert.ok(b, "missing " + name);
    b.click();
  };
  const set = (selector: string, value: string, event = "input") => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    assert.ok(field, selector);
    field.value = value;
    field.dispatchEvent(new window.Event(event));
  };
  return {
    article,
    window,
    document,
    runtime,
    selected,
    saved,
    requests,
    copies,
    prompts,
    click,
    set,
    records,
  };
}
test("empty abstract and mixed translation plans explain the skip and route only missing papers to review", async () => {
  const { article, runtime, document, click, requests, set, saved } = fixture();
  const target = article(1),
    normal = article(2, source),
    child = article(3, "", true);
  child.parentID = 2;
  const host = document.createElement("div");
  document.body.append(host);
  detail(host, target, runtime);
  assert.match(host.textContent!, /暂无原摘要/);
  assert.match(host.textContent!, /AI 生成中文摘要.*AI 推荐标签/);
  detail(host, normal, runtime);
  assert.match(host.textContent!, /翻译原摘要/);
  batch(runtime, document, [target, normal, child, target], "abstractNote");
  assert.match(document.querySelector(".pl-batch .pl-box")!.textContent!, /待翻译 1 条/);
  click("AI 生成中文摘要（1 篇无原摘要）");
  assert.equal(document.querySelectorAll(".pl-work-item").length, 1);
  click("生成预览");
  await wait();
  assert.equal(requests.length, 0);
  assert.match(document.querySelector(".pl-work-item [role=status]")!.textContent!, /粘贴/);
  set('[aria-label="粘贴材料"]', source);
  click("使用粘贴内容");
  click("生成预览");
  await wait();
  assert.equal(requests.length, 1);
  assert.ok(requests[0].includes(source));
  assert.equal(saved.length, 0);
  assert.equal(document.querySelector<HTMLTextAreaElement>('[aria-label="审阅中文摘要"]')!.value, summary);
  click("写入本篇");
  await wait();
  assert.equal(saved.length, 0);
  set('[aria-label="审阅中文摘要"]', "人工审阅后的中文摘要");
  set('[aria-label="摘要写入位置"]', "abstractNote", "change");
  click("写入本篇");
  await wait();
  assert.deepEqual(saved, [1]);
  assert.equal(target.getField("abstractNote"), "【AI 生成】人工审阅后的中文摘要");
  assert.equal(normal.getField("abstractNote"), source);
  assert.equal(target.getField("extra"), "custom: keep");
  await runtime.stop();
  assert.equal(document.querySelector(".pl-overlay"), null);
});
test("a same-library candidate requires an explicit choice, excludes DOI/year/library conflicts and is revalidated", async () => {
  const { article, runtime, document, requests, click, saved } = fixture();
  const a = article(1),
    b = article(2, source);
  const title = "Memory scores of participants";
  a.setField("title", title);
  a.setField("DOI", "https://doi.org/10.1234/abc");
  b.setField("title", "Memory scores: of participants");
  b.setField("DOI", "10.1234/ABC");
  for (const n of [3, 4, 5]) {
    const bad = article(n, source);
    bad.setField("title", title);
    if (n === 3) bad.setField("DOI", "10.1234/other");
    if (n === 4) bad.libraryID = 2;
    if (n === 5) bad.setField("date", "2020");
  }
  const target = reference(a);
  const get = b.getField;
  let reads = 0;
  b.getField = (k) => {
    if (k === "abstractNote") reads++;
    return get(k);
  };
  const found = await candidates(target, signal);
  assert.equal(reads, 0);
  assert.deepEqual(
    found.map((c) => c.info.identity.id),
    [2],
  );
  assert.ok(matches({ ...target.info, doi: "" }, { ...found[0].info, doi: "" }));
  research(runtime, document, [a], "summary");
  click("查找同库候选");
  await wait();
  assert.equal(requests.length, 0);
  assert.doesNotMatch(document.querySelector(".pl-candidates")!.textContent!, /We observed/);
  assert.equal(reads, 0);
  click("使用此来源");
  await wait();
  assert.equal(requests.length, 0);
  click("生成预览");
  await wait();
  assert.equal(requests.length, 1);
  assert.ok(requests[0].includes(source));
  const m = await localMaterial(target, found[0], signal);
  b.setField("abstractNote", "changed");
  await assert.rejects(saveReviewed(target, m, { kind: "extra", value: summary }, false, signal), /变化/);
  assert.deepEqual(saved, []);
  await runtime.stop();
});
test("PDF worker receives only the selected local attachment with a page limit, detects replacement and supports fallback", async () => {
  const { article, selected, runtime, requests } = fixture();
  const a = article(1),
    pdf = article(2, "", true),
    independent = article(3, "", true);
  pdf.parentID = 1;
  const { refs } = targets([a, pdf, pdf, independent]);
  assert.deepEqual(
    refs.map((r) => r.info.identity.id),
    [1, 3],
  );
  let modified = 1;
  Object.defineProperty(pdf, "attachmentModificationTime", { get: () => Promise.resolve(modified) });
  Zotero.PDFWorker = {
    getFullText: async (id: number, max: number) => {
      assert.equal(id, 2);
      assert.equal(max, 12);
      return { text: source.repeat(300) };
    },
  };
  const result = await generateWork(runtime, "summary", refs[0], selected, signal);
  assert.match(result.material.label, /PDF.*节选/);
  assert.equal(result.material.text.length, 12000);
  assert.ok(requests[0].includes(source));
  modified++;
  await assert.rejects(verifyMaterial(refs[0], result.material, signal), /变化/);
  delete Zotero.PDFWorker;
  Object.assign(independent, { attachmentText: Promise.resolve(source) });
  const m = await localMaterial(refs[1], refs[1], signal);
  assert.equal(m.text, source);
  await assert.rejects(
    saveReviewed(refs[1], m, { kind: "extra", value: summary }, false, signal),
    /普通文献/,
  );
  Object.assign(independent, { fileExists: async () => false });
  await assert.rejects(localMaterial(refs[1], refs[1], signal), /缺少 PDF/);
  await runtime.stop();
});
test("empty PDF, oversized files and cancellation cannot produce a title-only abstract", async (t) => {
  const { article, selected, runtime, requests } = fixture();
  const pdf = article(1, "", true),
    ref = reference(pdf);
  Zotero.PDFWorker = { getFullText: async () => ({ text: "" }) };
  await assert.rejects(generateWork(runtime, "summary", ref, selected, signal), /文字不足/);
  Object.assign(pdf, { getFilePathAsync: async () => "synthetic" });
  const original = (globalThis as any).IOUtils;
  t.after(() => {
    (globalThis as any).IOUtils = original;
  });
  Object.assign(globalThis, { IOUtils: { stat: async () => ({ size: 90 * 1024 * 1024, lastModified: 1 }) } });
  await assert.rejects(generateWork(runtime, "summary", ref, selected, signal), /64 MB/);
  delete pdf.getFilePathAsync;
  Zotero.PDFWorker = { getFullText: () => new Promise(() => {}) };
  const c = new AbortController();
  const pending = generateWork(runtime, "summary", ref, selected, c.signal);
  await wait();
  c.abort();
  await assert.rejects(pending, /取消/);
  assert.equal(requests.length, 0);
  await runtime.stop();
});
test("Crossref requires consent, sends DOI only, validates response identity and strips markup", async (t) => {
  const { article, runtime, document, window, click, requests, prompts } = fixture();
  const a = article(1);
  a.setField("DOI", "10.1234/SAMPLE");
  const work = {
    DOI: "10.1234/sample",
    title: [a.getField("title")],
    issued: { "date-parts": [[2024]] },
    abstract: "<jats:p>" + source + "</jats:p>",
  };
  let count = 0;
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    count++;
    assert.equal(url, "https://api.crossref.org/works/10.1234%2Fsample");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.body, undefined);
    assert.equal(opts.headers, undefined);
    return Response.json({ message: work });
  });
  research(runtime, document, [a], "summary");
  assert.equal(count, 0);
  const confirm = window.confirm;
  window.confirm = () => false;
  click("查公开摘要");
  await wait();
  assert.equal(count, 0);
  window.confirm = confirm;
  click("查公开摘要");
  await wait();
  assert.equal(count, 1);
  assert.match(prompts[0], /10.1234\/sample/);
  assert.equal(requests.length, 0);
  assert.equal(document.querySelector(".pl-candidates .pl-source-text")!.textContent, source);
  click("使用公开摘要");
  click("生成预览");
  await wait();
  assert.equal(requests.length, 1);
  assert.ok(requests[0].includes(source));
  assert.doesNotMatch(requests[0], /10.1234|jats/);
  const ref = reference(a);
  work.DOI = "10.1234/conflict";
  await assert.rejects(publicAbstract(ref, signal), /不符/);
  work.DOI = ref.info.doi;
  work.title = ["Wrong paper"];
  await assert.rejects(publicAbstract(ref, signal), /不符/);
  work.title = [ref.info.title];
  work.abstract = "";
  await assert.rejects(publicAbstract(ref, signal), /未收录/);
  await runtime.stop();
});
test("public title lookup filters ambiguous records, oversized responses, unsafe identifiers and rate limits", async (t) => {
  const { article } = fixture();
  const a = article(2);
  const ref = reference(a);
  const work = {
    DOI: "10.1234/xyz",
    title: [a.getField("title")],
    abstract: source,
    issued: { "date-parts": [[2024]] },
  };
  const mock = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(new URL(url).searchParams.get("query.title"), ref.info.title);
    return Response.json({ message: { items: [work, work] } });
  });
  await assert.rejects(publicAbstract(ref, signal), /多个/);
  mock.mock.mockImplementation(async () => new Response("", { status: 429 }));
  await assert.rejects(publicAbstract(ref, signal), /限流/);
  mock.mock.mockImplementation(async () => new Response("x".repeat(550000)));
  await assert.rejects(publicAbstract(ref, signal), /过大/);
  a.setField("title", "private@example.invalid");
  assert.throws(() => publicQuery(reference(a)));
  assert.throws(() => publicQuery(reference(article(7, "", true))));
});

test("reviewed summaries preserve unrelated fields, reject races, require group approval and roll back failed saves", async () => {
  const { article, saved } = fixture();
  const m = material(source, "手动粘贴");
  const a = article(1, source);
  a.library.libraryType = "group";
  const ref = reference(a);
  await assert.rejects(saveReviewed(ref, m, { kind: "extra", value: summary }, false, signal), /群组/);
  await assert.rejects(saveReviewed(ref, m, { kind: "abstractNote", value: summary }, true, signal), /保护/);
  const race = await Promise.allSettled(
    [1, 2].map(() => saveReviewed(ref, m, { kind: "extra", value: summary + "\nother: line" }, true, signal)),
  );
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.deepEqual(saved, [1]);
  assert.equal(
    a.getField("extra"),
    "custom: keep\nabstractTranslation: 【AI 生成】" + summary + " other: line",
  );
  assert.equal(a.getField("abstractNote"), source);
  const b = article(2),
    target = reference(b);
  b.setField("abstractNote", "hand edit");
  await assert.rejects(
    saveReviewed(target, m, { kind: "abstractNote", value: summary }, false, signal),
    /变化/,
  );
  b.setField("abstractNote", "");
  b.saveTx = async () => {
    throw Error("private");
  };
  await assert.rejects(
    saveReviewed(target, m, { kind: "abstractNote", value: summary }, false, signal),
    /保存失败/,
  );
  assert.equal(b.getField("abstractNote"), "");
  b.isEditable = () => false;
  await assert.rejects(saveReviewed(target, m, { kind: "extra", value: summary }, false, signal), /只读/);
});
test("tag review works with only a title, supports custom edits and appends without converting existing tags", async () => {
  const { article, runtime, document, click, set, saved, requests } = fixture();
  const a = article(1);
  research(runtime, document, [a], "tags");
  assert.match(document.querySelector(".pl-basis")!.textContent!, /仅题名/);
  click("生成预览");
  await wait();
  assert.equal(requests.length, 1);
  assert.equal(document.querySelectorAll(".pl-tag-list input[type=checkbox]").length, 3);
  click("取消全选");
  assert.ok(
    Array.from(document.querySelectorAll<HTMLInputElement>(".pl-tag-list input[type=checkbox]")).every(
      (b) => !b.checked,
    ),
  );
  click("全选");
  click("移除");
  set('[aria-label="编辑标签 1"]', "认知训练");
  set('[aria-label="自填标签"]', "#补充");
  click("添加");
  a.addTag!("认知表现", 1);
  assert.equal(saved.length, 0);
  click("追加本篇标签");
  await wait();
  assert.deepEqual(saved, [1]);
  assert.deepEqual(a.getTags!(), [
    { tag: "Color", type: 0 },
    { tag: "Automatic", type: 1 },
    { tag: "认知表现", type: 1 },
    { tag: "认知训练", type: 0 },
    { tag: "补充", type: 0 },
  ]);
  assert.equal(document.querySelector(".pl-tag-list"), null);
  await runtime.stop();
});
test("tag append deduplicates normalized values, supports standalone PDFs and rolls back only fresh additions", async () => {
  const { article, saved } = fixture();
  const a = article(4, "", true);
  const ref = reference(a);
  assert.deepEqual(tagValues(["Ｘ", "x", "a  b", "a b", "Color"], ["color"]), ["Ｘ", "a b"]);
  await saveReviewed(ref, undefined, { kind: "tags", values: ["automatic", "New", "ＮＥＷ"] }, false, signal);
  const tags = a.getTags!();
  assert.equal(tags.length, 3);
  assert.deepEqual(saved, [4]);
  a.saveTx = async () => {
    a.addTag!("concurrent");
    throw Error("failure");
  };
  await assert.rejects(
    saveReviewed(ref, undefined, { kind: "tags", values: ["temp"] }, false, signal),
    /保存失败/,
  );
  assert.deepEqual(a.getTags!(), [...tags, { tag: "concurrent", type: 0 }]);
  a.parentID = 2;
  await assert.rejects(
    saveReviewed(ref, undefined, { kind: "tags", values: ["not allowed"] }, false, signal),
    /切换/,
  );
});
test("all-empty translation panel offers generation instead of a zero progress readout; stale source is blocked", async () => {
  const { article, runtime, document, click, requests } = fixture();
  const paper = article(1);
  batch(runtime, document, [paper], "abstractNote");
  const panel = document.querySelector(".pl-batch .pl-box")!;
  assert.ok(panel.querySelector("progress")!.hidden);
  assert.ok(panel.querySelector<HTMLElement>("[role=status]")!.hidden);
  assert.match(panel.textContent!, /没有可翻译的原文/);
  paper.setField("abstractNote", source);
  click("AI 生成中文摘要（1 篇无原摘要）");
  assert.match(panel.querySelector("[role=status]")!.textContent!, /变化/);
  assert.ok(!panel.querySelector<HTMLElement>("[role=status]")!.hidden);
  assert.equal(requests.length, 0);
  await runtime.stop();
});
test("pending generation cannot follow a service change or use a moved child attachment", async () => {
  const { article, runtime, selected, requests } = fixture();
  const parent = article(1),
    child = article(2, "", true);
  child.parentID = 1;
  const ref = reference(parent);
  const first = { ...selected };
  Zotero.PDFWorker = {
    getFullText: async () => {
      selected.baseURL = "https://other.invalid";
      return { text: source };
    },
  };
  await assert.rejects(generateWork(runtime, "summary", ref, first, signal), /模型或服务已变化/);
  assert.equal(requests.length, 0);
  selected.baseURL = first.baseURL;
  child.parentID = 3;
  await assert.rejects(generateWork(runtime, "summary", ref, first, signal), /移动|切换/);
  assert.equal(requests.length, 0);
  await runtime.stop();
});
test("tag commits respect group approval, cancellation, queued edits and same-name automatic tags", async () => {
  const { article, saved, runtime } = fixture();
  const paper = article(1);
  paper.library.libraryType = "group";
  const target = reference(paper);
  const edit = { kind: "tags", values: ["自动分类"] } as const;
  await assert.rejects(
    saveReviewed(target, undefined, { ...edit, values: [...edit.values] }, false, signal),
    /群组/,
  );
  const c = new AbortController();
  const action = saveReviewed(target, undefined, { kind: "tags", values: ["自动分类"] }, true, c.signal);
  c.abort();
  await assert.rejects(action, /取消/);
  const pending = saveReviewed(target, undefined, { kind: "tags", values: ["自动分类"] }, true, signal);
  paper.addTag!("自动分类", 1);
  await assert.rejects(pending, /没有可追加/);
  assert.equal(paper.getTags!().at(-1)!.type, 1);
  assert.equal(saved.length, 0);
  await runtime.stop();
});
test("comparison preserves a missing row, escapes markdown, copies evidence and never writes to Zotero", async () => {
  const { article, document, runtime, copies, click, requests, saved } = fixture();
  const refs = [article(1, source), article(2), article(3, source)];
  research(runtime, document, refs, "compare");
  click("生成预览");
  await wait();
  assert.equal(requests.length, 2);
  assert.equal(document.querySelectorAll(".pl-comparison tbody tr").length, 3);
  assert.equal(document.querySelector(".pl-comparison img"), null);
  click("复制 Markdown 表格");
  assert.match(copies[0], /队列 \\\| 对比/);
  assert.match(copies[0], /原摘要/);
  assert.match(copies[0], /材料未说明/);
  assert.match(copies[0], /缺少材料/);
  assert.doesNotMatch(copies[0], /<img/);
  assert.equal(comparisonMarkdown([["a\nb"]]).split("\n").length, 3);
  assert.equal(saved.length, 0);
  click("关闭");
  research(runtime, document, [refs[0]], "compare");
  assert.match(document.querySelector(".pl-box")!.textContent!, /2–6/);
  await runtime.stop();
});
test("bounded two-worker generation retries only failed rows, stop discards late responses and cleans up", async () => {
  const { article, document, runtime, click } = fixture();
  const list = Array.from({ length: 5 }, (_, i) => article(i + 1, source));
  let live = 0,
    peak = 0,
    calls = 0;
  runtime.ask = async () => {
    const n = ++calls;
    peak = Math.max(peak, ++live);
    await wait();
    live--;
    if (n === 2) throw Error("hidden diagnostic");
    return { text: summary, usage };
  };
  research(runtime, document, list, "summary");
  click("生成预览");
  for (let i = 0; i < 30 && document.querySelectorAll(".pl-work-result textarea").length < 4; i++)
    await wait();
  assert.equal(peak, 2);
  assert.equal(calls, 5);
  assert.equal(document.querySelectorAll(".pl-work-result textarea").length, 4);
  assert.doesNotMatch(document.querySelector(".pl-box")!.textContent!, /hidden diagnostic/);
  click("重试失败及剩余项");
  await wait();
  await wait();
  assert.equal(calls, 6);
  assert.equal(document.querySelectorAll(".pl-work-result textarea").length, 5);
  click("关闭");
  research(runtime, document, list, "summary");
  click("生成预览");
  click("停止");
  await wait();
  await wait();
  assert.equal(document.querySelectorAll(".pl-work-result textarea").length, 0);
  await runtime.stop();
  assert.equal(document.querySelector(".pl-research"), null);
  assert.equal(runtime.active.size, 0);
});
