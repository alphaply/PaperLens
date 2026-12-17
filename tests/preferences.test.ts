import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { parseHTML } from "linkedom";
import type { Settings } from "../src/config";
import { Notice } from "../src/config";
import { preferences } from "../src/preferences";
import type { Runtime } from "../src/runtime";

const first = { id: "a", name: "First", model: "one", baseURL: "https://a.invalid/v1", effort: "medium" };
const second = { id: "b", name: "Second", model: "two", baseURL: "https://b.invalid/v1" };
const price = { input: 1, output: 2, source: "demo" };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function mount(t: TestContext) {
  const { document, window } = parseHTML("<html><body></body></html>");
  const proto = Object.getPrototypeOf(document.createElement("select"));
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value")!;
  Object.defineProperty(proto, "value", {
    ...descriptor,
    set(this: HTMLSelectElement, value: string) {
      const item = Array.from(this.options).find((option) => option.value === value);
      if (item) item.selected = true;
    },
  });
  t.after(() => Object.defineProperty(proto, "value", descriptor));

  const key = "extensions.paperlens.config.v1";
  let config: Settings = { profiles: [first, second], tasks: {} };
  const globals: Record<string, unknown> = {
    Zotero: {
      Prefs: {
        get: (name: string) => (name === key ? JSON.stringify(config) : undefined),
        set: (name: string, value: string) => {
          assert.equal(name, key);
          config = JSON.parse(value);
        },
      },
      Utilities: { randomString: () => "new-id" },
    },
    Services: { logins: { findLogins: () => [] } },
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const runtime = {
    controller: () => new AbortController(),
    release: () => {},
    models: async () => [{ id: "one", price }],
    price: async () => price,
    ledger: { rows: [], summary: () => "暂无用量" },
  } as unknown as Runtime;
  const host = document.body;
  preferences(host, runtime);
  const get = <T extends HTMLElement = HTMLInputElement>(selector: string) =>
    host.querySelector<T>(selector)!;
  const click = (title: string) => {
    const target = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === title && !b.closest("[hidden]"),
    );
    assert.ok(target, "missing visible " + title);
    target.click();
  };
  const edit = (selector: string, value: string) => {
    const field = get(selector);
    field.value = value;
    field.dispatchEvent(
      new window.Event(field.localName === "select" ? "change" : "input", { bubbles: true }),
    );
  };
  return { get, click, edit, runtime, saved: () => config, window };
}

test("自定义指令的新增、编辑、排序和模型保存保持内容一致", (t) => {
  const { get, click, edit, saved } = mount(t);
  click("快捷指令");
  const name = '#pl-panel-commands [aria-label="指令名称"]';
  const content = "#pl-panel-commands textarea";
  edit(name, "核实");
  edit(content, "检查 {{title}}\n给出理由");
  click("新增指令");
  assert.equal(saved().prompts?.[0].name, "核实");
  edit(name, "另一个");
  edit(content, "使用 {{unknown}}");
  click("新增指令");
  assert.match(get("#pl-panel-commands [role=status]").textContent!, /不支持/);
  edit(content, "查看 {{page}}");
  click("新增指令");
  click("下移");
  assert.deepEqual(
    saved().prompts?.map((p) => p.name),
    ["另一个", "核实"],
  );
  click("编辑");
  edit(name, "修改");
  click("保存修改");
  assert.equal(saved().prompts?.[0].name, "修改");
  assert.equal(saved().profiles.length, 2);
});

