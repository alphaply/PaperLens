import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { davPanel } from "../src/davPanel";
import { listeners, settings, writeSettings, type Settings } from "../src/config";
import { restoreSnapshot, serializeSettings, type SyncSettings } from "../src/sync/index";
import type { Runtime } from "../src/runtime";

// Only the DOM primitives used by ui.ts and the independent panel.
class NodeStub {
  readonly children: NodeStub[] = [];
  style = {};
  value = "";
  type = "";
  textContent = "";
  isConnected = true;
  disabled = false;
  hidden = false;
  onclick?: () => unknown;
  oninput?: () => void;
  onchange?: () => void;
  checked = false;
  constructor(readonly tag: string, readonly ownerDocument: object) {}
  setAttribute() {}
  append(child: NodeStub | string) {
    if (typeof child === "string") this.textContent += child;
    else this.children.push(child);
  }
  replaceChildren() { this.children.length = 0; }
  all(): NodeStub[] { return [this, ...this.children.flatMap(c => c.all())]; }
  enter(value: string) { this.value = value; this.oninput?.(); }
}

const base = "https://dav.example/users/alice";
const path = base + "/PaperLens/settings.v1.json";
const configKey = "extensions.paperlens.config.v1";
const backup = "extensions.paperlens.dav.snapshot.v1";
const baseline = "extensions.paperlens.dav.baseline.v1";
const p = { id: "alpha", name: "本机", model: "model-a", baseURL: "https://model.example/v1" };
const manual = { source: "手动", input: 3, output: 5, cached: 0, updatedAt: 12 };
const original = { profiles: [{ ...p, price: manual }], tasks: { chat: p.id } };
const remote = { profiles: [{ ...p, name: "远端" }], tasks: { translate: p.id } };

function setup(t: TestContext, initial: Settings = original) {
  const prefs = new Map([[configKey, JSON.stringify(initial)]]);
  const writes: string[] = [];
  let failBackup = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", { configurable: true, value: { Prefs: {
    get: (key: string) => prefs.get(key),
    set(key: string, value: string) {
      if (key === backup && failBackup) throw new Error("private-error");
      writes.push(key);
      prefs.set(key, value);
    },
  } } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });

  const calls: { url: string; method: string; body: string; headers: Headers }[] = [];
  const files = new Map<string, { body: string; etag: string }>();
  const network: { intercept?: (url: string, request: RequestInit) => Response | Promise<Response> | undefined } = {};
  let version = 0;
  function seed(data: SyncSettings, etag = '"r' + (++version) + '"') {
    files.set(path, { body: serializeSettings(data), etag });
  }
  t.mock.method(globalThis, "fetch", async (url: string, request: RequestInit) => {
    const method = request.method!, body = String(request.body ?? ""), headers = new Headers(request.headers);
    calls.push({ url, method, body, headers });
    const override = network.intercept?.(url, request);
    if (override) return override;
    const old = files.get(url);
    const match = headers.get("if-match");
    if ((old && headers.get("if-none-match") === "*") || (match && old?.etag !== match)) {
      return new Response(null, { status: 412 });
    }
    if (method === "GET" && old) return new Response(old.body, { headers: { etag: old.etag } });
    if (method === "PUT") {
      const etag = '"r' + (++version) + '"';
      files.set(url, { body, etag });
      return new Response(null, { status: old ? 204 : 201, headers: { etag } });
    }
    if (method === "DELETE" && files.delete(url)) return new Response(null, { status: 204 });
    return new Response(null, { status: method === "PROPFIND" ? 207 : method === "MKCOL" ? 201 : 404 });
  });
  let mutation = () => {};
  let unloaded = () => {};
  const view = {
    MutationObserver: class {
      constructor(cb: () => void) { mutation = cb; }
      observe() {}
      disconnect() { mutation = () => {}; }
    },
    addEventListener(_: string, cb: () => void) { unloaded = cb; },
    removeEventListener() { unloaded = () => {}; },
  };
  const doc = {
    defaultView: view, documentElement: {},
    createElementNS(_: string, tag: string): NodeStub { return new NodeStub(tag, doc); },
  };
  const root = new NodeStub("div", doc);
  const active = new Set<AbortController>();
  const runtime = {
    stopped: false,
    controller() { const c = new AbortController(); active.add(c); return c; },
    release(c: AbortController) { active.delete(c); },
  };
  const refresh: [string | undefined, string | undefined][] = [];
  davPanel(root as unknown as HTMLElement, runtime as Runtime, (id, note) => refresh.push([id, note]));
  const [url, user, password] = root.all().filter(n => n.tag === "input");
  function login() { url.enter(base + "/"); user.enter("alice"); password.enter("private-password"); }
  function find(label: string) { return root.all().find(n => n.tag === "button" && n.textContent === label); }
  function click(label: string) {
    const b = find(label);
    assert.ok(b && !b.disabled && !b.hidden, label);
    return b.onclick!();
  }
  function agree() {
    const box = root.all().find(n => n.type === "checkbox")!;
    box.checked = true;
    box.onchange!();
  }
  return {
    calls, files, network, seed, prefs, writes, root, url, user, password, login, find, click, agree, refresh, active,
    text: () => root.all().map(n => n.textContent).join("\n"),
    fail: () => { failBackup = true; },
    remove: () => { root.children[0].isConnected = false; mutation(); },
    unload: () => unloaded(),
  };
}

