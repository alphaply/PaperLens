import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { batch, progress, TranslationTask } from "../src/batch";
import { plan, columnTitle, write, undo } from "../src/library";
import { Runtime } from "../src/runtime";

const prefs = new Map();
const items = new Map<number, PaperItem>();
const refreshed: number[] = [];
Object.assign(globalThis, {
  Zotero: {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (k: string, v: unknown) => prefs.set(k, v),
      clear: (k: string) => prefs.delete(k),
    },
    Items: { get: (id: number) => items.get(id) },
    Notifier: {
      trigger: async (action: string, type: string, ids: number[]) => {
        assert.equal(action, "refresh");
        assert.equal(type, "item");
        refreshed.push(...ids);
      },
    },
  },
  Services: { logins: { findLogins: () => [] } },
  PathUtils: { profileDir: "mock", join: () => "mock" },
});
prefs.set(
  "extensions.paperlens.config.v1",
  JSON.stringify({
    profiles: [{ name: "Test", model: "fake", id: "demo", baseURL: "https://demo.invalid" }],
    tasks: {},
  }),
);
const usage = { input: 4, output: 1, cached: 0, reasoning: 0, costUSD: null, estimated: false };
function item(id: number, attachment = false) {
  const fields: Record<string, string> = {
    title: attachment ? "Full Text" : "Research " + id,
    abstractNote: "Abstract " + id,
  };
  const it: PaperItem = {
    id,
    key: "K" + id,
    libraryID: 2,
    library: { libraryType: "user" },
    deleted: false,
    isRegularItem: () => !attachment,
    isEditable: () => true,
    isAttachment: () => attachment,
    isPDFAttachment: () => attachment,
    attachmentFilename: attachment ? "Research article " + id + ".pdf" : undefined,
    getField: (k) => fields[k] || "",
    setField: (k, v) => {
      fields[k] = v;
    },
    saveTx: async () => {},
  };
  items.set(id, it);
  return it;
}
test("standalone attachment uses local title with filename fallback, stable identity, refresh, stale protection and undo", async () => {
  const pdf = item(1, true);
  pdf.setField = () => assert.fail("must never edit attachment");
  pdf.saveTx = async () => assert.fail("must never save attachment");
  const { jobs } = plan([pdf, pdf], "title");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].text, "Research article 1");
  const change = await write(jobs[0], "测试译名", new AbortController().signal);
  assert.equal(columnTitle({ ...pdf }), "测试译名");
  assert.equal(columnTitle({ ...pdf, libraryID: 7 }), "");
  assert.equal(plan([pdf], "title").jobs.length, 0);
  const source = pdf.attachmentFilename;
  pdf.attachmentFilename = "Changed.pdf";
  assert.equal(columnTitle(pdf), "");
  await assert.rejects(undo(change), /手动/);
  pdf.attachmentFilename = source;
  assert.equal(columnTitle(pdf), "测试译名");
  await undo(change);
  assert.equal(columnTitle(pdf), "");
  assert.deepEqual(refreshed, [1, 1]);
  assert.equal(plan([pdf], "abstractNote").skipped.get("独立 PDF 没有摘要"), 1);
  pdf.setField = () => {};
  const named = { ...pdf, getField: () => "Real publication" };
  assert.equal(plan([named], "title").jobs[0].text, "Real publication");
});
test("children resolve to parents once, unsupported, deleted and read-only items have explicit reasons", () => {
  const parent = item(2),
    child = item(3, true);
  child.parentID = parent.id;
  const result = plan(
    [
      child,
      parent,
      { ...child, deleted: true },
      { ...parent, isEditable: () => false },
      { ...child, parentID: undefined, isPDFAttachment: () => false },
    ],
    "title",
  );
  assert.deepEqual(
    result.jobs.map((j) => j.id),
    [2],
  );
  assert.equal(result.skipped.size, 4);
});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
test("bounded parallel starts with serialized writes, isolated failure, retry, approval and rollback", async () => {
  const runtime = new Runtime();
  const all = [10, 11, 12, 13, 14].map((i) => item(i));
  all[4].library.libraryType = "group";
  let outstanding = 0,
    peak = 0,
    writing = 0,
    maxWrites = 0,
    attempts = 0;
  for (const it of all)
    it.saveTx = async () => {
      maxWrites = Math.max(maxWrites, ++writing);
      await wait(45);
      writing--;
    };
  const task = new TranslationTask(runtime, all, "title");
  assert.equal(task.concurrency, 3);
  task.concurrency = 2;
  let start!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  runtime.ask = async (_, m) => {
    attempts++;
    peak = Math.max(peak, ++outstanding);
    if (outstanding === 2) start();
    await ready;
    outstanding--;
    if (m[1].content === "Research 11" && attempts <= 5) throw Error("mock");
    return { text: "译文", usage };
  };
  await Promise.all([task.execute("run"), task.execute("run")]);
  assert.equal(peak, 2);
  assert.equal(maxWrites, 1);
  assert.equal(attempts, 5);
  assert.equal(task.pending.length, 1);
  assert.equal(task.changes.length, 3);
  assert.equal(task.approvals.length, 1);
  assert.equal(all[4].getField("extra"), "");
  assert.equal(new TranslationTask(runtime, [], "title").concurrency, 2);
  await task.execute("run");
  assert.equal(attempts, 6);
  assert.equal(task.pending.length, 0);
  all[4].isEditable = () => false;
  await task.execute("approve");
  assert.equal(task.approvals.length, 1);
  assert.equal(all[4].getField("extra"), "");
  all[4].isEditable = () => true;
  await task.execute("approve");
  assert.equal(task.changes.length, 5);
  assert.equal(columnTitle(all[4]), "译文");
  await task.execute("undo");
  assert.ok(all.every((it) => !columnTitle(it)));
  await runtime.stop();
});
test("stop during a serialized write commits only the in-flight operation and blocks queued writes", async () => {
  const runtime = new Runtime();
  const all = [20, 21, 22].map((i) => item(i));
  const task = new TranslationTask(runtime, all, "title");
  task.concurrency = 3;
  runtime.ask = async () => ({ text: "翻译", usage });
  let finish!: () => void;
  const queued = new Promise<void>((resolve) => {
    finish = resolve;
  });
  all[0].saveTx = () => queued;
  const done = task.execute("run");
  await wait(250);
  task.running!.abort();
  finish();
  await done;
  assert.equal(task.changes.length, 1);
  assert.equal(task.pending.length, 2);
  assert.equal(all[1].getField("extra"), "");
  await task.execute("undo");
  assert.equal(all[0].getField("extra"), "");
  await runtime.stop();
});
test("window unload stops unpaid queued work and allows inspection after reopening", async () => {
  const runtime = new Runtime();
  const { window, document } = parseHTML("<html><body></body></html>");
  const other = parseHTML("<html><body></body></html>").document;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  runtime.ask = async () => {
    calls++;
    await gate;
    return { text: "discard", usage };
  };
  const selected = [item(40), item(41)];
  batch(runtime, document, selected, "title");
  document.querySelector<HTMLButtonElement>(".pl-primary")!.click();
  window.dispatchEvent(new window.Event("unload"));
  release();
  await wait(15);
  assert.equal(calls, 1);
  assert.equal(document.querySelector(".pl-overlay"), null);
  assert.ok(selected.every((it) => !columnTitle(it)));
  progress(runtime, other);
  assert.match(other.querySelector(".pl-box")!.textContent!, /已停止/);
  await runtime.stop();
  assert.equal(other.querySelector(".pl-overlay"), null);
});

