import assert from "node:assert/strict";
import { test } from "node:test";
import { currentPage, openPDF } from "../src/pdf";
import { prepareReading, reset, type Session, type Turn } from "../src/session";
const profile = {
  id: "demo",
  name: "demo",
  model: "m",
  apiKey: "",
  baseURL: "https://model.invalid",
  contextWindow: 4096,
};
const signal = new AbortController().signal;
const session = (draft = "解读当前页"): Session => ({ draft, images: [], turns: [], observers: new Set() });
function documentMock(pages: string[], current = 1) {
  const renders: any[] = [];
  const reads: number[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: (...args: any[]) => renders.push(args) }),
    toDataURL: () => "data:image/jpeg;base64,AAAA",
  };
  const page = {
    rotate: 90,
    getViewport: ({ scale, rotation }: any) => ({ width: 800 * scale, height: 600 * scale, rotation }),
    render: (options: any) => {
      renders.push(options);
      return { promise: Promise.resolve(), cancel() {} };
    },
  };
  const pdf = {
    numPages: pages.length,
    getPageData: async ({ pageIndex }: any) => {
      reads.push(pageIndex);
      return { chars: Array.from(pages[pageIndex], (u) => ({ u })) };
    },
    getPage: async (n: number) => ({
      ...page,
      getTextContent: async () => ({ items: [{ str: pages[n - 1] }] }),
    }),
  };
  const app = { pdfDocument: pdf, pdfViewer: { currentPageNumber: current, pagesRotation: 90 } };
  const frame = { document: { createElement: () => canvas }, PDFViewerApplication: app };
  const reader = {
    itemID: 1,
    _internalReader: {
      _lastView: { _iframeWindow: {} },
      _lastViewPrimary: false,
      _primaryView: { _iframeWindow: { PDFViewerApplication: { ...app, pdfDocument: {} } } },
      _secondaryView: { _iframeWindow: { wrappedJSObject: frame }, _getPageLabel: (i: number) => "s" + i },
    },
  } as unknown as ReaderHost;
  return { reader, app, pdf, frame, canvas, reads, renders, page };
}
test("active base split behind reading overlay, host chars and cross-compartment viewport", async (t) => {
  const { reader, reads, renders, canvas, frame } = documentMock(
    ["First page contains the abstract", "second text about populations"],
    2,
  );
  const calls: object[] = [];
  Object.assign(globalThis, {
    Components: {
      utils: {
        waiveXrays: (v: any) => v.wrappedJSObject ?? v,
        cloneInto: (obj: object, target: unknown) => {
          assert.equal(target, frame);
          calls.push(obj);
          return structuredClone(obj);
        },
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "Components");
  });
  const { turn, messages } = await prepareReading(session(), reader, profile, signal);
  assert.deepEqual(reads, [1, 0]);
  assert.equal(turn.sources[0].pageIndex, 1);
  assert.match(messages.at(-1)!.content, /第 2 页 · 文内 s1 · 当前页.*populations/s);
  const page = await currentPage(reader);
  const image = await page.render(signal);
  assert.equal(image.pageIndex, 1);
  assert.equal(renders[0].viewport.rotation, 180);
  assert.equal(renders[0].canvas, canvas);
  assert.equal(canvas.width, 0);
  assert.ok(calls.length >= 5);
});
test("standard text layer fallback and high DPI displayed canvas when offscreen rendering fails", async () => {
  const { reader, pdf, app, page, renders } = documentMock(["Standard text content fallback"]);
  Reflect.deleteProperty(pdf, "getPageData");
  assert.equal(await openPDF(reader).text(0, signal), "Standard text content fallback");
  page.render = () => {
    throw Error("compartment");
  };
  Object.assign(app.pdfViewer, {
    getPageView: () => ({ renderingState: 3, canvas: { width: 2400, height: 1800 } }),
  });
  await (await currentPage(reader)).render(signal, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.deepEqual(renders[0].slice(1, 5), [600, 450, 1200, 900]);
});
test("explicit distant page and relevant pages precede unrelated text, bounded scan, real sources only", async () => {
  const pages = Array.from({ length: 250 }, (_, i) =>
    ("Page " + (i + 1) + " scientific observations. ").repeat(180),
  );
  pages[126] = "Special target measurement 42 mg. " + pages[126];
  pages[3] = "Neutrino neutrino measurements 32. " + pages[3];
  const { reader, reads } = documentMock(pages, 8);
  const { turn, messages } = await prepareReading(session("第 127 页 Neutrino"), reader, profile, signal);
  assert.equal(reads[0], 126);
  assert.ok(reads.length <= 76);
  assert.deepEqual(
    turn.sources.slice(0, 3).map((s) => s.pageIndex),
    [126, 7, 0],
  );
  assert.ok(turn.sources.some((s) => s.pageIndex === 3));
  assert.ok(turn.sources.some((s) => s.pageIndex === 249));
  const body = messages.at(-1)!.content;
  for (const s of turn.sources) assert.ok(body.includes("PDF 第 " + (s.pageIndex + 1) + " 页"));
  assert.match(body, /Special target/);
  assert.ok(turn.budget!.used < profile.contextWindow * 0.8);
});
test("poor text attaches one physical page, skips duplicates, degrades visibly without vision", async () => {
  const { reader, renders } = documentMock(["Chapter one introduction and background", "�"]);
  const state = session("page 2");
  const one = await prepareReading(state, reader, profile, signal);
  assert.equal(one.messages.at(-1)?.images?.length, 1);
  assert.match(one.turn.reading!, /第 2 页扫描/);
  assert.doesNotMatch(JSON.stringify(one.turn), /base64/);
  assert.equal(state.images.length, 0);
  const no = await prepareReading(state, reader, { ...profile, vision: false }, signal);
  assert.equal(no.messages.at(-1)?.images?.length, 0);
  assert.match(no.turn.reading!, /图片能力已关闭/);
  state.images = [{ pageIndex: 1, url: "data:image/jpeg;base64,AAAA" }];
  const manual = await prepareReading(state, reader, profile, signal);
  assert.equal(manual.messages.at(-1)?.images?.length, 1);
  assert.equal(renders.length, 1);
});
test("autoRead off never traverses the frame, missing PDF is explicit and endpoints are isolated", async () => {
  const reader = {
    itemID: 7,
    get _internalReader() {
      throw Error("touched PDF");
    },
  } as unknown as ReaderHost;
  const state = session();
  await assert.rejects(prepareReading({ ...state, attachmentID: 99 }, reader, profile, signal), /不匹配/);
  state.autoRead = false;
  assert.match((await prepareReading(state, reader, profile, signal)).turn.reading!, /已关闭/);
  assert.match(
    (await prepareReading(session(), { itemID: 7 } as ReaderHost, profile, signal)).turn.reading!,
    /未就绪/,
  );
  state.endpoint = "https://previous.invalid";
  await assert.rejects(prepareReading(state, reader, profile, signal), /服务地址/);
});
test("attachment, document replacement and cancellation never return stale contents", async () => {
  for (const kind of ["attachment", "document", "stop"]) {
    const { reader, app, pdf } = documentMock(["private document text"]);
    const controller = new AbortController();
    pdf.getPageData = async () => {
      if (kind === "attachment") reader.itemID++;
      if (kind === "document") app.pdfDocument = { ...pdf };
      if (kind === "stop") {
        controller.abort();
        return new Promise(() => {});
      }
      return { chars: [{ u: "private document text" }] };
    };
    await assert.rejects(prepareReading(session(), reader, profile, controller.signal), /切换|取消/);
  }
});
test("local history keeps evidence and latest exchanges, accounts for web, images and prompt, reset removes all", async () => {
  const state = session("compare insulin outcomes");
  const turn = (i: number): Turn => ({
    question: i === 0 ? "insulin evidence" : "test " + i,
    answer: i === 0 ? "Result 92% significant." : "daily observations ".repeat(23),
    done: true,
    tools: [],
    rounds: [],
    sources: [],
  });
  state.turns = Array.from({ length: 45 }, (_, i) => turn(i));
  state.turns.push({ ...turn(46), answer: "interrupted answer", done: false });
  state.endpoint = profile.baseURL;
  const before = JSON.stringify(state);
  const { reader } = documentMock(["Experimental study with insulin."]);
  const { messages, turn: result } = await prepareReading(state, reader, profile, signal, {
    web: [{ title: "Source", text: "web excerpt", url: "https://source.invalid" }],
  });
  assert.equal(JSON.stringify(state), before);
  const raw = JSON.stringify(messages);
  assert.match(raw, /已压缩/);
  assert.match(raw, /92%/);
  assert.match(raw, /test 44/);
  assert.match(raw, /网页 1.*web excerpt/);
  assert.doesNotMatch(raw, /interrupted answer/);
  const b = result.budget!;
  assert.ok(b.compressed && b.used < profile.contextWindow * 0.8);
  assert.equal(b.used, b.prompt + b.input + b.history + b.document + b.web);
  assert.ok(b.web && b.document && b.history);
  reset(state);
  assert.equal(state.endpoint, undefined);
  assert.equal(state.turns.length, 0);
  state.selection = { text: "material".repeat(20000) };
  state.draft = "最后的问题";
  const small = await prepareReading(state, reader, { ...profile, contextWindow: 1024 }, signal);
  assert.ok(small.turn.budget!.used <= 798);
  assert.match(small.turn.question, /最后的问题/);
  assert.ok(small.turn.displayQuestion!.includes(state.selection.text));
  assert.ok(!small.messages.at(-1)!.content.includes(state.selection.text));
});
