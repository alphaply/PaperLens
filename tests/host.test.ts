import { test } from "node:test";
import assert from "node:assert/strict";
import { address, hydrate, saveProfile, removeProfile, settings, writeSettings } from "../src/config";
import { candidates, replaceTranslation, snapshot, translation, undo, write } from "../src/library";
import { Ledger, describe, sum } from "../src/usage";
import { Runtime, itemTool } from "../src/runtime";
import { currentPage, geometry } from "../src/pdf";
import { Sessions, prepare, reset } from "../src/session";
import type { Profile, Usage } from "../src/ai";

let stored = "",
  saved: any,
  disk: unknown;
const profile: Profile = {
  id: "a",
  name: "Reader",
  model: "local",
  apiKey: "test-secret-1",
  baseURL: "https://example.test/v1",
};
const fields: Record<string, string> = {
  title: "Test sample",
  abstractNote: "Only an abstract",
  extra: "Citation Key: key1\r\nNotes: $1",
};
const item: PaperItem = {
  id: 1,
  key: "A",
  libraryID: 1,
  library: { libraryType: "user" },
  deleted: false,
  isRegularItem: () => true,
  isEditable: () => true,
  getField: (k) => fields[k] || "",
  setField: (k, v) => {
    fields[k] = v;
  },
  saveTx: async () => {},
};
Object.assign(globalThis, {
  Zotero: {
    Prefs: {
      get: () => stored,
      set: (_: string, v: string) => {
        stored = v;
      },
    },
    Items: { get: () => item },
    Utilities: { randomString: () => "req" },
  },
  Services: {
    logins: {
      findLogins: () => (saved ? [saved] : []),
      addLoginAsync: async (v: unknown) => {
        saved = v;
      },
      modifyLogin: (_: unknown, v: unknown) => {
        saved = v;
      },
      removeLogin: () => {
        saved = null;
      },
    },
  },
  Components: {
    interfaces: {},
    Constructor: class {
      constructor() {
        return class {
          constructor(
            _: string,
            _form: null,
            _realm: string,
            public username: string,
            public password: string,
          ) {}
        };
      }
    },
  },
  PathUtils: { profileDir: "test", join: () => "/fake" },
  IOUtils: {
    exists: async () => !!disk,
    readJSON: async () => disk,
    writeJSON: async (_: string, data: unknown) => {
      disk = structuredClone(data);
    },
  },
});

