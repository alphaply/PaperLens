import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, Script } from "node:vm";
import { buildSync } from "esbuild";
import { parseHTML } from "linkedom";

// Exercise the same browser IIFE as scripts/build.mjs without reading or writing dist.
const bundle = new Script(
  buildSync({
    entryPoints: ["src/bootstrap.ts"],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    write: false,
    charset: "utf8",
    legalComments: "none",
  }).outputFiles[0].text,
  { filename: "bootstrap.js" },
);
const manifest = JSON.parse(readFileSync("addon/manifest.json", "utf8"));
const params = {
  id: manifest.applications.zotero.id as string,
  version: manifest.version as string,
  rootURI: "jar:file:///test/paperlens.xpi!/",
};
const stages = ["prefs", "column", "menu", "section", "renderTextSelectionPopup", "renderToolbar"];
const uuid = "418b41b4-ea57-4915-ba20-94ff2d9eed55";
const newDocument = () => parseHTML("<html><head></head><body><linkset></linkset></body></html>").document;

// Based on Zotero 10.0.10 xpcom/plugins.js, preferencePanes.js, pluginAPI/ and reader.js.
// No automatic host cleanup here: the plugin must release its own registrations.
function host(headless = false) {
  const document = newDocument();
  const opened: string[] = [],
    debug: string[] = [],
    reads: string[] = [],
    attempts: string[] = [];
  const failure = { at: "" };
  const web = {
    URL,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    atob,
    btoa,
    crypto: { randomUUID: () => uuid },
    fetch() {
      throw Error("Unexpected network request");
    },
  };
  const window = {
    ...web,
    document,
    AbortController,
    crypto: {},
    ZoteroPane: { openPreferences: (id: string) => opened.push(id) },
    btoa(this: unknown, input: string) {
      assert.equal(this, window, "fallback DOM functions must be bound to their window");
      return btoa(input);
    },
  };
  const windows = headless ? [] : [window];
  const active = new Map<string, { key: string; options: Record<string, any> }>();
  type Handler = (event: unknown) => void;
  const handlers = new Map<string, Handler>();

  function manager(stage: string, idField: string) {
    return {
      register(options: Record<string, any>) {
        attempts.push(stage);
        assert.equal(options.pluginID, params.id);
        assert.ok(options[idField]);
        assert.equal(active.has(stage), false, "duplicate " + stage);
        if (failure.at === stage) return false;
        // PluginAPIBase returns a namespaced key. Different managers can share a key.
        const key =
          stage === "prefs" ? options.id : (params.id + "-" + options[idField]).replace(/[@.]/g, "\\$&");
        active.set(stage, { key, options });
        return key;
      },
      unregister(key: string) {
        assert.equal(key, active.get(stage)?.key, "wrong handle for " + stage);
        assert.ok(active.delete(stage), "duplicate unregister for " + stage);
        return true;
      },
    };
  }
  const prefs = manager("prefs", "id"),
    column = manager("column", "dataKey");
  const menu = manager("menu", "menuID"),
    section = manager("section", "paneID");
  const Zotero = {
    initializationPromise: Promise.resolve(),
    getMainWindow: () => windows[0] ?? null,
    getMainWindows: () => windows,
    debug: (message: string) => debug.push(message),
    Prefs: { get: () => undefined },
    PreferencePanes: {
      async register(options: Record<string, unknown>) {
        await Promise.resolve();
        const key = prefs.register(options);
        if (!key) throw Error("injected preference rejection");
        return key;
      },
      unregister: prefs.unregister,
    },
    ItemTreeManager: {
      registerColumn: column.register,
      unregisterColumn: column.unregister,
    },
    MenuManager: {
      registerMenu: menu.register,
      unregisterMenu: menu.unregister,
    },
    ItemPaneManager: {
      registerSection: section.register,
      unregisterSection: section.unregister,
    },
    Reader: {
      registerEventListener(type: string, handler: Handler, pluginID: string) {
        attempts.push(type);
        assert.equal(pluginID, params.id);
        assert.equal(typeof handler, "function");
        assert.equal(handlers.has(type), false);
        if (failure.at === type) throw Error("injected reader rejection");
        handlers.set(type, handler);
      },
      unregisterEventListener(type: string, handler: Handler) {
        assert.equal(handlers.get(type), handler, "listener identity for " + type);
        assert.ok(handlers.delete(type));
      },
    },
  };
  // The normal plugin sandbox gets web globals, but AbortController is not in
  // wantGlobalProperties. The reduced sandbox exercises the hidden window fallback.
  const scope = createContext({
    ...(!headless && web),
    Zotero,
    Services: {
      appShell: { hiddenDOMWindow: window },
      uuid: { generateUUID: () => "{" + uuid + "}" },
    },
    PathUtils: {
      profileDir: "mock-profile",
      join: (...parts: string[]) => parts.join("/"),
    },
    IOUtils: {
      async exists(path: string) {
        reads.push(path);
        return false;
      },
    },
  });
  bundle.runInContext(scope, { timeout: 2000 });
  function clean() {
    assert.deepEqual([...active.keys()], []);
    assert.deepEqual([...handlers.keys()], []);
    assert.equal(Object.hasOwn(Zotero, "PaperLens"), false);
    assert.equal(document.querySelector("#paperlens-fluent, .pl-overlay"), null);
    assert.deepEqual(debug, [], "shutdown caught a disposal failure");
  }
  return {
    scope,
    window,
    document,
    opened,
    reads,
    attempts,
    failure,
    handlers,
    clean,
    web,
    options: (stage: string) => active.get(stage)!.options,
    enable: () => scope.startup(params, 3),
    disable: () => scope.shutdown(params, 4),
  };
}