test("联网搜索保留模型草稿，使用原生密码框，获取窗口并允许手动覆盖", async (t) => {
  const { runtime, click, get, edit, saved } = mount(t);
  assert.equal(get("#pl-api-key").type, "password");
  assert.equal(get(".pl-eye"), null);
  runtime.models = async () => [{ id: "one", contextWindow: 65536, price }];
  click("获取模型");
  await tick();
  assert.equal(get("#pl-context-window").value, "65536");
  edit("#pl-context-window", "8192");
  click("联网搜索");
  assert.equal(get("#pl-panel-search").hidden, false);
  assert.equal(get('[aria-label="Tavily API Key"]').type, "password");
  assert.equal(get('[aria-label="Exa API Key"]').type, "password");
  click("返回模型设置");
  assert.equal(get("#pl-context-window").value, "8192");
  click("保存配置");
  await tick();
  assert.equal(saved().profiles[0].contextWindow, 8192);
  edit("#pl-context-window", "4.5");
  click("保存配置");
  await tick();
  assert.match(get("#pl-panel-models").textContent!, /须为/);
  assert.equal(saved().profiles[0].contextWindow, 8192);
});

test("tabs keep drafts, Effort presets stay single and custom text stays editable", async (t) => {
  const { get, click, edit, saved, window } = mount(t);
  const custom = get("#pl-custom-effort");
  const quick = get<HTMLSelectElement>("#pl-effort");
  assert.equal(quick.value, "medium");
  assert.ok(custom.hidden);
  edit("#pl-effort", quick.options[quick.options.length - 1].value);
  assert.ok(!custom.hidden);
  for (const text of ["m", "medium", "medium-plus"]) {
    edit("#pl-custom-effort", text);
    assert.ok(!custom.hidden);
  }
  const controls = Array.from(get(".pl-switches").querySelectorAll("input"));
  assert.deepEqual(
    controls.map((input) => input.checked),
    [true, true, true],
  );
  controls[2].checked = false;
  controls[2].dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.ok(quick.disabled && custom.disabled);
  assert.ok(controls[0].checked && controls[1].checked);
  const tab = get("#pl-tab-models");
  tab.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "ArrowRight" }));
  assert.equal(get("#pl-tab-tasks").getAttribute("aria-selected"), "true");
  edit("#pl-task-image", second.id);
  click("WebDAV");
  click("模型连接");
  assert.equal(custom, get("#pl-custom-effort"));
  assert.equal(custom.value, "medium-plus");
  click("新增");
  edit('[aria-label="模型配置"]', second.id);
  click("删除");
  assert.equal(get('[aria-label="模型配置"]').value, first.id);
  assert.match(get("#pl-panel-models").textContent!, /请先保存或放弃/);
  assert.equal(custom, get("#pl-custom-effort"));
  click("任务分配");
  click("保存配置");
  await tick();
  assert.equal(saved().tasks.image, second.id);
  assert.equal(saved().profiles[0].effortEnabled, false);
  assert.equal(saved().profiles[0].effort, "medium-plus");
  click("模型连接");
  edit('[aria-label="模型配置"]', second.id);
  assert.equal(get("#pl-model-id").value, second.model);
  click("删除");
  click("确认删除配置和密钥");
  assert.equal(saved().profiles.length, 1);
  assert.equal(saved().tasks.image, undefined);
});

test("manually entered IDs acquire a price on save and remain saveable after failed discovery or pricing", async (t) => {
  const { click, edit, get, saved, runtime } = mount(t);
  const calls: string[] = [];
  runtime.price = async (p) => {
    calls.push(p.model);
    if (p.model === "unpriced") throw new Notice("模拟超时");
    return price;
  };
  runtime.models = async () => {
    throw new Notice("模拟列表错误");
  };
  click("获取模型");
  await tick();
  assert.match(get("#pl-model-status").textContent!, /模拟列表错误/);
  edit("#pl-model-id", "typed-id");
  click("保存配置");
  await tick();
  assert.deepEqual(saved().profiles[0].price, price);
  edit("#pl-model-id", "unpriced");
  click("保存配置");
  await tick();
  assert.deepEqual(calls, ["typed-id", "unpriced"]);
  assert.equal(saved().profiles[0].model, "unpriced");
  assert.equal(saved().profiles[0].price, undefined);
  assert.match(get("#pl-panel-models").textContent!, /配置已保存/);
});

