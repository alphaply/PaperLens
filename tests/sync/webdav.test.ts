import test from "node:test";
import assert from "node:assert/strict";
import { createWebDAV, restoreSnapshot, serializeSettings, SyncError, MAX_BYTES } from "../../src/sync/index";
import { folder, mockDAV, path } from "./server";

const local = {
  profiles: [{ id: "one", name: "模型", model: "m", baseURL: "https://example.org/v1", apiKey: "PRIVATE" }],
  tasks: { translate: "one" }, targetLanguage: "中文",
  prompts: [{ name: "译", text: "请翻译" }], glossary: [{ source: "lens", target: "透镜" }],
  history: ["PRIVATE"], headers: { Authorization: "PRIVATE" },
};
const wire = serializeSettings(local);

test("test and preview stay read-only until explicit single-level directory creation", async t => {
  const { options, calls, mode, files } = await mockDAV(t);
  const dav = createWebDAV(options);
  mode.folder = false;
  await assert.rejects(dav.test(), { code: "directory" });
  await assert.rejects(dav.preview(local), { code: "directory" });
  assert.deepEqual(calls.map(c => c.method), ["GET", "PROPFIND", "GET", "PROPFIND"]);
  assert.equal(mode.folder, false);
  assert.equal(await dav.createDirectory(), undefined);
  assert.equal(mode.folder, true);
  assert.equal(calls.length, 5);
  assert.equal(calls[4].method, "MKCOL");
  assert.equal(calls[4].url, folder);
  assert.equal(calls[4].body, "");
  assert.equal(await dav.test(), null);
  assert.equal((await dav.preview(local)).remote, null);
  assert.equal(calls.filter(c => c.method === "MKCOL").length, 1);
  assert.equal(files.size, 0);
});

test("an existing folder requires a successful depth-zero PROPFIND and preserves its contents", async t => {
  const { options, calls, files } = await mockDAV(t);
  files.set(path, { body: wire, etag: '"old"' });
  await createWebDAV(options).createDirectory();
  assert.deepEqual(calls.map(c => [c.method, c.url]), [["MKCOL", folder], ["PROPFIND", folder]]);
  assert.equal(calls[1].headers.depth, "0");
  assert.deepEqual(files.get(path), { body: wire, etag: '"old"' });
});

test("missing parent and unsupported methods give manual instructions without creating ancestors", async t => {
  const { options, calls, mode } = await mockDAV(t);
  const dav = createWebDAV(options);
  for (const status of [404, 409, 501, 405]) {
    calls.length = 0;
    mode.handle = (_, res) => { res.writeHead(status).end("PRIVATE"); return true; };
    await assert.rejects(dav.createDirectory(), {
      code: "directory", status, message: /手动.*PaperLens/,
    });
    assert.deepEqual(calls.map(c => c.method), status === 405 ? ["MKCOL", "PROPFIND"] : ["MKCOL"]);
    assert.ok(calls.every(c => c.url === folder));
  }
});

test("directory authentication and permission failures stay sanitized, including PROPFIND", async t => {
  const { options, calls, mode } = await mockDAV(t);
  const dav = createWebDAV(options);
  for (const method of ["MKCOL", "PROPFIND"]) {
    for (const status of [401, 403]) {
      calls.length = 0;
      mode.handle = (call, res) => {
        if (call.method !== method) return false;
        res.writeHead(status, "PRIVATE").end("PRIVATE");
        return true;
      };
      await assert.rejects(dav.createDirectory(), error => {
        assert.ok(error instanceof SyncError);
        assert.equal(error.code, "auth");
        assert.equal(error.status, status);
        assert.doesNotMatch(String(error), /PRIVATE|用户|密/);
        return true;
      });
      assert.deepEqual(calls.map(c => c.method), method === "MKCOL" ? ["MKCOL"] : ["MKCOL", "PROPFIND"]);
    }
  }
});

test("directory creation respects cancellation before and during MKCOL without retry", async t => {
  const { options, calls, mode } = await mockDAV(t);
  const dav = createWebDAV(options);
  const cancelled = { code: "cancelled", name: "AbortError" };
  await assert.rejects(dav.createDirectory(AbortSignal.abort("PRIVATE")), cancelled);
  assert.equal(calls.length, 0);
  const controller = new AbortController();
  mode.handle = (_, res) => {
    controller.abort("PRIVATE");
    res.writeHead(405).end();
    return true;
  };
  await assert.rejects(dav.createDirectory(controller.signal), cancelled);
  assert.deepEqual(calls.map(c => c.method), ["MKCOL"]);
});