test("Zotero enable, window hooks, registered actions, disable and re-enable in the same sandbox", async () => {
  const h = host();
  const { document, scope, options, handlers } = h;
  let initialized!: () => void;
  scope.Zotero.initializationPromise = new Promise<void>((resolve) => {
    initialized = resolve;
  });
  for (let cycle = 0; cycle < 2; cycle++) {
    h.attempts.length = 0;
    const starting = h.enable();
    if (!cycle) {
      await Promise.resolve();
      assert.deepEqual(h.reads, []);
      assert.deepEqual(h.attempts, []);
      initialized();
    }
    await starting;
    assert.deepEqual(h.attempts, stages);
    assert.equal(h.reads[cycle], "mock-profile/paperlens-usage-v1.json");
    assert.equal(scope.AbortController, AbortController);
    assert.equal(scope.fetch, h.web.fetch);
    assert.equal(scope.crypto, h.web.crypto);
    assert.equal(typeof scope.Zotero.PaperLens.preferences, "function");
    const prefs = options("prefs");
    assert.equal(prefs.id, "paperlens-settings");
    assert.equal(prefs.src, params.rootURI + "preferences.xhtml");
    assert.equal(prefs.image, params.rootURI + "icon.svg");

    scope.onMainWindowLoad({ ...params, window: h.window }, 9);
    assert.equal(document.querySelectorAll("#paperlens-fluent").length, 1);
    assert.ok(document.querySelector('linkset > link[rel="localization"][href="paperlens.ftl"]'));
    const second = { document: newDocument() };
    second.document.querySelector("linkset")!.remove();
    scope.onMainWindowLoad({ ...params, window: second }, 9);
    assert.ok(second.document.querySelector("html > #paperlens-fluent"));
    scope.onMainWindowUnload({ ...params, window: second }, 10);
    assert.equal(second.document.querySelector("#paperlens-fluent"), null);
    assert.ok(document.querySelector("#paperlens-fluent"));

    const item = {
      id: 1,
      libraryID: 1,
      key: "TEST",
      library: { libraryType: "user" },
      isRegularItem: () => true,
      isEditable: () => false,
      getField: (field: string) => (field === "extra" ? "titleTranslation: 示例" : "Example"),
    };
    const attachment = { ...item, isRegularItem: () => false };
    const column = options("column");
    assert.equal(column.dataKey, "paperlens-title");
    assert.equal(column.dataProvider(item), "示例");
    assert.equal(column.dataProvider(attachment), "");
    const section = options("section");
    assert.equal(section.paneID, "paperlens");
    assert.equal(section.header.icon, prefs.image);
    assert.equal(section.sidenav.icon, prefs.image);
    const body = document.createElement("div");
    document.body.append(body);
    const enabled: boolean[] = [];
    const context = {
      body,
      item,
      tabType: "library",
      setEnabled: (v: boolean) => enabled.push(v),
    };
    section.onItemChange(context);
    section.onItemChange({ ...context, item: attachment });
    section.onItemChange({ ...context, item: attachment, tabType: "reader" });
    assert.deepEqual(enabled, [true, false, true]);
    section.onRender(context);
    assert.match(body.textContent!, /示例/);
    section.onDestroy(context);
    assert.equal(body.childElementCount, 0);
    body.remove();

    const menu = options("menu");
    assert.equal(menu.target, "main/library/item");
    const commands = Array.from(menu.menus[0].menus) as {
      l10nID: string;
      onCommand: (event?: unknown, context?: unknown) => void;
    }[];
    assert.deepEqual(
      commands.map((c) => c.l10nID),
      [
        "paperlens-title",
        "paperlens-abstract",
        "paperlens-summary",
        "paperlens-tags",
        "paperlens-compare",
        "paperlens-progress",
        "paperlens-settings",
      ],
    );
    for (const [index, mode] of [
      [2, "summary"],
      [3, "tags"],
      [4, "compare"],
    ] as const) {
      commands[index].onCommand({ target: document.body }, { items: [item] });
      const panel = document.querySelector(".pl-research-" + mode)!;
      assert.ok(panel);
      panel.querySelector<HTMLButtonElement>(".pl-work-head button:last-child")!.click();
      assert.equal(document.querySelector(".pl-research"), null);
    }
    commands[6].onCommand();
    commands[5].onCommand({ target: document.body });
    assert.match(document.querySelector(".pl-overlay")!.textContent!, /暂无任务/);
    document.querySelector<HTMLButtonElement>(".pl-overlay button")!.click();
    assert.equal(h.opened[cycle], prefs.id);
    commands[1].onCommand({ target: document.body }, { items: [item] });
    assert.ok(document.querySelector(".pl-overlay [role=dialog]"));

    const readerDoc = newDocument();
    const slot = readerDoc.createElement("div");
    readerDoc.body.append(slot);
    const event = {
      reader: { itemID: 1 },
      doc: readerDoc,
      params: { annotation: { text: "excerpt" } },
      append: (node: HTMLElement) => slot.append(node),
    };
    handlers.get("renderToolbar")!(event);
    handlers.get("renderTextSelectionPopup")!(event);
    assert.equal(slot.children.length, 2);
    assert.ok(slot.querySelector("button"));
    await h.disable();
    h.clean();
    assert.equal(slot.children.length, 0);
    assert.ok(slot.isConnected);
    assert.ok(readerDoc.querySelector("linkset"));
  }
});