test("连接测试只读，创建子目录必须单击，修改账号或地址即清空临时密码及预览", async t => {
  const ui = setup(t);
  ui.login();
  assert.equal(ui.calls.length, 0);
  assert.ok(ui.text().includes(path));
  assert.equal(ui.password.type, "password");
  await ui.click("测试连接");
  assert.deepEqual(ui.calls.map(c => c.method), ["GET", "PROPFIND"]);
  await ui.click("创建 PaperLens 目录");
  assert.equal(ui.calls.at(-1)?.method, "MKCOL");
  assert.equal(ui.calls.at(-1)?.url, base + "/PaperLens/");
  await ui.click("预览并上传");
  const old = ui.find("确认首次上传")!;
  ui.user.enter("bob");
  assert.equal(ui.password.value, "");
  assert.ok(!ui.find("确认首次上传"));
  await old.onclick!();
  await ui.click("测试连接");
  assert.equal(ui.calls.length, 5);
  ui.password.enter("private-password");
  ui.url.enter("https://other.example/");
  assert.equal(ui.password.value, "");
  assert.equal(ui.writes.length, 0);
});

test("首次上传仅在确认后条件写入净化配置，移除探测文件，记录本机基线", async t => {
  const local = { ...original, profiles: [{ ...original.profiles[0], apiKey: "private-key", cache: "local-cache" }] };
  const ui = setup(t, local);
  ui.login();
  await ui.click("预览并上传");
  assert.ok(!ui.files.size);
  assert.doesNotMatch(ui.text(), /private-key|private-password|local-cache|"price"|"source"/);
  await ui.click("确认首次上传");
  assert.equal(ui.files.size, 1);
  assert.equal(ui.files.get(path)?.body, serializeSettings(original));
  assert.equal(ui.calls.find(c => c.url === path && c.method === "PUT")?.headers.get("if-none-match"), "*");
  assert.deepEqual(ui.writes, [baseline]);
  assert.doesNotMatch(ui.prefs.get(baseline)!, /private-key|private-password|local-cache|手动/);
  assert.equal(ui.active.size, 0);
});

test("先写入可验证快照再拉取，保留同 ID、地址和模型的手动价，可离线恢复", async t => {
  const ui = setup(t);
  ui.seed(remote);
  ui.login();
  await ui.click("预览并拉取");
  assert.equal(ui.writes.length, 0);
  await ui.click("确认拉取并替换本机配置");
  assert.deepEqual(ui.writes, [backup, configKey, baseline]);
  assert.deepEqual(restoreSnapshot(ui.prefs.get(backup)!), { profiles: [p], tasks: original.tasks });
  assert.deepEqual(settings(), { ...remote, profiles: [{ ...remote.profiles[0], price: manual }] });
  const count = ui.calls.length;
  await ui.click("预览恢复本机备份");
  await ui.click("确认恢复");
  assert.equal(ui.calls.length, count);
  assert.deepEqual(settings(), original);
  assert.equal(ui.refresh.length, 2);
});