test("native UTF-8 Basic, non-mutating test, exact preview, conditional creation and pull", async t => {
  const { options, files, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  assert.equal(await dav.test(), null);
  const review = await dav.preview(local);
  assert.equal(review.remote, null);
  assert.equal(calls.some(c => c.method === "PUT"), false);
  const result = await dav.upload(review);
  assert.equal(result.status, "uploaded");
  assert.equal(result.baseline.version, 1);
  assert.equal(result.baseline.url, options.baseURL + "PaperLens/settings.v1.json");
  assert.equal(result.baseline.etag, files.get(path)?.etag);
  assert.deepEqual([...files.keys()], [path]);
  assert.equal(files.get(path)?.body, wire);
  const auth = "Basic " + Buffer.from("用户:密:碼🔑", "utf8").toString("base64");
  for (const c of calls) {
    assert.equal(c.headers.authorization, auth);
    assert.doesNotMatch(c.body, /PRIVATE|用户|密|Authorization|history/);
  }
  const puts = calls.filter(c => c.method === "PUT" && c.url === path);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].headers["if-none-match"], "*");
  assert.equal(puts[0].headers["if-match"], undefined);
  const mac = await createWebDAV(options).preview({ profiles: [], tasks: {} });
  assert.deepEqual(mac.remote, result.baseline);
  assert.deepEqual(mac.needsCredentials, ["one"]);
  assert.deepEqual(mac.remote?.settings.prompts, local.prompts);
  assert.deepEqual(mac.remote?.settings.glossary, local.glossary);
  assert.doesNotMatch(JSON.stringify(mac), /PRIVATE/);
  await assert.rejects(dav.upload(review), { code: "preview" });
});

test("competing updates use original strong ETag and keep both sides on 412", async t => {
  const { options, files, calls } = await mockDAV(t);
  files.set(path, { body: wire, etag: '"start"' });
  const a = createWebDAV(options), b = createWebDAV(options);
  const first = await a.preview({ ...local, targetLanguage: "English" });
  const other = await b.preview({ ...local, targetLanguage: "日本語" });
  assert.equal((await a.upload(first)).status, "uploaded");
  const conflict = await b.upload(other);
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.local.targetLanguage, "日本語");
  assert.equal(conflict.latest?.remote?.settings.targetLanguage, "English");
  assert.deepEqual(conflict.latest?.changes, [{ field: "targetLanguage", local: "日本語", remote: "English" }]);
  assert.match(files.get(path)!.body, /English/);
  assert.deepEqual(calls.filter(c => c.url === path && c.method === "PUT").map(c => c.headers["if-match"]),
    ['"start"', '"start"']);
});

test("confirmed pull rechecks the local copy, backs it up and never transfers an API key", async t => {
  const { options, files, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  const remote = { ...local, profiles: [{ ...local.profiles[0], baseURL: "https://other.example/v1" }] };
  files.set(path, { body: serializeSettings(remote), etag: '"v1"' });
  mode.etags = "weak";
  const review = await dav.preview(local);
  assert.throws(() => dav.pull(review, { ...local, tasks: {} }), { code: "preview" });
  const result = dav.pull(review, local);
  assert.deepEqual(result.needsCredentials, ["one"]);
  assert.equal(result.settings.profiles[0].baseURL, "https://other.example/v1");
  assert.equal(serializeSettings(restoreSnapshot(result.backup)), wire);
  assert.deepEqual(result.baseline, review.remote);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|apiKey/);
  assert.equal(local.profiles[0].baseURL, "https://example.org/v1");
  assert.throws(() => dav.pull(review, local), { code: "preview" });
  assert.ok(calls.every(c => c.method === "GET"));
});

