import test from "node:test";
import assert from "node:assert/strict";
import {
  createSnapshot, createWebDAV, diffSettings, parseSettings, restoreSnapshot, serializeSettings, SyncError,
} from "../../src/sync/index";

const profile = {
  id: "a", name: "主模型", baseURL: "https://example.org/api/v1", model: "provider/model",
  effort: "high", effortEnabled: true, vision: false, tools: true,
};
const clean = {
  profiles: [profile], tasks: { chat: "a", image: "a", translate: "a" }, targetLanguage: "简体中文",
  prompts: [{ name: "翻译", text: "请翻译\n{{text}}" }], glossary: [{ source: "work", target: "功" }],
};

test("内网 HTTP 模型可同步和还原，WebDAV 接受显式 HTTP 地址", () => {
  for (const baseURL of [
    "http://10.23.0.8/v1", "http://172.31.255.255/v1", "http://192.168.20.21/custom",
    "http://100.64.0.0:8123/v1", "http://100.127.255.255/v1",
  ]) {
    const local = { ...clean, profiles: [{ ...profile, baseURL: baseURL + "///", apiKey: "fake-key" }] };
    const canonical = { ...clean, profiles: [{ ...profile, baseURL }] };
    const wire = serializeSettings(local);
    const snapshot = createSnapshot(local);
    assert.doesNotMatch(wire + snapshot, /apiKey|fake-key/);
    assert.deepEqual(parseSettings(wire), canonical);
    assert.deepEqual(restoreSnapshot(snapshot), canonical);
    assert.deepEqual(diffSettings(local, canonical), { changes: [], needsCredentials: [] });
    assert.deepEqual(diffSettings(clean, canonical).needsCredentials, ["a"]);
    assert.doesNotThrow(() => createWebDAV({ baseURL, username: "fixture", password: "fake-password" }));
  }
});

test("empty task selections and effort from the host preserve model defaults", () => {
  const saved = {
    profiles: [{ ...profile, effort: "" }],
    tasks: { translate: "", chat: "a", image: "" },
  };
  const canonical = { profiles: saved.profiles, tasks: { chat: "a" } };
  assert.deepEqual(parseSettings(serializeSettings(saved)), canonical);
  assert.deepEqual(diffSettings(saved, canonical).changes, []);
  const defaults = { profiles: saved.profiles, tasks: { translate: "", chat: "", image: "" } };
  assert.deepEqual(parseSettings(serializeSettings(defaults)).tasks, {});
  assert.deepEqual(restoreSnapshot(createSnapshot(defaults)).tasks, {});
});

test("whitelist rebuilds all levels and offline snapshots contain no local secrets", () => {
  const extra = {
    price: { input: 999, output: 888 }, apiKey: "KEY", headers: { Authorization: "AUTH" },
    webdav: { username: "user", password: "PWD" }, chats: ["secret"], stats: { total: 2 },
    images: ["private"], path: "D:\\local", cache: [1], toJSON: () => "LEAK",
  };
  const local = {
    ...clean, ...extra, profiles: [{ ...profile, ...extra }], tasks: { ...clean.tasks, ...extra },
    prompts: [{ ...clean.prompts[0], ...extra }], glossary: [{ ...clean.glossary[0], ...extra }],
  };
  const wire = serializeSettings(local);
  assert.deepEqual(JSON.parse(wire), { version: 1, settings: clean });
  assert.deepEqual(parseSettings(wire), clean);
  const snapshot = createSnapshot(local);
  assert.doesNotMatch(snapshot, /KEY|AUTH|PWD|secret|LEAK|price|cache|stats|webdav|images|path/);
  local.profiles[0].name = "已更改";
  assert.deepEqual(restoreSnapshot(snapshot), clean);
  assert.throws(() => parseSettings(snapshot), { code: "format" });
  assert.throws(() => restoreSnapshot(wire), { code: "format" });
  assert.throws(() => restoreSnapshot(snapshot.replace('"version":1', '"version":0')), { code: "version" });
  assert.throws(() => restoreSnapshot(snapshot.replace('"name":', '"apiKey":"x","name":')), { code: "format" });
});