test("改址须单独确认，新增、改址、改模型与自动价均不继承单价", async t => {
  const local = { ...original, profiles: [original.profiles[0], { ...p, id: "b", price: manual },
    { ...p, id: "c", price: { ...manual, source: "自动" } }] };
  const ui = setup(t, local);
  const incoming = { profiles: [{ ...p, baseURL: "https://other.example/v1" }, { ...p, id: "b", model: "other" },
    { ...p, id: "c" }, { ...p, id: "d", name: "新增" }], tasks: {} };
  ui.seed(incoming);
  ui.login();
  await ui.click("预览并拉取");
  assert.match(ui.text(), /重新配置 API Key/);
  assert.match(ui.text(), /https:\/\/other.example\/v1/);
  const confirm = ui.find("确认拉取并替换本机配置")!;
  assert.ok(confirm.disabled);
  await confirm.onclick!();
  assert.equal(ui.writes.length, 0);
  ui.agree();
  await ui.click("确认拉取并替换本机配置");
  assert.deepEqual(settings(), incoming);
  assert.equal(ui.refresh[0][0], p.id);
  assert.match(ui.refresh[0][1]!, /新增/);
});

test("不支持的远端字段（包括空列表）禁止双向有损覆盖", async t => {
  const ui = setup(t);
  ui.login();
  for (const fields of [{ prompts: [{ name: "测试", text: "内容" }] }, { glossary: [] }, { targetLanguage: "zh" }]) {
    ui.seed({ ...remote, ...fields });
    for (const mode of ["预览并上传", "预览并拉取"]) {
      await ui.click(mode);
      assert.match(ui.text(), /阻止覆盖/);
      assert.ok(!ui.find("确认上传并覆盖远端") && !ui.find("确认拉取并替换本机配置"));
    }
  }
  assert.ok(ui.calls.every(c => c.method === "GET"));
  assert.equal(ui.writes.length, 0);
});

test("本机改价、远端换版、快照失败均不覆盖本机或误上传", async t => {
  const ui = setup(t);
  ui.login();
  ui.seed(remote);
  await ui.click("预览并上传");
  ui.prefs.set(configKey, JSON.stringify({ ...original, profiles: [p] }));
  await ui.click("确认上传并覆盖远端");
  assert.match(ui.text(), /本机配置已更改/);
  assert.ok(ui.calls.every(c => c.method === "GET"));
  await ui.click("预览并拉取");
  ui.seed(remote);
  await ui.click("确认拉取并替换本机配置");
  assert.match(ui.text(), /远端配置已更改/);
  await ui.click("预览并拉取");
  ui.fail();
  await ui.click("确认拉取并替换本机配置");
  assert.equal(ui.writes.length, 0);
  assert.equal(ui.refresh.length, 0);
  assert.doesNotMatch(ui.text(), /private-error/);
});

test("弱 ETag 仅允许拉取，412 显示最新差异并等待新确认", async t => {
  const ui = setup(t);
  ui.login();
  ui.seed(remote, 'W/"weak"');
  await ui.click("预览并上传");
  assert.ok(!ui.find("确认上传并覆盖远端") && ui.find("确认拉取并替换本机配置"));
  assert.match(ui.text(), /远端只读/);
  ui.seed(remote);
  await ui.click("预览并上传");
  ui.seed({ ...remote, profiles: [{ ...p, name: "并发编辑" }] });
  await ui.click("确认上传并覆盖远端");
  assert.match(ui.text(), /检测到冲突/);
  assert.match(ui.text(), /并发编辑/);
  assert.equal(ui.writes.length, 0);
  assert.equal(ui.calls.filter(c => c.url === path && c.method === "PUT").length, 1);
  assert.ok(ui.find("确认上传并覆盖远端") && ui.find("确认拉取并替换本机配置"));
  await ui.click("取消预览");
  assert.ok(!ui.find("确认上传并覆盖远端"));
});

