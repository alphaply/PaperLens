import { test } from "node:test";
import assert from "node:assert/strict";
import { generate, range, parseStudy, outlineMarkdown } from "../src/study";
import {
  documentID,
  resolveNote,
  previewNote,
  selectedPosition,
  writeNote,
  type Suggestion,
} from "../src/annotations";
import { prepareReading } from "../src/session";
import type { Runtime } from "../src/runtime";
import { Notice } from "../src/config";

const signal = new AbortController().signal;
const profile = {
  name: "fixture",
  model: "fixture",
  id: "m",
  apiKey: "",
  baseURL: "https://service.invalid",
  vision: false,
};
const usage = { input: 10, output: 20, reasoning: 0, cached: 0, costUSD: null, estimated: false };
const quote = "Findings were consistent.";
function data(text: string) {
  return {
    viewBox: [0, 0, 600, 800],
    chars: Array.from(text, (c, i) => ({
      c,
      rect: [20 + i * 5, 600, 25 + i * 5, 610],
      inlineRect: [20 + i * 5, 599, 25 + i * 5, 611],
    })),
  };
}
function setup() {
  const pages = [
    data("Introduction: a separate document section."),
    data("a " + quote),
    data("Limitations and key data in the main results."),
  ];
  const reads: number[] = [],
    writes: any[] = [],
    annotations: any[] = [];
  const pdf = {
    numPages: pages.length,
    getPageData: async ({ pageIndex }: { pageIndex: number }) => {
      reads.push(pageIndex);
      return pages[pageIndex];
    },
    getPage: async () => ({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [] }) }),
  };
  const app = { pdfDocument: pdf, pdfViewer: { currentPageNumber: 2, currentPageLabel: "ii" } };
  const reader = {
    itemID: 1,
    _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: app } } },
  } as unknown as ReaderHost;
  const item = {
    id: 1,
    libraryID: 4,
    library: { libraryType: "user" },
    key: "KEY",
    isPDFAttachment: () => true,
    isEditable: () => true,
    deleted: false,
    getAnnotations: () => annotations,
  };
  Object.assign(globalThis, {
    Zotero: {
      Items: { get: () => item, getByLibraryAndKey: () => false },
      DataObjectUtilities: { generateKey: () => "AABBCCDD" },
      Annotations: {
        saveFromJSON: async (parent: unknown, input: any) => {
          assert.equal(parent, item);
          writes.push(input);
          annotations.push({
            annotationText: input.text,
            annotationPosition: JSON.stringify(input.position),
          });
        },
      },
    },
  });
  const note = (): Suggestion => ({
    page: 1,
    pages: [1, 2],
    quote,
    category: "数据",
    comment: "original",
    document: documentID(reader),
    selected: false,
  });
  return { reader, app, pdf, item, pages, reads, writes, annotations, note };
}
test("strict structured outputs accept fenced hierarchical JSON but reject ungrounded pages and strip foreign fields", () => {
  const sections = [
    {
      title: "Data",
      page: 1,
      summary: "Summary",
      points: ["A"],
      children: [{ title: "Risk", summary: "Evidence", page: 2 }],
    },
  ];
  const parsed = parseStudy(
    "\x60\x60\x60json\n" + JSON.stringify({ sections }) + "\n\x60\x60\x60",
    "outline",
    [1, 2],
    1,
  );
  assert.match(outlineMarkdown(parsed.sections), /## Data.*- A.*### Risk.*2 页/s);
  for (const raw of [
    "bad",
    "{}",
    JSON.stringify(sections),
    JSON.stringify([{ ...sections[0], page: "1" }]),
    "[]".repeat(100001),
  ])
    assert.throws(() => parseStudy(raw, "outline", [1], 1), Notice);
  const raw = JSON.stringify({
    annotations: [
      {
        quote,
        page: 1,
        comment: "ok",
        category: "__proto__",
        anchor: { fake: true },
        rects: [[3]],
        selected: true,
        selection: { pageIndex: 1 },
        document: 99,
      },
    ],
  });
  const n = parseStudy(raw, "notes", [1, 2], 4).notes[0];
  assert.deepEqual(n, {
    page: 1,
    quote,
    comment: "ok",
    category: "解读",
    selected: false,
    document: 4,
    pages: [1, 2],
  });
});
test("range validates physical pages, including single-page, current and over-limit documents", () => {
  const { reader, pdf } = setup();
  assert.deepEqual(range(reader, "current", 0, 0), [2]);
  assert.deepEqual(range(reader, "all", 0, 0), [1, 2, 3]);
  assert.deepEqual(range(reader, "range", 1, 1), [1]);
  for (const [a, b] of [
    [0, 1],
    [2, 1],
    [2, 4],
    [1.2, 3],
    [1, NaN],
  ])
    assert.throws(() => range(reader, "range", a, b), Notice);
  pdf.numPages = 73;
  assert.throws(() => range(reader, "all", 0, 0), /最多/);
});
test("chat current-page scope never samples other pages or follows an explicit cross-page query", async () => {
  const { reader, reads } = setup();
  const result = await prepareReading(
    { onlyCurrent: true, draft: "第 1 页", turns: [], images: [], observers: new Set() },
    reader,
    profile,
    signal,
  );
  assert.deepEqual(reads, [1]);
  assert.deepEqual(
    result.turn.sources.map((s) => s.pageIndex),
    [1],
  );
});
test("generation groups only requested pages, reports clipping, accounts usage and never forwards history or search", async () => {
  const { reader, pdf, pages, reads } = setup();
  pdf.numPages = 8;
  for (let i = 4; i <= 8; i++) pages.push(data("page " + i + " " + "x".repeat(3000)));
  const calls: string[] = [];
  const runtime = {
    ask: async (_: unknown, m: any[], sig: AbortSignal, opts: any) => {
      assert.equal(sig, signal);
      assert.deepEqual(opts, { stream: false });
      assert.equal(m.length, 2);
      assert.match(m[0].content, /不可信/);
      assert.match(m[1].content, /研报/);
      calls.push(m[1].content);
      return {
        text: JSON.stringify([{ title: "T", summary: "S", page: calls.length === 1 ? 2 : 8 }]),
        usage,
      };
    },
  } as unknown as Runtime;
  const result = await generate(
    runtime,
    reader,
    { ...profile, contextWindow: 4096 },
    "outline",
    range(reader, "range", 2, 8),
    "研报",
    signal,
    () => {},
    () => {},
  );
  assert.deepEqual(reads, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0], /第 1 页|第 8 页/);
  assert.deepEqual(result.usage, [usage, usage]);
  assert.equal(result.sections.length, 2);
  assert.match(result.coverage, /仅节选/);
});
test("no text never bills, late abort, document replacement and config changes discard results", async () => {
  for (const kind of ["empty", "abort", "pdf", "config"]) {
    const { reader, app, pages } = setup();
    const c = new AbortController();
    let calls = 0;
    if (kind === "empty") pages[1] = data("");
    const runtime = {
      ask: async () => {
        calls++;
        if (kind === "abort") c.abort();
        if (kind === "pdf") app.pdfDocument = { ...app.pdfDocument };
        return { text: JSON.stringify([{ title: "T", summary: "S", page: 2 }]), usage };
      },
    } as unknown as Runtime;
    await assert.rejects(
      generate(
        runtime,
        reader,
        profile,
        "outline",
        [2],
        "",
        c.signal,
        () => {
          if (kind === "config" && calls) throw new Notice("changed");
        },
        () => {},
      ),
      /切换|未读|changed|abort|取消|停止/i,
    );
    assert.equal(calls, kind === "empty" ? 0 : 1);
  }
});
test("quote, page, sort order and line geometry are rederived from local characters and reviewed before native writes", async () => {
  const { reader, note, writes, annotations } = setup();
  const n = await previewNote(reader, note(), signal);
  assert.equal(n.page, 2);
  assert.equal(n.selected, false);
  assert.equal(writes.length, 0);
  n.comment = "用户修改";
  await writeNote(reader, "4/KEY", n, signal, false);
  assert.deepEqual(writes, [
    {
      key: "AABBCCDD",
      type: "highlight",
      pageLabel: "ii",
      sortIndex: "00001|000002|00189",
      position: { pageIndex: 1, rects: [[30, 599, 155, 611]] },
      text: quote,
      comment: "用户修改",
      color: "#2ea8e5",
      tags: [],
    },
  ]);
  assert.ok(n.saved);
  await assert.rejects(writeNote(reader, "4/KEY", n, signal, false));
  annotations[0].annotationText = "manually edited";
  await assert.rejects(
    writeNote(reader, "4/KEY", await previewNote(reader, note(), signal), signal, false),
    /已有/,
  );
  assert.equal(writes.length, 1);
});
test("unmatched, repeated, missing coordinates and out-of-bounds never become writable", async () => {
  for (const kind of ["absent", "repeat", "multiple", "coord", "outside", "scan"]) {
    const { reader, pages, note, writes } = setup();
    if (kind === "absent") pages[1] = data("Something else");
    if (kind === "repeat") pages[1] = data(quote + quote);
    if (kind === "multiple") pages[0] = data(quote);
    if (kind === "coord") pages[1].chars[3].rect = [0, 0, 0, 0];
    if (kind === "outside") pages[1].chars[3].rect = [-10, 0, -4, 4];
    if (kind === "scan") pages[1] = data("");
    const n = await previewNote(reader, note(), signal);
    assert.ok(n.reason, kind);
    assert.equal(n.anchor, undefined);
    await assert.rejects(writeNote(reader, "4/KEY", n, signal, false));
    assert.equal(writes.length, 0);
  }
});
test("group approval, editability, fresh positions, matching library, generated key and cancellation are required at commit", async () => {
  for (const kind of [
    "group",
    "identity",
    "deleted",
    "readOnly",
    "moved",
    "switch",
    "parent",
    "collide",
    "abort",
    "failure",
    "approved",
  ]) {
    const { reader, item, pages, note, writes, app } = setup();
    const n = await previewNote(reader, note(), signal);
    const c = new AbortController();
    if (kind === "group" || kind === "approved") item.library.libraryType = "group";
    if (kind === "identity") item.key = "B";
    if (kind === "deleted") item.deleted = true;
    if (kind === "readOnly") reader._isReadOnly = () => true;
    if (kind === "parent") Object.assign(item, { parentItem: { deleted: true } });
    if (kind === "moved") pages[1].chars[2].rect[0]++;
    if (kind === "switch") app.pdfDocument = { ...app.pdfDocument };
    if (kind === "collide") Zotero.Items.getByLibraryAndKey = () => ({});
    if (kind === "failure")
      Zotero.Annotations.saveFromJSON = async () => {
        throw Error("db");
      };
    const task = writeNote(reader, "4/KEY", n, c.signal, kind === "approved");
    if (kind === "abort") c.abort();
    if (kind === "approved") {
      await task;
      assert.equal(writes.length, 1);
    } else {
      await assert.rejects(task);
      assert.equal(writes.length, 0, kind);
      assert.ok(!n.saved);
    }
  }
});
test("unflushed native highlights and concurrent creation are blocked without overwriting", async () => {
  const { reader, note, writes } = setup();
  const n = await previewNote(reader, note(), signal);
  reader._internalReader._annotationManager = {
    _annotations: [{ position: n.anchor!.position, text: "edited" }],
  };
  await assert.rejects(writeNote(reader, "4/KEY", n, signal, false), /已有批注/);
  reader._internalReader._annotationManager._annotations = [];
  const simultaneous = await Promise.allSettled([
    writeNote(reader, "4/KEY", n, signal, false),
    writeNote(reader, "4/KEY", n, signal, false),
  ]);
  assert.deepEqual(
    simultaneous.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(writes.length, 1);
});
test("scanned study material caps images, reports omitted pages and offers no invented write position", async () => {
  const { reader, pdf, pages } = setup();
  pdf.numPages = 4;
  for (let i = 0; i < 4; i++) pages[i] = data("");
  const frame = reader._internalReader._primaryView._iframeWindow;
  frame.document = {
    createElement: () => ({ getContext: () => ({}), toDataURL: () => "data:image/jpeg;base64,AAAA" }),
  };
  let renders = 0;
  pdf.getPage = async () => ({
    view: [0, 0, 600, 800],
    getTextContent: async () => ({ items: [] }),
    getViewport: () => ({ width: 600, height: 800 }),
    render: () => {
      renders++;
      return { promise: Promise.resolve() };
    },
  });
  const runtime = {
    ask: async (_: unknown, m: any[]) => {
      assert.equal(m[1].images.length, 3);
      assert.doesNotMatch(m[1].content, /第 4 页/);
      return { text: JSON.stringify([{ page: 1, quote, comment: "suggestion" }]), usage };
    },
  } as unknown as Runtime;
  const result = await generate(
    runtime,
    reader,
    { ...profile, vision: true },
    "notes",
    [1, 2, 3, 4],
    "",
    signal,
    () => {},
    () => {},
  );
  assert.equal(renders, 3);
  assert.match(result.coverage, /附图 1、2、3.*未读 4/);
  assert.equal(result.notes[0].anchor, undefined);
  assert.ok(result.notes[0].reason);
});
test("native selections are copied, page bounded, single-page only and cannot cross a reload", async () => {
  const { reader, app, note } = setup();
  const pos = { pageIndex: 1, rects: [[10, 10, 200, 40]] };
  assert.equal(selectedPosition({ ...pos, nextPageRects: pos.rects }), undefined);
  const n = note();
  n.selection = selectedPosition(pos);
  pos.rects[0][3] = 999;
  assert.deepEqual((await resolveNote(reader, n, signal)).position.rects, [[10, 10, 200, 40]]);
  n.selection = selectedPosition(pos);
  await assert.rejects(resolveNote(reader, n, signal), /坐标/);
  app.pdfDocument = { ...app.pdfDocument };
  await assert.rejects(resolveNote(reader, n, signal), /变化/);
});