test("startup without a main window obtains missing globals and the UUID fallback", async () => {
  const h = host(true);
  await h.enable();
  const { scope } = h;
  for (const name of [
    "TextEncoder",
    "TextDecoder",
    "URL",
    "AbortController",
    "setTimeout",
    "clearTimeout",
    "fetch",
  ]) {
    assert.equal(typeof scope[name], "function", name);
  }
  assert.equal(scope.atob(scope.btoa("ok")), "ok");
  assert.equal(scope.crypto.randomUUID(), uuid);
  assert.equal(scope.document, undefined);
  assert.equal(scope.window, undefined);
  await h.disable();
  h.clean();
});

for (const stage of stages) {
  test("rollback and retry after registration failure at " + stage, async () => {
    const h = host();
    h.failure.at = stage;
    await assert.rejects(h.enable(), /injected|registration failed/);
    assert.deepEqual(h.attempts, stages.slice(0, stages.indexOf(stage) + 1));
    h.clean();
    // A host shutdown following failed startup must not unregister twice.
    await h.disable();
    h.clean();
    h.failure.at = "";
    h.attempts.length = 0;
    await h.enable();
    assert.deepEqual(h.attempts, stages);
    await h.disable();
    h.clean();
  });
}

test("enable, disable and re-enable backfill PDF tabs and standalone windows without a render event", async () => {
  const h = host();
  const samples = ["tab-content", "zotero-reader"].map((name) => {
    const outer = name === "tab-content" ? h.document : newDocument();
    const container = outer.createElement("div");
    container.id = name;
    const frame = outer.createElement("browser");
    outer.body.append(container);
    container.append(frame);
    const doc = newDocument();
    const slot = doc.createElement("div");
    slot.className = "custom-sections";
    const end = doc.createElement("div");
    end.className = "end";
    end.append(slot);
    const bar = doc.createElement("div");
    bar.className = "toolbar";
    bar.append(end);
    doc.body.append(bar);
    return { slot, reader: { itemID: 1, _type: "pdf", _iframe: frame, _iframeWindow: doc.defaultView } };
  });
  h.scope.Zotero.Reader._readers = samples.map((s) => s.reader);
  for (let i = 0; i < 2; i++) {
    await h.enable();
    for (const { slot } of samples) assert.equal(slot.querySelectorAll(".pl-reader-action").length, 3);
    await h.disable();
    h.clean();
    for (const { slot } of samples) assert.equal(slot.childElementCount, 0);
  }
});
