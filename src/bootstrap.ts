import { batch, detachTask, detail, progress } from "./batch";
import { listeners, openSettings } from "./config";
import { closeResearch, research } from "./researchView";
import { columnTitle, standalone } from "./library";
import { preferences } from "./preferences";
import { Readers } from "./reader";
import { Runtime } from "./runtime";

type Section = {
  body: HTMLElement;
  tabType: string;
  item: PaperItem;
  setEnabled: (enabled: boolean) => void;
};
type Main = { window: Window };
const cleanup: (() => void)[] = [];
const mounted = new Map<HTMLElement, () => void>();
let runtime: Runtime | undefined;
let currentReaders: Readers | undefined;

function ensureGlobals() {
  // Some Zotero builds omit AbortController from wantGlobalProperties.
  const scope = globalThis as any;
  const fallback = Zotero.getMainWindow() || Services.appShell.hiddenDOMWindow;
  for (const name of [
    "AbortController",
    "TextEncoder",
    "TextDecoder",
    "URL",
    "crypto",
    "fetch",
    "btoa",
    "atob",
    "setTimeout",
    "clearTimeout",
  ]) {
    if (scope[name] === undefined) {
      const value = fallback[name];
      scope[name] = ["fetch", "btoa", "atob", "setTimeout", "clearTimeout"].includes(name)
        ? value.bind(fallback)
        : value;
    }
  }
  if (!scope.crypto.randomUUID) {
    Object.defineProperty(scope.crypto, "randomUUID", {
      value: () => Services.uuid.generateUUID().toString().slice(1, -1),
    });
  }
}
function onMainWindowLoad({ window }: Main) {
  const doc = window.document;
  if (doc.getElementById("paperlens-fluent")) return;
  const link = doc.createElementNS("http://www.w3.org/1999/xhtml", "link");
  link.id = "paperlens-fluent";
  link.setAttribute("rel", "localization");
  link.setAttribute("href", "paperlens.ftl");
  (doc.querySelector("linkset") || doc.documentElement).append(link);
}
function detach(host: HTMLElement) {
  mounted.get(host)?.();
  mounted.delete(host);
  host.replaceChildren();
}
function onMainWindowUnload({ window }: Main) {
  const doc = window.document;
  closeResearch(doc);
  detachTask(doc);
  currentReaders?.unload(doc);
  for (const host of mounted.keys()) if (host.ownerDocument === doc) detach(host);
  doc.getElementById("paperlens-fluent")?.remove();
  doc.querySelectorAll(".pl-overlay").forEach((node) => node.remove());
}
async function startup({ id: pluginID, rootURI }: { id: string; rootURI: string }) {
  await Zotero.initializationPromise;
  ensureGlobals();
  const app = (runtime = new Runtime());
  await app.ledger.init();
  const readers = (currentReaders = new Readers(app));
  const icon = rootURI + "icon.svg";
  try {
    for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
    Zotero.PaperLens = { preferences: (host: HTMLElement) => preferences(host, app) };
    cleanup.push(() => {
      delete Zotero.PaperLens;
    });
    const pane = await Zotero.PreferencePanes.register({
      pluginID,
      id: "paperlens-settings",
      src: rootURI + "preferences.xhtml",
      image: icon,
      label: "纸镜 PaperLens",
    });
    cleanup.push(() => Zotero.PreferencePanes.unregister(pane));
    const column = Zotero.ItemTreeManager.registerColumn({
      pluginID,
      dataKey: "paperlens-title",
      label: "中文标题",
      flex: 2,
      zoteroPersist: ["width", "hidden", "sortDirection"],
      dataProvider: columnTitle,
    });
    if (!column) throw Error("PaperLens column registration failed");
    cleanup.push(() => Zotero.ItemTreeManager.unregisterColumn(column));
    const commands = (["title", "abstractNote"] as const).map((field) => ({
      menuType: "menuitem",
      l10nID: field === "title" ? "paperlens-title" : "paperlens-abstract",
      onCommand: (event: Event, context: { items: PaperItem[] }) =>
        batch(app, (event.target as Element).ownerDocument, context.items, field),
    }));
    const menu = Zotero.MenuManager.registerMenu({
      pluginID,
      menuID: "paperlens",
      target: "main/library/item",
      menus: [
        {
          menuType: "submenu",
          l10nID: "paperlens-menu",
          icon,
          menus: [
            ...commands,
            ...(["summary", "tags", "compare"] as const).map((mode) => ({
              menuType: "menuitem",
              l10nID: "paperlens-" + mode,
              onCommand: (event: Event, context: { items: PaperItem[] }) =>
                research(app, (event.target as Element).ownerDocument, context.items, mode),
            })),
            {
              menuType: "menuitem",
              l10nID: "paperlens-progress",
              onCommand: (event: Event) => progress(app, (event.target as Element).ownerDocument),
            },
            { menuType: "menuitem", l10nID: "paperlens-settings", onCommand: openSettings },
          ],
        },
      ],
    });
    if (!menu) throw Error("PaperLens menu registration failed");
    cleanup.push(() => Zotero.MenuManager.unregisterMenu(menu));
    readers.paneID = Zotero.ItemPaneManager.registerSection({
      pluginID,
      paneID: "paperlens",
      header: { icon, l10nID: "paperlens-header" },
      sidenav: { icon, l10nID: "paperlens-side" },
      onItemChange: ({ body, item, tabType, setEnabled }: Section) =>
        setEnabled(
          tabType === "reader" ||
            !!body.closest("item-details[data-tab-id]") ||
            !!item?.isRegularItem() ||
            !!(item && standalone(item)),
        ),
      onDestroy: ({ body }: Section) => detach(body),
      onRender: ({ body, item, tabType }: Section) => {
        detach(body);
        const details = body.closest("item-details") as HTMLElement | null;
        const tab = details?.dataset.tabId;
        if (tab) {
          const reader = Zotero.Reader.getByTabID(tab);
          if (reader?.itemID) mounted.set(body, readers.launcher(body, reader));
          else body.textContent = "请等待阅读器加载后重新打开纸镜。";
        } else if (tabType === "library" && item && (item.isRegularItem() || standalone(item)))
          detail(body, item, app);
      },
    });
    if (!readers.paneID) throw Error("PaperLens section registration failed");
    cleanup.push(() => Zotero.ItemPaneManager.unregisterSection(readers.paneID));
    cleanup.push(() => readers.dispose());
    for (const [type, handler] of [
      ["renderTextSelectionPopup", readers.selection],
      ["renderToolbar", readers.toolbar],
    ] as const) {
      Zotero.Reader.registerEventListener(type, handler, pluginID);
      cleanup.push(() => Zotero.Reader.unregisterEventListener(type, handler));
    }
    readers.attachExisting();
  } catch (e) {
    await shutdown();
    throw e;
  }
}
async function shutdown() {
  const flush = runtime?.stop();
  runtime = undefined;
  for (const window of Zotero.getMainWindows()) onMainWindowUnload({ window });
  for (const dispose of cleanup.splice(0).reverse()) {
    try {
      dispose();
    } catch {
      Zotero.debug("PaperLens: failed to remove a registration");
    }
  }
  currentReaders = undefined;
  listeners.clear();
  await flush;
}
Object.assign(globalThis, {
  startup,
  shutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  install() {},
  uninstall() {},
});