test("failed read-back cannot advance the baseline or silently retry the PUT", async t => {
  const { options, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  const review = await dav.preview(local);
  mode.handle = (c, res) => {
    if (c.url !== path || c.method !== "GET") return false;
    res.writeHead(200, { ETag: '"raced"' }).end(serializeSettings({ ...local, targetLanguage: "other" }));
    return true;
  };
  await assert.rejects(dav.upload(review), { code: "verify" });
  await assert.rejects(dav.upload(review), { code: "preview" });
  assert.equal(calls.filter(c => c.url === path && c.method === "PUT").length, 1);
  assert.equal(local.targetLanguage, "中文");
});

test("cancellation during the server probe prevents a settings write", async t => {
  const { options, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  const review = await dav.preview(local);
  const controller = new AbortController();
  mode.handle = (c, res) => {
    if (c.method !== "PUT") return false;
    controller.abort("PRIVATE");
    res.end();
    return true;
  };
  await assert.rejects(dav.upload(review, controller.signal), { code: "cancelled" });
  assert.equal(calls.some(c => c.url === path && c.method === "PUT"), false);
});

test("create race with damaged new remote remains a conflict without overwriting it", async t => {
  const { options, files } = await mockDAV(t);
  const dav = createWebDAV(options);
  const review = await dav.preview(local);
  files.set(path, { body: "{", etag: '"other"' });
  const result = await dav.upload(review);
  assert.equal(result.status, "conflict");
  assert.equal(result.latest, null);
  assert.equal(result.error?.code, "format");
  assert.equal(result.local.targetLanguage, "中文");
  assert.equal(files.get(path)?.body, "{");
});

test("weak, missing and unstable validators are readable only", async t => {
  const { options, files, mode, calls } = await mockDAV(t);
  files.set(path, { body: wire, etag: '"start"' });
  const dav = createWebDAV(options);
  for (const kind of ["weak", "missing", "rotating"] as const) {
    mode.etags = kind;
    const review = await dav.preview(local);
    assert.equal(review.readOnly, true);
    assert.equal(review.remote?.etag, null);
    await assert.rejects(dav.upload(review), { code: "readonly" });
  }
  assert.equal(calls.some(c => c.method === "PUT"), false);
});

test("non-compliant PUT conditions and constant ETags stop before touching settings", async t => {
  const { options, files, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  files.set(path, { body: wire, etag: '"start"' });
  for (const ignore of ["if-match", "if-none-match", ""] as const) {
    mode.ignore = ignore;
    if (!ignore) mode.etags = "constant";
    await assert.rejects(dav.upload(await dav.preview(local)), { code: "readonly" });
    assert.deepEqual([...files.keys()], [path]);
  }
  assert.equal(calls.some(c => c.url === path && c.method === "PUT"), false);
});

test("no recursive creation, forged or stale preview cannot be used to upload", async t => {
  const { options, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  mode.folder = false;
  await assert.rejects(dav.test(), { code: "directory" });
  mode.folder = true;
  const review = await dav.preview(local);
  await assert.rejects(createWebDAV(options).upload(review), { code: "preview" });
  await assert.rejects(dav.upload({ ...review }), { code: "preview" });
  review.local.targetLanguage = "changed";
  await assert.rejects(dav.upload(review), { code: "preview" });
  assert.ok(calls.every(c => ["GET", "PROPFIND"].includes(c.method)));
});

test("corruption, old/future versions and HTTP failures do not mutate local settings or echo secrets", async t => {
  const { options, mode, files, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  const before = structuredClone(local);
  for (const body of ["", "PRIVATE", "{}", '{"version":0}', '{"version":2}', '{"version":1,"settings":{}}']) {
    files.set(path, { body, etag: '"t"' });
    await assert.rejects(dav.preview(local), { code: body.startsWith("{") && !body.includes("settings") ? "version" : "format" });
  }
  for (const status of [401, 403, 429, 500]) {
    mode.handle = (_, res) => { res.writeHead(status, "PRIVATE").end("PRIVATE"); return true; };
    await assert.rejects(dav.preview(local), error => {
      assert.ok(error instanceof SyncError);
      assert.equal(error.code, status === 401 || status === 403 ? "auth" : "http");
      assert.equal(error.status, status);
      assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE|用户|密|127\.0\.0\.1/);
      return true;
    });
  }
  assert.deepEqual(local, before);
  assert.ok(calls.every(c => c.method === "GET"));
});

test("same-origin redirect never receives a second request or credentials", async t => {
  const { options, mode, calls } = await mockDAV(t);
  mode.handle = (_, res) => { res.writeHead(307, { Location: "/other" }).end(); return true; };
  await assert.rejects(createWebDAV(options).test(), { code: "network" });
  assert.deepEqual(calls.map(c => c.url), [path]);
});

test("rejects oversized fixed and streaming bodies, malformed UTF-8, interruption and offline service", async t => {
  const { options, mode, server } = await mockDAV(t);
  const dav = createWebDAV(options);
  mode.handle = (_, res) => { res.writeHead(200, { "Content-Length": MAX_BYTES + 1 }).flushHeaders(); return true; };
  await assert.rejects(dav.test(), { code: "size" });
  mode.handle = (_, res) => { res.write(Buffer.alloc(MAX_BYTES)); res.end("x"); return true; };
  await assert.rejects(dav.test(), { code: "size" });
  mode.handle = (_, res) => { res.end(Buffer.from([0xff])); return true; };
  await assert.rejects(dav.test(), { code: "format" });
  mode.handle = (_, res) => { res.write("PRIVATE"); setImmediate(() => res.destroy()); return true; };
  await assert.rejects(dav.test(), { code: "network" });
  server.close();
  server.closeAllConnections();
  await assert.rejects(dav.test(), { code: "network" });
});

test("pre-cancel, timeout and cancellation while reading do not expose abort reasons", async t => {
  const { options, mode, calls } = await mockDAV(t);
  const dav = createWebDAV(options);
  await assert.rejects(dav.test(AbortSignal.abort("PRIVATE")), { code: "cancelled", name: "AbortError" });
  assert.equal(calls.length, 0);
  mode.handle = (_, res) => { res.write("..."); return true; };
  await assert.rejects(createWebDAV({ ...options, timeoutMs: 70 }).test(), { code: "timeout" });
  const controller = new AbortController();
  mode.handle = (_, res) => { res.write("..."); setTimeout(() => controller.abort("PRIVATE"), 10); return true; };
  await assert.rejects(dav.preview(local, controller.signal), { code: "cancelled", name: "AbortError" });
});
