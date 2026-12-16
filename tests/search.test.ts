import { test } from "node:test";
import assert from "node:assert/strict";
import { listModels } from "../src/ai";
import { saveSearch, searchProvider, searchWeb, safeURL } from "../src/search";
import { serializeSettings, parseSettings, restoreSnapshot, createSnapshot } from "../src/sync";

const prefs = new Map(),
  store = new Map();
const profile = { name: "Demo", id: "demo", model: "test", baseURL: "https://model.invalid", apiKey: "" };
Object.assign(globalThis, {
  Zotero: { Prefs: { get: (k: string) => prefs.get(k), set: (k: string, v: string) => prefs.set(k, v) } },
  Services: {
    logins: {
      findLogins: (_: string, _form: null, realm: string) => (store.has(realm) ? [store.get(realm)] : []),
      addLoginAsync: async (v: any) => store.set(v.realm, v),
      modifyLogin: (_: any, v: any) => store.set(v.realm, v),
      removeLogin: (v: any) => store.delete(v.realm),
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
            public realm: string,
            public username: string,
            public password: string,
          ) {}
        };
      }
    },
  },
});
const signal = new AbortController().signal;
test("explicit selection, local secrets, POST bodies and fixed provider-specific auth", async (t) => {
  assert.equal(searchProvider(), undefined);
  await assert.rejects(searchWeb("draft", signal), /保存/);
  for (const name of ["Tavily", "Exa"] as const) await saveSearch(name, "offline-" + name);
  assert.equal(store.size, 2);
  assert.doesNotMatch(JSON.stringify([...prefs]), /offline/);
  const calls: any[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({
      results: [
        { url: "file:///test", content: "x" },
        { url: "https://name:pass@example.org", content: "x" },
        ...Array.from({ length: 12 }, (_, n) => ({
          title: "Citation",
          url: "https://article.invalid/" + n,
          ...(url.includes("exa.ai") ? { highlights: ["E".repeat(3000)] } : { content: "T".repeat(3000) }),
        })),
      ],
    });
  });
  for (const name of ["Tavily", "Exa"] as const) {
    await saveSearch(name, "");
    const results = await searchWeb("  only question ", signal);
    assert.equal(results.length, 5);
    assert.equal(results[0].url, "https://article.invalid/0");
    assert.equal(results[0].text, name[0].repeat(1200));
    const { url, init } = calls.at(-1);
    const tavily = name === "Tavily";
    assert.equal(url, tavily ? "https://api.tavily.com/search" : "https://api.exa.ai/search");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.deepEqual(
      JSON.parse(init.body),
      tavily
        ? { query: "only question", max_results: 5, search_depth: "basic" }
        : { query: "only question", numResults: 5, contents: { highlights: true } },
    );
    assert.equal(init.headers.Authorization, tavily ? "Bearer offline-Tavily" : undefined);
    assert.equal(init.headers["x-api-key"], tavily ? undefined : "offline-Exa");
  }
  await saveSearch("Exa", null);
  assert.equal(store.size, 1);
  assert.equal(searchProvider(), undefined);
  await saveSearch("Tavily", "");
  assert.equal(searchProvider(), "Tavily");
  await saveSearch("Tavily", null);
});
test("redirections, unsafe links, oversize streams, sanitized diagnostics, abort and timeout", async (t) => {
  for (const bad of [
    "//host",
    "data:,x",
    "javascript:1",
    "https://u:p@h",
    "http://x\\@y",
    "https://example.org\n",
  ])
    assert.equal(safeURL(bad), undefined);
  await saveSearch("Tavily", "offline");
  let mode = "redirect";
  t.mock.method(globalThis, "fetch", async () => {
    if (mode === "redirect") return { redirected: true };
    if (mode === "large") return new Response("x".repeat(524289));
    if (mode === "error") throw Error("private string");
    return new Promise(() => {});
  });
  await assert.rejects(searchWeb("q", signal), /重定向/);
  mode = "large";
  await assert.rejects(searchWeb("q", signal), /过大/);
  mode = "error";
  await assert.rejects(searchWeb("q", signal), /连接或响应异常/);
  mode = "stall";
  const c = new AbortController();
  const request = searchWeb("q", c.signal);
  c.abort();
  await assert.rejects(request, /取消/);
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn: () => void) => timer(fn, 1));
  await assert.rejects(searchWeb("q", signal), /超时/);
});
test("window metadata accepted only in range, sync projections round-trip and never include keys", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [
        { id: "a", context_length: 128000 },
        { id: "b", context_window: "4096" },
        { id: "c", max_model_len: 1.5 },
      ],
    }),
  );
  const models = await listModels(profile, signal);
  assert.deepEqual(
    models.map((m) => m.contextWindow),
    [128000, 4096, undefined],
  );
  const local = { profiles: [{ ...profile, apiKey: "private", contextWindow: 8192 }], tasks: {} };
  const wire = serializeSettings(local);
  assert.doesNotMatch(wire, /private|apiKey/);
  assert.equal(parseSettings(wire).profiles[0].contextWindow, 8192);
  assert.deepEqual(restoreSnapshot(createSnapshot(local)), parseSettings(wire));
  for (const invalid of [0, 1.5, 1e9, "4096", {}, null])
    assert.throws(() => parseSettings(wire.replace("8192", JSON.stringify(invalid))));
});
