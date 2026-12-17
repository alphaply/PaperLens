import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { Sessions, caption } from "../src/history";
import { noteHTML, pageLink, previewNote, transcript } from "../src/notebook";
import { expandPrompt } from "../src/commands";
import { quotedText } from "../src/threadView";
import type { Turn } from "../src/session";

function mocks() {
  const item = {
    id: 1,
    libraryID: 33,
    key: "ABCD1234",
    library: { libraryType: "user" },
    attachmentModificationTime: Promise.resolve(45),
    getField: (k: string) => (k === "title" ? "示例" : ""),
    isEditable: () => true,
  } as unknown as PaperItem;
  const files = new Map<string, string>();
  const writes: any[] = [];
  Object.assign(globalThis, {
    Zotero: {
      Items: { get: () => item },
      Groups: { getGroupIDFromLibraryID: () => 77 },
      Item: class {
        setNote(v: string) {
          Object.assign(this, { value: v });
        }
        async saveTx() {
          writes.push(this);
        }
      },
    },
    PathUtils: { join: (...s: string[]) => s.join("/"), profileDir: "profile" },
    IOUtils: {
      getChildren: async () => [...files.keys()],
      exists: async (p: string) => files.has(p),
      readJSON: async (p: string) => JSON.parse(files.get(p)!),
      writeJSON: async (p: string, d: object) => files.set(p, JSON.stringify(d)),
      remove: async (p: string) => files.delete(p),
    },
  });
  return { files, item, writes };
}
const turn = (answer = "test answer"): Turn => ({
  question: "test question",
  answer,
  done: true,
  tools: [],
  rounds: [],
  sources: [{ pageIndex: 2, label: "ii" }],
});
const path = "profile/paperlens-history-v1-33-ABCD1234.json";
test("persistent threads survive a restart with no images, partial streams, drafts, automatic material or web extracts", async () => {
  const { files, item } = mocks();
  const store = new Sessions();
  const s = store.get(item),
    b = s.book!;
  await b.ready;
  s.draft = "local draft";
  s.images = [{ pageIndex: 1, url: "data:image/jpeg;private" }];
  s.endpoint = "https://a.invalid";
  s.turns.push(
    {
      ...turn(),
      web: [{ title: "site", url: "https://site.invalid", text: "web extract" }],
      alternatives: [turn("older")],
    },
    { ...turn("unfinished"), done: false },
  );
  b.change();
  const id = s.id;
  b.open();
  assert.notEqual(id, s.id);
  s.endpoint = "https://b.invalid";
  s.turns.push(turn("second"));
  s.title = "second chat";
  b.change();
  b.open(undefined, true);
  s.draft = "temporary draft";
  s.turns.push(turn("secret"));
  b.change();
  await store.flush();
  const raw = files.get(path)!;
  assert.doesNotMatch(raw, /private|data:image|draft|web extract|unfinished|secret/);
  assert.match(raw, /older/);
  const restored = new Sessions().get({ ...item, attachmentModificationTime: Promise.resolve(46) });
  await restored.book!.ready;
  assert.equal(restored.book!.list().length, 2);
  assert.equal(caption(restored), "second chat");
  assert.equal(restored.endpoint, "https://b.invalid");
  assert.ok(restored.book!.stale);
  const first = restored.book!.list("test answer")[0];
  restored.book!.open(first);
  assert.equal(restored.id, id);
  assert.equal(restored.endpoint, "https://a.invalid");
  assert.equal(restored.turns.length, 1);
  assert.equal(restored.images.length, 0);
  assert.equal(restored.turns[0].alternatives?.[0].answer, "older");
  await restored.book!.flush();
});
test("temporary threads and forks remain memory-only, clearing respects file ownership", async () => {
  const { files, item } = mocks();
  const store = new Sessions(),
    s = store.get(item),
    b = s.book!;
  await b.ready;
  b.open(undefined, true);
  s.turns.push(turn());
  s.endpoint = "https://a.invalid";
  b.fork(1);
  assert.ok(s.temporary);
  await store.flush();
  assert.equal(files.size, 0);
  files.set("profile/paperlens-usage-v1.json", "keep");
  files.set("profile/paperlens-history-v1-9-OTHER.json", "other");
  await store.clearAll();
  assert.deepEqual([...files.values()], ["keep"]);
  assert.equal(s.turns.length, 0);
});
test("unreadable history is preserved unless explicitly cleared", async () => {
  const { files, item } = mocks();
  files.set(path, "broken");
  const store = new Sessions(),
    s = store.get(item),
    b = s.book!;
  await b.ready;
  assert.match(b.fault, /保留/);
  s.turns.push(turn());
  b.change();
  await store.flush();
  assert.equal(files.get(path), "broken");
  b.clear();
  await store.flush();
  assert.ok(!files.has(path));
});
test("failed writes warn, then retry and remove the selected saved thread", async () => {
  const { item, files } = mocks();
  const b = new Sessions().get(item).book!;
  await b.ready;
  const write = IOUtils.writeJSON;
  IOUtils.writeJSON = async () => {
    throw Error();
  };
  b.live.turns.push(turn());
  b.live.endpoint = "https://a.invalid";
  b.change();
  await b.flush();
  assert.match(b.fault, /写入失败/);
  IOUtils.writeJSON = write;
  await b.flush();
  assert.equal(b.fault, "");
  assert.ok(files.has(path));
  b.remove(b.live);
  await b.flush();
  assert.ok(!files.has(path));
});
test("commands expand only available, literal placeholders; quoted evidence is bounded", () => {
  const vars = { title: "{{selection}}", selection: "", page: "3", language: "中文" };
  assert.equal(expandPrompt("{{title}} / {{page}}", vars), "{{selection}} / 3");
  assert.throws(() => expandPrompt("{{selection}}", vars), /选文/);
  assert.throws(() => expandPrompt("{{constructor}}", vars), /变量/);
  assert.deepEqual(quotedText("段落「这是原始文献的一句话」及「这是原始文献的一句话」"), [
    "这是原始文献的一句话",
  ]);
});
test("notebook escapes HTML, uses group IDs and physical pages and skips unfinished turns", () => {
  const { item } = mocks();
  assert.equal(
    pageLink(item, { pageIndex: 2, label: "II" }),
    "zotero://open-pdf/library/items/ABCD1234?page=3",
  );
  item.library.libraryType = "group";
  assert.equal(pageLink(item, { pageIndex: 0 }), "zotero://open-pdf/groups/77/items/ABCD1234?page=1");
  const html = noteHTML("<title>", "**test**\n<img src='unsafe'>", [
    { url: "javascript:alert()", name: "click" },
  ]);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img|javascript:|<title>/);
  assert.doesNotMatch(transcript([turn(), { ...turn("private"), done: false }]), /private/);
});
test("note preview creates one child on explicit save and rechecks parent identity and permissions", async () => {
  const { item, writes } = mocks();
  const parent = { ...item, id: 2, key: "PARENT", isRegularItem: () => true };
  item.parentID = 2;
  Zotero.Items.get = (id: number) => (id === 2 ? parent : item);
  const { document } = parseHTML("<html><body></body></html>");
  function open() {
    previewNote(document, item, "笔记", "原文", [{ pageIndex: 1 }]);
    return Array.from(document.querySelectorAll<HTMLButtonElement>(".pl-notebook .pl-primary")).at(-1)!;
  }
  const save = open();
  assert.equal(writes.length, 0);
  save.click();
  save.click();
  await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].parentKey, "PARENT");
  assert.match(writes[0].value, /ABCD1234\?page=2/);
  const stale = open();
  parent.key = "CHANGED";
  stale.click();
  assert.equal(writes.length, 1);
  const denied = open();
  parent.isEditable = () => false;
  denied.click();
  assert.equal(writes.length, 1);
});
