import { test } from "node:test";
import assert from "node:assert/strict";
import { address, hydrate, Notice, removeProfile, saveProfile, settings, writeSettings } from "../src/config";
import { modelAddress } from "../src/modelAddress";
import { chat, listModels } from "../src/ai";
import { parseSettings, serializeSettings } from "../src/sync/settings";
import { answer, messages, mock, profile } from "./ai/fixtures";

test("模型地址仅允许标准十进制内网和回环 HTTP，保留端口与路径", () => {
  for (const host of [
    "localhost", "[::1]", "127.0.0.0", "127.255.255.255", "10.0.0.0", "10.255.255.255",
    "172.16.0.0", "172.31.255.255", "192.168.0.0", "192.168.255.255", "100.64.0.0", "100.127.255.255",
  ]) {
    const value = "http://" + host + ":8765/custom/v1";
    assert.equal(modelAddress(value + "///"), value);
    assert.equal(address(" " + value + "/ "), value);
  }
  assert.equal(modelAddress("HTTP://LOCALHOST:80/"), "http://localhost");
  assert.equal(modelAddress("HTTPS://Gateway.Example:443/v1///"), "https://gateway.example/v1");
  assert.equal(modelAddress("https://[2001:db8::1]:8443/v1"), "https://[2001:db8::1]:8443/v1");
});

test("拒绝明文边界外地址、主机别名、非常规 IP、路径跳转和隐藏凭据", () => {
  for (const raw of [
    ...[
      "9.255.255.255", "11.0.0.0", "172.15.255.255", "172.32.0.0", "192.167.255.255", "192.169.0.0",
      "100.63.255.255", "100.128.0.0", "126.255.255.255", "128.0.0.0", "0.0.0.0", "169.254.0.1",
      "192.0.2.10", "gateway.test", "localhost.", "localhost.example", "100.64.1.1.test", "127.0.0.1.",
      "100.64.1.256", "100.64.-1.1", "100.64.1", "100.64.1.2.3", "100.64.0.01", "127.1",
      "2130706433", "0x7f000001", "0x0a.0.0.1", "0177.0.0.1", "%31%30.0.0.1", "１０.0.0.1",
      "10。0.0.1", "locaℓhost", "[::ffff:127.0.0.1]", "[0:0:0:0:0:0:0:1]", "[::]", "[fd00::1]",
      "127.0.0.1:", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:080", "127.0.0.1@localhost",
    ].map(host => "http://" + host + "/v1"),
    "ftp://localhost", "https:///test", "https://@gateway.example", "https://u:fixture@gateway.example",
    "http://user@100.64.0.0", "http://localhost/v1?fixture", "https://gateway.example#fixture",
    "http://localhost\\@test", "https://gateway.example/v1/../v2", "http://localhost/%2e./v2",
    "http://localhost/%2Fv2", "http://localhost/%253Ffixture", "https://gateway.example/%3ftoken",
    "http://localhost/%0d", "http://localhost/%xx", "http://local\thost", "http://localhost\n",
  ]) {
    assert.throws(() => modelAddress(raw), /地址/, raw);
    assert.throws(() => address(raw), (e: Error) => e instanceof Notice && !e.message.includes("fixture"), raw);
  }
});

test("内网配置经本机凭据管理器和同步往返，只有相同配置与地址可取回密钥", async t => {
  const sent = mock(t, Response.json({ data: [{ id: profile.model }] }), answer());
  let prefs = "";
  class Login {
    constructor(readonly origin: string, readonly form: null, readonly realm: string,
      readonly username: string, readonly password: string) {}
  }
  let entry: Login | undefined;
  const logins = {
    findLogins(origin: string, form: null, realm: string) {
      return entry && entry.origin === origin && entry.form === form && entry.realm === realm ? [entry] : [];
    },
    async addLoginAsync(login: Login) { entry = login; },
    modifyLogin(old: Login, login: Login) { assert.equal(old, entry); entry = login; },
    removeLogin(old: Login) { assert.equal(old, entry); entry = undefined; },
  };
  const globals = {
    Services: { logins },
    Components: { interfaces: {}, Constructor: class { constructor() { return Login; } } },
    Zotero: { Prefs: { get: () => prefs, set: (_: string, value: string) => { prefs = value; } } },
  };
  Object.assign(globalThis, globals);
  t.after(() => { for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key); });

  const baseURL = "http://100.100.23.42:8765/custom/v1";
  const p = { ...profile, baseURL: baseURL + "///" };
  await saveProfile(p, { chat: p.id });
  assert.equal(entry?.username, baseURL);
  assert.equal(settings().profiles[0].baseURL, baseURL);
  const wire = serializeSettings(settings());
  assert.doesNotMatch(prefs + wire, /apiKey|secret-fixture|password|Bearer/);
  writeSettings(parseSettings(wire));
  const saved = settings().profiles[0];
  const restored = hydrate(saved);
  assert.equal(restored.apiKey, p.apiKey);
  assert.equal(hydrate({ ...saved, id: "other" }).apiKey, "");
  for (const other of [baseURL + "/other", baseURL.replace("8765", "9876"), baseURL.replace("http:", "https:"),
    baseURL.replace("23.42", "23.43")]) {
    assert.equal(hydrate({ ...saved, baseURL: other }).apiKey, "");
  }
  await listModels(restored);
  await chat(restored, messages);
  assert.deepEqual(sent.map(r => r.url), [baseURL + "/models", baseURL + "/chat/completions"]);
  for (const { options } of sent) {
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer " + profile.apiKey);
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.doesNotMatch(String(options.body), /secret-fixture/);
  }
  await saveProfile({ ...p, apiKey: "rotated-fixture" }, {});
  assert.equal(hydrate(saved).apiKey, "rotated-fixture");
  await assert.rejects(saveProfile({ ...p, baseURL: "http://100.128.0.0" }, {}), Notice);
  assert.equal(hydrate(saved).apiKey, "rotated-fixture");
  removeProfile(p.id);
  assert.equal(entry, undefined);
  assert.equal(hydrate(saved).apiKey, "");

  const before = prefs;
  const sanitized = (e: Error) => e instanceof Notice && /登录管理器/.test(e.message) &&
    !e.message.includes(profile.apiKey);
  t.mock.method(logins, "addLoginAsync", async () => { throw new Error(profile.apiKey); });
  await assert.rejects(saveProfile(p, {}), sanitized);
  t.mock.method(logins, "findLogins", () => { throw new Error(profile.apiKey); });
  assert.throws(() => hydrate(saved), sanitized);
  await assert.rejects(saveProfile(p, {}), sanitized);
  assert.equal(prefs, before);
  assert.equal(sent.length, 2);
});