test("credentials are local, path-bound, removed on delete and never serialized", async () => {
  await saveProfile(profile, { chat: "a" });
  assert.equal(hydrate(settings().profiles[0]).apiKey, profile.apiKey);
  assert.doesNotMatch(stored, /apiKey|test-secret/);
  assert.equal(hydrate({ ...profile, baseURL: "https://example.test/v2" }).apiKey, "");
  assert.equal(hydrate({ ...profile, baseURL: "https://other.test/v1" }).apiKey, "");
  for (const url of [
    "http://example.test",
    "https://key@example.test",
    "https://example.test?token=x",
    "file:///tmp",
  ])
    assert.throws(() => address(url));
  await saveProfile({ ...profile, apiKey: "new-secret", model: "two" }, { chat: "a" });
  assert.equal(settings().profiles.length, 1);
  assert.equal(hydrate(profile).apiKey, "new-secret");
  removeProfile(profile.id);
  assert.equal(saved, null);
  assert.deepEqual(settings(), { profiles: [], tasks: {} });
  writeSettings({ profiles: [profile], tasks: {} });
  assert.doesNotMatch(stored, /secret|apiKey/);
});
test("Extra compatibility preserves other lines and blocks model-generated fields", () => {
  const extra = "Citation Key: 1\r\nTitleTranslation:  原译名\r\nabstractTranslation: 摘要\r\nOther: test";
  assert.equal(translation(extra, "title"), "原译名");
  assert.equal(translation(extra, "abstractNote"), "摘要");
  assert.equal(replaceTranslation(extra, "title", "新译\nDOI: $1"), extra.replace("原译名", "新译 DOI: $1"));
  assert.throws(() => replaceTranslation(extra + "\ntitleTranslation: duplicate", "title", "new"));
  assert.equal(
    candidates(
      [
        item,
        item,
        { ...item, key: "B", getField: () => "纯中文标题" },
        { ...item, key: "C", getField: (k) => (k === "extra" ? extra : "english") },
      ],
      "title",
    ).length,
    1,
  );
});
test("write rechecks snapshot, cancellation, group rights and reversible changes", async () => {
  const signal = new AbortController().signal;
  const job = snapshot(item, "title");
  fields.extra += "\nnew text";
  await assert.rejects(write(job, "译文", signal), /手动/);
  fields.extra = job.extra;
  fields.title = "changed";
  await assert.rejects(write(job, "译文", signal), /手动/);
  fields.title = job.text;
  item.library.libraryType = "group";
  await assert.rejects(write(job, "译文", signal), /权限/);
  item.library.libraryType = "user";
  await assert.rejects(write(job, "译文", AbortSignal.abort()), /取消/);
  const change = await write(job, "译文", signal);
  assert.equal(fields.extra, job.extra + "\r\ntitleTranslation: 译文");
  fields.extra += "x";
  await assert.rejects(undo(change), /手动/);
  fields.extra = change.after;
  await undo(change);
  assert.equal(fields.extra, job.extra);
  assert.equal(fields.title, job.text);
});
test("S7 missing tokens never mask actual USD, including zero, and partial costs stay explicit", async () => {
  const ledger = new Ledger();
  await ledger.init();
  const usage: Usage = {
    input: 0,
    output: 0,
    cached: 0,
    reasoning: 0,
    estimated: false,
    costUSD: null,
    missing: true,
  };
  ledger.add("a", "r1", usage);
  assert.doesNotMatch(ledger.summary(), /已知部分|\$0/);
  for (const costUSD of [0, 0.15]) {
    const row = { ...usage, costUSD };
    assert.equal(sum([row]).costUSD, costUSD);
    assert.ok(describe(row).includes("实报 $" + costUSD));
    assert.match(describe(row), /未知/);
    ledger.add("a", "r2", row);
  }
  assert.match(ledger.summary(), /费用未知.*已知部分 实报 \$0.15/);
  const charged = { ...usage, input: 50, missing: false, costUSD: 1, estimateUSD: 0.5 };
  ledger.add("a", "r3", charged);
  await ledger.flush();
  const restored = new Ledger();
  await restored.init();
  assert.equal(restored.rows.length, 4);
  assert.match(describe(restored.rows[3]), /实报 \$1.*估计 \$0.5/);
});
test("real chat adapter records each tool round once, with a restricted reference and no content in ledger", async (t) => {
  disk = undefined;
  const runtime = new Runtime();
  await runtime.ledger.init();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    calls.push(String(init.body));
    const first = calls.length === 1;
    const message = first
      ? {
          tool_calls: [
            { id: "a", type: "function", function: { name: "current_reference", arguments: "{}" } },
          ],
        }
      : { content: "test-answer" };
    return Response.json({
      choices: [{ message, finish_reason: first ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 3, cost: 0.003 },
    });
  });
  const log: string[] = [];
  const response = await runtime.ask(
    profile,
    [{ role: "user", content: "test-prompt" }],
    new AbortController().signal,
    { stream: false, item, onTool: (name) => log.push(name) },
  );
  await runtime.ledger.flush();
  assert.deepEqual(log, ["current_reference"]);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0], /Test sample/);
  assert.match(calls[1], /Test sample/);
  assert.doesNotMatch(calls[1], /Only an abstract|Citation Key/);
  assert.equal(runtime.ledger.rows.length, 2);
  assert.equal(response.usage.costUSD, 0.006);
  assert.equal(sum(runtime.ledger.rows).input, 8);
  assert.doesNotMatch(JSON.stringify(disk), /test-answer|test-secret|test-prompt|Test sample/);
  await assert.rejects(itemTool(item).run({ id: 2 }));
});
test("sessions isolate attachment and library, and never resend previous image bytes", () => {
  const s = new Sessions();
  const a = s.get(item);
  a.images = [{ pageIndex: 7, url: "data:image/jpeg;base64,AAAA", label: "6" }];
  a.draft = "Read table";
  const { turn, messages } = prepare(a);
  assert.equal(messages.at(-1)?.images?.length, 1);
  assert.equal(turn.sources[0].pageIndex, 7);
  assert.doesNotMatch(JSON.stringify(turn), /base64/);
  a.images = [];
  a.turns.push(turn);
  assert.equal(s.get({ ...item, libraryID: 2 }).turns.length, 0);
  assert.equal(s.get({ ...item, key: "B" }).turns.length, 0);
  turn.done = true;
  turn.answer = "test";
  assert.doesNotMatch(JSON.stringify(prepare(a)), /base64/);
  assert.equal(s.get(item).turns[0].answer, "test");
  reset(a);
  assert.equal(a.turns.length, 0);
});
test("PDF.js crop fixes page and rotation, applies offsets at render scale and releases the canvas", async () => {
  let rendered: any;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({}),
    toDataURL: () => "data:image/jpeg;base64,AAAA",
  };
  const viewer = { currentPageNumber: 8, pagesRotation: 90 };
  const frame = {
    document: { createElement: () => canvas },
    PDFViewerApplication: {
      pdfViewer: viewer,
      pdfDocument: {
        getPage: async (number: number) => {
          assert.equal(number, 8);
          return {
            rotate: 0,
            getViewport: ({ scale, rotation }: { scale: number; rotation: number }) => ({
              width: 900 * scale,
              height: 600 * scale,
              rotation,
            }),
            render: (args: unknown) => {
              rendered = args;
              return { promise: Promise.resolve() };
            },
          };
        },
      },
    },
  };
  const pdf = await currentPage({
    _internalReader: { _lastView: { _iframeWindow: frame, _getPageLabel: () => "6" } },
  } as unknown as ReaderHost);
  viewer.currentPageNumber = 9;
  const rect = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  const result = await pdf.render(new AbortController().signal, rect, 1800);
  assert.equal(result.pageIndex, 7);
  assert.equal(result.label, "6");
  assert.deepEqual(rendered.transform, [1, 0, 0, 1, -900, -1200]);
  assert.equal(rendered.viewport.rotation, 90);
  assert.equal(canvas.width, 0);
  assert.throws(() => geometry(600, 900, { ...rect, x: 0.8 }, 2200));
});
