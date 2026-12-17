import { parseHTML } from "linkedom";
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { imeGuard } from "../src/ui";

test("composition, code 229 and post-composition Enter lock guard IME input", (t) => {
  const { window, document } = parseHTML("<html><body><textarea></textarea></body></html>");
  const target = document.querySelector("textarea")!;
  let now = 1,
    sends = 0;
  t.mock.method(Date, "now", () => now);
  imeGuard(target, (e) => {
    if (e.key === "Enter") sends++;
  });
  const send = (extra = {}) =>
    target.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Enter" }, extra));
  target.dispatchEvent(new window.Event("compositionstart"));
  send();
  target.dispatchEvent(new window.Event("compositionend"));
  now += 30;
  send();
  now += 30;
  send({ keyCode: 229 });
  send({ isComposing: true });
  assert.equal(sends, 0);
  send();
  assert.equal(sends, 1);
});

test("bundled bootstrap registers, renders, streams over stubbed fetch, cleans up and reloads", async () => {
  const { window, document } = parseHTML(
    "<html><head></head><body><tab-content><browser></browser></tab-content><item-details data-tab-id='first'><div id='body'></div></item-details></body></html>",
  );
  // linkedom supplies only a getter for select.value.
  const proto = Object.getPrototypeOf(document.createElement("select"));
  const getter = Object.getOwnPropertyDescriptor(proto, "value")!.get;
  Object.defineProperty(proto, "value", {
    configurable: true,
    get: getter,
    set(this: HTMLSelectElement, v: string) {
      const o = Array.from(this.options).find((opt) => opt.value === v);
      if (o) o.selected = true;
    },
  });
  const built = await build({
    entryPoints: ["src/bootstrap.ts"],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
  });
  const registrations = new Map<string, any>();
  const register = (id: string) => (data: unknown) => {
    assert.ok(!registrations.has(id));
    registrations.set(id, data);
    return id;
  };
  const drop = (id: string) => assert.ok(registrations.delete(id));
  const item = {
    id: 1,
    key: "ABC",
    libraryID: 1,
    isRegularItem: () => true,
    getField: (k: string) => (k === "extra" ? "titleTranslation: 纸镜" : "paper"),
  };
  const reader = { itemID: 1, tabID: "first", _window: window, _iframe: document.querySelector("browser") };
  let count = 0;
  const config = {
    profiles: [{ name: "Model", model: "test", id: "a", baseURL: "https://model.invalid" }],
    tasks: {},
  };
  const Zotero: any = {
    getMainWindow: () => window,
    getMainWindows: () => [window],
    Utilities: { randomString: () => "token" },
    Prefs: {
      get: (id: string) => (id === "extensions.paperlens.config.v1" ? JSON.stringify(config) : undefined),
    },
    Items: { get: () => item },
    PreferencePanes: { register: register("prefs"), unregister: drop },
    ItemTreeManager: { registerColumn: register("column"), unregisterColumn: drop },
    MenuManager: { registerMenu: register("menu"), unregisterMenu: drop },
    ItemPaneManager: { registerSection: register("section"), unregisterSection: drop },
    Reader: {
      getByTabID: () => reader,
      registerEventListener: (key: string, f: unknown) => register(key)(f),
      unregisterEventListener: drop,
    },
  };
  const sandbox: any = {
    Zotero,
    URL,
    crypto,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    Services: { logins: { findLogins: () => [] } },
    PathUtils: { profileDir: "profile", join: () => "usage" },
    IOUtils: { exists: async () => false, writeJSON: async () => {} },
    fetch: async () => {
      count++;
      const data = {
        choices: [{ delta: { content: "<img src='https://untrusted.invalid'>" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      };
      return new Response("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    },
  };
  runInNewContext(built.outputFiles[0].text, sandbox);
  const params = { id: "paperlens@paperlens.local", rootURI: "jar:file:///paperlens.xpi!/" };
  await sandbox.startup(params);
  assert.equal(registrations.size, 6);
  assert.equal(registrations.get("column").dataProvider(item), "纸镜");
  assert.equal(count, 0);
  const host = document.createElement("div");
  document.body.append(host);
  Zotero.PaperLens.preferences(host);
  assert.match(host.textContent!, /保存配置/);
  const body = document.getElementById("body")!;
  registrations.get("section").onRender({ body, item, tabType: "reader" });
  assert.equal(body.querySelector(".pl-chat"), null);
  assert.equal(body.querySelectorAll("button").length, 3);
  body.querySelector("button")!.click();
  const dock = document.querySelector(".pl-dock")!;
  const box = dock.querySelector("textarea")!;
  box.value = "test";
  box.dispatchEvent(new window.Event("input"));
  const key = (shiftKey: boolean) =>
    box.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Enter", shiftKey }));
  key(true);
  assert.equal(count, 0);
  key(false);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(count, 1);
  assert.match(dock.querySelector(".pl-flow")!.textContent!, /untrusted/);
  assert.equal(dock.querySelectorAll("img").length, 0);
  assert.match(dock.querySelector(".pl-flow")!.textContent!, /入 3/);
  const popup = document.createElement("div");
  document.body.append(popup);
  registrations.get("renderTextSelectionPopup")({
    reader,
    doc: document,
    params: { annotation: { text: "excerpt" } },
    append: (node: HTMLElement) => popup.append(node),
  });
  assert.match(popup.textContent!, /翻译/);
  assert.equal(count, 1);
  // A fresh device must be able to pull before having an API key or even a
  // first model. Exercise the real bundled DAV transport with an offline fetch.
  const prefs = new Map<string, string>();
  Zotero.Prefs = {
    get: (name: string) => prefs.get(name),
    set: (name: string, val: string) => prefs.set(name, val),
  };
  const requests: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  sandbox.fetch = async (url: string) => {
    requests.push(url);
    await pending;
    return Response.json({ version: 1, settings: config });
  };
  Zotero.PaperLens.preferences(host);
  const dav = host.querySelector<HTMLElement>("#pl-panel-dav")!;
  assert.match(dav.textContent!, /手动同步配置/);
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label)!;
  assert.deepEqual(
    Array.from(host.querySelectorAll("[role=tab]"), (tab) => tab.textContent),
    ["模型连接", "任务分配", "阅读与历史", "快捷指令", "联网搜索", "用量与价格", "WebDAV"],
  );
  assert.ok(dav.hidden);
  button("WebDAV").click();
  assert.ok(!dav.hidden);
  assert.equal(dav.querySelector("details > fieldset"), null);
  const [url, user, password] = Array.from(dav.querySelectorAll("input"));
  url.value = "https://dav.invalid/user/";
  user.value = "test";
  password.value = "only-in-memory";
  button("预览并拉取").click();
  assert.deepEqual(requests, ["https://dav.invalid/user/PaperLens/settings.v1.json"]);
  button("模型连接").click();
  assert.ok(dav.hidden);
  button("获取模型").click();
  assert.equal(requests.length, 1, "pending DAV operation blocks model requests");
  button("WebDAV").click();
  assert.equal(password.value, "only-in-memory");
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(dav.textContent!, /确认拉取并替换本机配置/);
  button("模型连接").click();
  const model = host.querySelector<HTMLInputElement>("#pl-model-id")!;
  model.value = "unsaved";
  model.dispatchEvent(new window.Event("input", { bubbles: true }));
  button("WebDAV").click();
  assert.ok(!dav.hidden && !dav.inert);
  button("测试连接").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  button("预览并拉取").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(requests.length, 3, "a draft allows connection tests and previews");
  const acknowledge = (panel: Element) => {
    const ack = panel.querySelector<HTMLInputElement>('input[aria-label="确认模型地址"]')!;
    ack.checked = true;
    ack.dispatchEvent(new window.Event("change"));
  };
  acknowledge(dav);
  button("确认拉取并替换本机配置").click();
  assert.match(dav.textContent!, /先保存或放弃模型修改/);
  assert.equal(requests.length, 3);
  assert.equal(prefs.size, 0);
  button("模型连接").click();
  assert.equal(host.querySelector("#pl-model-id"), model);
  assert.equal(model.value, "unsaved");
  button("放弃模型修改").click();
  button("WebDAV").click();
  const newPanel = host.querySelector("#pl-panel-dav")!;
  assert.equal(newPanel.querySelector<HTMLInputElement>("input[type=password]")!.value, "");
  const second = Array.from(newPanel.querySelectorAll("input"));
  second[0].value = url.value;
  second[1].value = "test";
  second[2].value = "only-in-memory";
  button("预览并拉取").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  acknowledge(newPanel);
  button("确认拉取并替换本机配置").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(JSON.parse(prefs.get("extensions.paperlens.config.v1")!), config);
  assert.doesNotMatch(JSON.stringify([...prefs]), /only-in-memory/);

  // A previously saved login is scoped to the original service. Exercise the
  // bundled address validator and model adapter, intercepting every request.
  const calls: Array<[string, string | null]> = [];
  const original = { username: config.profiles[0].baseURL, password: "fake-old" };
  sandbox.Services.logins = { findLogins: () => [original], removeLogin: () => {} };
  sandbox.fetch = async (url: string, options: RequestInit) => {
    calls.push([url, new Headers(options.headers).get("Authorization")]);
    return Response.json({
      data: [
        { id: "plain" },
        {
          id: "demo-v2",
          display_name: "Deep Example",
          modalities: { input: ["image"] },
          tool_call: true,
          reasoning_levels: ["minimal", "high"],
          pricing: { unit: "per_million", input: 1, output: 2 },
        },
        { id: "deep-model" },
      ],
    });
  };
  const edit = (selector: string, value: string) => {
    const field = host.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    return field;
  };
  button("获取模型").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls[0], ["https://model.invalid/v1/models", "Bearer fake-old"]);
  const secret = edit("#pl-api-key", "fake-unsaved");
  const mockURL = "http://100.64.0.1:8080/v1";
  edit("#pl-api-url", mockURL + "/");
  assert.equal(secret.value, "");
  assert.match(host.querySelector(".pl-risk")!.textContent!, /HTTP 不加密/);
  const id = edit("#pl-model-id", "");
  button("获取模型").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls[1], [mockURL + "/models", null]);
  assert.match(host.querySelector("#pl-model-status")!.textContent!, /已加载 3/);
  edit("#pl-model-id", "dee");
  const options = host.querySelectorAll<HTMLElement>("[role=option]");
  assert.equal(options.length, 2);
  assert.match(options[0].textContent!, /demo-v2.*图片.*工具/);
  options[1].click();
  assert.equal(id.value, "deep-model");
  edit("#pl-model-id", "dee");
  for (const key of ["ArrowDown", "Enter"]) {
    id.dispatchEvent(Object.assign(new window.Event("keydown"), { key }));
  }
  assert.equal(id.value, "demo-v2");
  assert.equal(id.getAttribute("aria-expanded"), "false");
  const effort = host.querySelector<HTMLSelectElement>('[aria-label="Effort 快选"]')!;
  effort.value = "minimal";
  effort.dispatchEvent(new window.Event("change", { bubbles: true }));
  button("用量与价格").click();
  assert.equal(host.querySelector<HTMLInputElement>('[aria-label="输入单价"]')!.value, "1");
  button("模型连接").click();
  assert.equal(host.querySelector("#pl-model-id"), id);
  button("保存配置").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const saved = JSON.parse(prefs.get("extensions.paperlens.config.v1")!).profiles[0];
  assert.equal(saved.baseURL, mockURL);
  assert.equal(saved.model, "demo-v2");
  assert.equal(saved.effort, "minimal");
  assert.equal(saved.price.output, 2);
  assert.doesNotMatch(JSON.stringify([...prefs]), /fake-/);
  assert.equal(calls.length, 2);
  await sandbox.shutdown();
  assert.equal(registrations.size, 0);
  assert.equal(popup.children.length, 0);
  assert.equal(body.children.length, 0);
  assert.equal(document.querySelectorAll(".pl-dock,.pl-splitter,[data-pl-docked]").length, 0);
  assert.equal(document.getElementById("paperlens-fluent"), null);
  assert.equal(Zotero.PaperLens, undefined);
  await sandbox.startup(params);
  assert.equal(registrations.size, 6);
  await sandbox.shutdown();
});