test("rejects unknown, malformed, polluted, ambiguous or oversized input", () => {
  const wire = serializeSettings(clean);
  for (const settings of [
    {}, null, { ...clean, apiKey: "x" }, { ...clean, profiles: [profile, profile] },
    { ...clean, tasks: { chat: "unknown" } }, { ...clean, tasks: { debug: "a" } },
    { ...clean, prompts: [{ name: "t", text: "x", headers: {} }] },
    { ...clean, glossary: [{ source: "x", target: {} }] },
    ...[{ id: "__proto__" }, { id: "constructor" }, { tools: 1 }, { model: [] }, { apiKey: "x" },
      { name: "\0" }, { effort: {} }, { baseURL: "" }].map(p => ({ ...clean, profiles: [{ ...profile, ...p }] })),
  ]) assert.throws(() => parseSettings(JSON.stringify({ version: 1, settings })), SyncError);
  for (const raw of ["", "{", "null", "[]", wire.replace('"tasks":{', '"tasks":{"__proto__":{"pwned":1},'),
    wire.replace('"settings":{', '"settings":{"constructor":{"prototype":{"pwned":1}},')]) {
    assert.throws(() => parseSettings(raw), SyncError);
  }
  assert.equal(Object.hasOwn(Object.prototype, "pwned"), false);
  const prompts = Array(6).fill({ name: "x", text: "译".repeat(64000) });
  assert.throws(() => serializeSettings({ ...clean, prompts }), { code: "size" });
});

test("no credentials, redirects through path normalization, or untrusted schemes in either URL", () => {
  for (const baseURL of [
    "https://a:b@example.org", "https://@example.org", "https://example.org?token=KEY",
    "https://example.org?", "https://example.org#", "https://example.org/%3Fkey=KEY",
    "https://host/%2e./x", "https://example.org\\@evil", "https://example.org/\n",
    "javascript:alert(1)", "file:///tmp/x", "data:text/plain,x", "http://localhost.evil", "http://example.org",
    "http://100.128.0.0", "http://172.15.255.255", "http://100.64.0.1.test", "http://10.0.1",
  ]) {
    const settings = { ...clean, profiles: [{ ...profile, baseURL }] };
    assert.throws(() => serializeSettings(settings), { code: "address" });
    assert.throws(() => parseSettings(JSON.stringify({ version: 1, settings })), { code: "address" });
    if (baseURL.startsWith("http://")) {
      assert.doesNotThrow(() => createWebDAV({ baseURL, username: "u", password: "p" }));
      continue;
    }
    assert.throws(() => createWebDAV({ baseURL, username: "u", password: "p" }), { code: "address" });
  }
});

test("address changes including a path on the same origin require credentials, with no key in diff", () => {
  const local = { ...clean, profiles: [{ ...profile, apiKey: "SECRET" }] };
  const remote = { ...clean, profiles: [{ ...profile, baseURL: "https://example.org/api/v2" },
    { ...profile, id: "b" }], glossary: [] };
  const diff = diffSettings(local, remote);
  assert.deepEqual(diff.needsCredentials, ["a", "b"]);
  assert.deepEqual(diff.changes.map(change => change.field), ["profiles", "glossary"]);
  assert.doesNotMatch(JSON.stringify(diff), /SECRET/);
  assert.deepEqual(diffSettings(local, clean), { changes: [], needsCredentials: [] });
});

test("translation controls and display policy are whitelisted, legacy snapshots stay compatible",()=>{
  const local={...clean,translationEffort:"deepseek",selectionThinking:"expanded"} as const;
  const dirty={...local,thinking:{type:"disabled"},answer:"private",reasoning_content:"private",temporary:"private"};
  const wire=serializeSettings(dirty);
  assert.doesNotMatch(wire+createSnapshot(dirty),/private|disabled|temporary|reasoning_content/);
  assert.deepEqual(parseSettings(wire),local);
  assert.deepEqual(restoreSnapshot(createSnapshot(local)),local);
  assert.deepEqual(restoreSnapshot(createSnapshot(clean)),clean);
  assert.deepEqual(diffSettings(clean,local).changes.map(c=>c.field),["translationEffort","selectionThinking"]);
  assert.deepEqual(diffSettings(clean,local).needsCredentials,[]);
  for(const extra of [{translationEffort:"__proto__"},{translationEffort:{type:"disabled"}},{translationEffort:"custom:"+"a".repeat(25)},{translationEffort:"custom:bad\nvalue"},{selectionThinking:"secret"},{selectionThinking:true},{thinking:{}}]){
    assert.throws(()=>parseSettings(JSON.stringify({version:1,settings:{...clean,...extra}})),SyncError);
  }
});