test("上传探测期间其他设置窗口写入会中断提交", async t => {
  const ui = setup(t);
  ui.login();
  await ui.click("预览并上传");
  ui.network.intercept = (url, request) => {
    if (url !== path && request.method === "PUT") writeSettings(remote);
    return undefined;
  };
  await ui.click("确认首次上传");
  assert.ok(!ui.files.has(path));
  assert.match(ui.text(), /取消/);
  assert.equal(listeners.size, 0);
  assert.equal(ui.active.size, 0);
});

test("探测失败后同一连接仅允许拉取，无正式文件写入", async t => {
  const ui = setup(t);
  ui.login();
  ui.seed(remote);
  await ui.click("预览并上传");
  ui.network.intercept = (url, request) => url !== path && request.method === "PUT"
    ? new Response(null, { status: 405 }) : undefined;
  await ui.click("确认上传并覆盖远端");
  assert.match(ui.text(), /只读/);
  await ui.click("预览并上传");
  assert.ok(!ui.find("确认上传并覆盖远端") && ui.find("确认拉取并替换本机配置"));
  assert.equal(ui.calls.filter(c => c.method === "PUT" && c.url === path).length, 0);
});

test("按同一账号与路径的成功基线识别双端改动，换账号不套用", async t => {
  const ui = setup(t);
  ui.login();
  await ui.click("预览并上传");
  await ui.click("确认首次上传");
  ui.seed(remote);
  writeSettings({ profiles: [{ ...p, name: "本机也改过" }], tasks: {} });
  await ui.click("预览并拉取");
  assert.match(ui.text(), /检测到冲突/);
  assert.ok(ui.find("确认上传并覆盖远端") && ui.find("确认拉取并替换本机配置"));
  ui.user.enter("另一用户");
  ui.password.enter("new-password");
  await ui.click("预览并拉取");
  assert.doesNotMatch(ui.text(), /检测到冲突/);
});

test("损坏和预览后被替换的备份不能恢复", async t => {
  const ui = setup(t);
  ui.prefs.set(backup, "private-error");
  await ui.click("预览恢复本机备份");
  assert.ok(!ui.find("确认恢复"));
  assert.doesNotMatch(ui.text(), /private-error/);
  ui.seed(remote);
  ui.login();
  await ui.click("预览并拉取");
  await ui.click("确认拉取并替换本机配置");
  await ui.click("预览恢复本机备份");
  ui.prefs.set(backup, "changed");
  await ui.click("确认恢复");
  assert.match(ui.text(), /备份已更改/);
  assert.equal(ui.refresh.length, 1);
  assert.equal(settings().profiles[0].name, "远端");
});

for (const action of ["取消操作", "移除面板", "关闭窗口"]) {
  test(action + "中止请求并释放控制器，避免延迟覆盖", async t => {
    const ui = setup(t);
    ui.login();
    ui.seed(remote);
    await ui.click("预览并拉取");
    ui.network.intercept = (_, request) => new Promise<Response>((_, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("private-error")));
    });
    const pending = ui.click("确认拉取并替换本机配置");
    assert.equal(ui.active.size, 1);
    if (action === "取消操作") ui.click(action);
    else if (action === "移除面板") ui.remove();
    else ui.unload();
    await pending;
    assert.equal(ui.active.size, 0);
    assert.equal(ui.writes.length, 0);
    assert.equal(ui.refresh.length, 0);
    assert.doesNotMatch(ui.text(), /private-error/);
    if (action !== "取消操作") assert.equal(ui.password.value, "");
  });
}

test("网络、鉴权与损坏响应只显示安全说明，异常后丢弃旧预览", async t => {
  const ui = setup(t);
  ui.login();
  ui.seed(remote);
  await ui.click("预览并拉取");
  for (const next of [() => { throw new Error("private-error"); },
    () => new Response("private-error", { status: 401 }), () => new Response("private-error")]) {
    ui.network.intercept = next;
    await ui.click("测试连接");
    assert.doesNotMatch(ui.text(), /private-error|private-password/);
    assert.ok(!ui.find("确认拉取并替换本机配置"));
  }
  assert.equal(ui.writes.length, 0);
});