test("toast never inherits native button or progress sizing, keyboard dismiss keeps job alive", async () => {
  const { document, window } = parseHTML(
    "<html><head><style>button,progress{height:22px!important}</style></head><body></body></html>",
  );
  const runtime = new Runtime();
  const paper = item(50);
  let resolve!: () => void;
  let active!: AbortSignal;
  runtime.ask = async (_, __, s) => {
    active = s;
    await new Promise<void>((r) => {
      resolve = r;
    });
    return { text: "后台翻译", usage };
  };
  batch(runtime, document, [paper], "title");
  const click = (name: string) =>
    Array.from(document.querySelectorAll("button"))
      .find((b) => b.textContent === name)!
      .click();
  click("开始翻译");
  click("转到后台");
  const toast = document.querySelector<HTMLElement>(".pl-toast")!;
  assert.equal(toast.localName, "div");
  assert.equal(toast.hasAttribute("title"), false);
  assert.equal(toast.querySelector("button,progress,[title]"), null);
  assert.match(toast.textContent!, /处理中.*0 \/ 1.*剩余 1/);
  const bar = toast.querySelector('[role="progressbar"]')!;
  assert.equal(bar.getAttribute("aria-valuenow"), "0");
  const open = toast.querySelector<HTMLElement>('[aria-label="打开翻译进度"]')!;
  assert.equal(open.getAttribute("tabindex"), "0");
  open.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Enter" }));
  assert.equal(document.querySelector(".pl-mini"), null);
  click("转到后台");
  toast
    .querySelector<HTMLElement>('[aria-label="关闭提醒"]')!
    .dispatchEvent(Object.assign(new window.Event("keydown"), { key: " " }));
  assert.ok(document.querySelector(".pl-mini[hidden]"));
  assert.equal(active.aborted, false);
  resolve();
  await wait(20);
  assert.equal(columnTitle(paper), "后台翻译");
  assert.equal(bar.getAttribute("aria-valuenow"), "1");
  progress(runtime, document);
  assert.match(document.querySelector(".pl-box")!.textContent!, /已写入 1/);
  await runtime.stop();
  assert.equal(document.querySelector(".pl-overlay"), null);
});
test("background progress remains operable, reopens in another document and cleans up on runtime stop", async () => {
  const runtime = new Runtime();
  const { document } = parseHTML("<html><body></body></html>");
  const other = parseHTML("<html><body></body></html>").document;
  const article = item(31);
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  runtime.ask = async () => {
    await gate;
    return { text: "译文", usage };
  };
  const click = (doc: Document, name: string) =>
    Array.from(doc.querySelectorAll("button"))
      .find((b) => b.textContent === name)!
      .click();
  batch(runtime, document, [article], "title");
  click(document, "开始翻译");
  click(document, "转到后台");
  assert.ok(document.querySelector(".pl-mini .pl-box[hidden]"));
  progress(runtime, other);
  assert.ok(!document.querySelector(".pl-overlay"));
  assert.ok(other.querySelector(".pl-box:not([hidden])"));
  complete();
  await wait(10);
  assert.match(other.querySelector(".pl-toast")!.textContent!, /100%/);
  click(other, "撤销本批写入");
  await wait(10);
  assert.equal(columnTitle(article), "");
  await runtime.stop();
  assert.ok(!other.querySelector(".pl-overlay"));
});