test("a manual rate survives list selection, auto refresh and save", async (t) => {
  const { click, edit, get, saved, runtime } = mount(t);
  const lookup = t.mock.method(runtime, "price");
  click("用量与价格");
  edit('[aria-label="输入单价"]', "0");
  edit('[aria-label="输出单价"]', "4");
  click("刷新自动单价");
  await tick();
  assert.match(get("#pl-panel-usage").textContent!, /已保留手动价/);
  click("模型连接");
  click("获取模型");
  await tick();
  edit("#pl-model-id", "on");
  get("[role=option]").click();
  click("保存配置");
  await tick();
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(saved().profiles[0].price?.input, 0);
  assert.equal(saved().profiles[0].price?.output, 4);
  assert.equal(saved().profiles[0].price?.source, "手动");
});

test("a hanging automatic price lookup is aborted and cannot delay the write past the cutoff", async (t) => {
  const { click, edit, saved, runtime } = mount(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborted = false;
  runtime.price = (_, signal) =>
    new Promise(() => {
      signal.addEventListener("abort", () => {
        aborted = true;
      });
    });
  click("新增");
  edit("#pl-api-url", "https://new.invalid/v1");
  edit("#pl-model-id", "custom");
  click("保存配置");
  t.mock.timers.tick(1200);
  await tick();
  assert.ok(aborted);
  assert.equal(saved().profiles.length, 3);
  assert.equal(saved().profiles[2].model, "custom");
  assert.equal(saved().profiles[2].price, undefined);
});

test("task-only translation controls survive model edits and guard unsaved drafts", async (t) => {
  const { get, click, edit, saved } = mount(t);
  click("任务分配");
  assert.equal(get("#pl-translation-effort").value, "follow");
  assert.equal(get("#pl-selection-thinking").value, "collapsed");
  assert.equal(saved().translationEffort, undefined);
  edit("#pl-translation-effort", "deepseek");
  assert.match(get("#pl-translation-hint").textContent!, /thinking.type.*disabled.*不传 reasoning_effort/);
  edit("#pl-selection-thinking", "expanded");
  click("WebDAV");
  click("模型连接");
  click("新增");
  assert.match(get("#pl-panel-models").textContent!, /请先保存或放弃/);
  click("任务分配");
  click("保存配置");
  await tick();
  assert.equal(saved().translationEffort, "deepseek");
  assert.equal(saved().selectionThinking, "expanded");
  assert.equal(saved().profiles[0].effort, "medium");
  assert.deepEqual(saved().tasks, {});
  click("模型连接");
  edit("#pl-model-id", "changed");
  click("保存配置");
  await tick();
  click("任务分配");
  assert.equal(get("#pl-translation-effort").value, "deepseek");
  assert.equal(get("#pl-selection-thinking").value, "expanded");
  edit("#pl-translation-effort", "omit");
  assert.match(get("#pl-translation-hint").textContent!, /仍可能思考/);
  edit("#pl-translation-effort", "custom");
  assert.ok(!get("#pl-translation-custom").hidden);
  edit("#pl-translation-custom", "unsafe value");
  click("保存配置");
  await tick();
  assert.match(get("#pl-panel-tasks").textContent!, /自定义翻译档位须/);
  assert.equal(saved().translationEffort, "deepseek");
  edit("#pl-translation-custom", "fast_v2");
  edit("#pl-selection-thinking", "status");
  click("保存配置");
  await tick();
  assert.equal(saved().translationEffort, "custom:fast_v2");
  assert.equal(get("#pl-translation-custom").value, "fast_v2");
  assert.equal(saved().selectionThinking, "status");
  edit("#pl-translation-effort", "follow");
  edit("#pl-selection-thinking", "collapsed");
  click("保存配置");
  await tick();
  assert.ok(!("selectionThinking" in saved()) && !("translationEffort" in saved()));
});
