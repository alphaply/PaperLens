import { readingSettings, commandSettings } from "./commands";
import {
  initialSettingsPage,
  address,
  hydrate,
  Notice,
  problem,
  removeProfile,
  saveProfile,
  settings,
  type Task,
} from "./config";
import {
  displayLabels,
  effortLabels,
  effortHint,
  validDisplay,
  validEffort,
  type TranslationPrefs,
} from "./translation";
import { validWindow } from "./ai/types";
import { searchSettings } from "./search";
import type { Profile } from "./ai/index";
import type { Runtime } from "./runtime";
import { button, el, input, option, root, row, status } from "./ui";
import { describe } from "./usage";
import { davPanel } from "./davPanel";
import { modelPicker } from "./modelPicker";
import { automaticPrice, pricing, usage } from "./preferencesUsage";
import { field, navigation, password, toggle, type Pane } from "./preferencesView";
import { preferencesStyles } from "./preferencesStyles";

function sample(doc: Document) {
  const canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas") as HTMLCanvasElement;
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "blue";
  ctx.fillRect(0, 0, 128, 128);
  return canvas.toDataURL();
}

export function preferences(
  host: HTMLElement,
  runtime: Runtime,
  selected?: string,
  result = "",
  page: Pane = initialSettingsPage(),
) {
  host.replaceChildren();
  const container = root(host, "pl-prefs");
  el(container, "style", preferencesStyles);
  const config = settings();
  const signature = JSON.stringify(config);
  const { profiles, tasks } = config;
  const saved = selected === undefined ? profiles[0] : profiles.find((p) => p.id === selected);
  const id = saved?.id ?? Zotero.Utilities.randomString(16);
  const refresh = (next?: string, note = "") => preferences(host, runtime, next, note);

  const layout = el(container, "div", "", "pl-prefs-layout");
  const nav = el(layout, "div", "", "pl-settings-nav");
  const main = el(layout, "div");
  const { panels, show } = navigation(main, (next) => {
    page = next;
    if (next === "usage") stats();
    if (next === "search") search.refresh();
  });
  nav.append(main.querySelector(".pl-tabs")!);
  nav.append(main.querySelector(".pl-nav-picker")!);
  const search = searchSettings(panels.search);
  button(panels.search, "返回模型设置", () => show("models"));
  readingSettings(panels.reading, runtime);
  const editor = commandSettings(
    panels.commands,
    () => {
      if (active || syncing || dirty) throw new Notice("请先完成当前任务并保存或放弃模型修改。");
      checkUnchanged();
    },
    () => preferences(host, runtime, saved?.id, "", "commands"),
  );
  const form = el(panels.models, "fieldset");
  const taskForm = el(panels.tasks, "fieldset");
  const priceForm = el(panels.usage, "fieldset");
  const forms = [form, taskForm, priceForm];
  let active: AbortController | undefined;
  let syncing = false;
  let dirty = false;

  const header = row(form);
  const pick = el(header, "select");
  pick.setAttribute("aria-label", "模型配置");
  for (const p of profiles) option(pick, p.name, p.id);
  if (!saved) option(pick, "新配置", "");
  pick.value = saved?.id ?? "";
  pick.onchange = () => {
    const next = pick.value;
    pick.value = saved?.id ?? "";
    if (canLeave()) refresh(next);
  };
  button(header, "新增", () => {
    if (canLeave()) refresh("");
  });
  const remove = button(
    header,
    "删除",
    () => {
      if (!saved || !canLeave()) return;
      if (remove.textContent === "删除") {
        remove.textContent = "确认删除配置和密钥";
        return;
      }
      try {
        checkUnchanged();
        removeProfile(id);
        refresh(undefined, "已删除配置和本机密钥。");
      } catch (e) {
        warning.textContent = problem(e);
      }
    },
    "pl-remove",
  );
  remove.hidden = !saved;
  const warning = status(form);
  warning.classList.add("pl-error");
  function canLeave() {
    if (active || syncing) return false;
    if (editor.dirty()) {
      warning.textContent = "请先保存或取消快捷指令编辑。";
      return false;
    }
    if (dirty) warning.textContent = "请先保存或放弃模型修改，再切换、新增或删除配置。";
    return !dirty;
  }

  const basic = el(form, "div", "", "pl-form");
  const addressBox = field(basic, "API 地址", "pl-api-url");
  const url = input(addressBox, "填写服务基础地址", saved?.baseURL);
  url.id = "pl-api-url";
  url.setAttribute("aria-label", "API 地址");
  url.autocomplete = "off";
  url.spellcheck = false;
  const risk = el(addressBox, "div", "", "pl-meta pl-risk");
  const keyBox = field(basic, "API Key", "pl-api-key");
  const secret = password(row(keyBox));
  const keyNote = status(keyBox);
  const picker = modelPicker(
    field(basic, "模型 ID", "pl-model-id"),
    saved?.model ?? "",
    () =>
      run(
        picker.note,
        async (signal) => {
          picker.reset();
          picker.note.textContent = "正在获取模型…";
          const data = await runtime.models(read(true), signal);
          check(signal);
          const match = picker.populate(data);
          effortOptions(match?.efforts);
          if (match?.contextWindow && !windowSize.value) {
            windowSize.value = String(match.contextWindow);
            markDirty();
          }
          if (match?.price && rates.empty()) {
            rates.display(match.price);
            markDirty();
          }
        },
        {
          after: () => {
            if (page === "models") {
              picker.field.focus();
              picker.field.select?.();
            }
          },
        },
      ),
    (item) => {
      const next = picker.field.value.trim();
      if (next !== pricedModel) {
        const restored = saved?.model === next && saved.baseURL === url.value ? saved.price : undefined;
        rates.changeModel(
          pricedModel,
          next,
          restored?.source === "手动" ? restored : (item?.price ?? restored),
        );
        const size = saved?.model === next && saved.baseURL === url.value ? saved.contextWindow : undefined;
        windowSize.value = String(size ?? item?.contextWindow ?? "");
        pricedModel = next;
      }
      effortOptions(item?.efforts);
      markDirty();
    },
  );
  let pricedModel = picker.field.value.trim();

  const actions = row(form);
  actions.classList.add("pl-model-actions");
  const discards: HTMLButtonElement[] = [];
  function saveActions(parent: HTMLElement, note: HTMLElement) {
    button(parent, "保存配置", () => save(note), "pl-primary");
    const discard = button(
      parent,
      "放弃模型修改",
      () => {
        if (!active && !syncing) {
          if (editor.dirty() && !host.ownerDocument.defaultView?.confirm("同时放弃快捷指令的未保存修改？"))
            return;
          preferences(host, runtime, saved?.id, "已放弃未保存的修改。", page);
        }
      },
      "pl-quiet",
    );
    discard.hidden = true;
    discards.push(discard);
  }
  const message = status(form);
  saveActions(actions, message);
  button(actions, "测试文本", () => test(false));
  const testImage = button(actions, "测试图片", () => test(true));
  actions.append(discards[0]);
  el(form, "div", "测试会发送内置短句或蓝色小图，可能计费。", "pl-meta pl-test-hint");

  const extra = el(form, "div", "", "pl-form pl-section");
  const name = input(field(extra, "配置名称", "pl-name"), "默认使用模型 ID", saved?.name);
  name.id = "pl-name";
  el(extra, "span", "模型能力", "pl-label");
  const switches = el(extra, "div", "", "pl-switches");
  switches.setAttribute("role", "group");
  switches.setAttribute("aria-label", "模型能力");
  const vision = toggle(switches, "图片", saved?.vision);
  const tools = toggle(switches, "工具", saved?.tools);
  const enabled = toggle(switches, "Effort", saved?.effortEnabled);
  const windowBox = field(extra, "上下文窗口", "pl-context-window");
  const windowSize = input(windowBox, "默认 32768", String(saved?.contextWindow ?? ""));
  windowSize.id = "pl-context-window";
  windowSize.inputMode = "numeric";
  windowSize.setAttribute("aria-label", "上下文窗口");
  el(windowBox, "div", "单位为 tokens。可按服务商提供的上限修改，留空使用 32768。", "pl-meta");
  const effortLine = row(field(extra, "推理强度", "pl-effort"));
  const quick = el(effortLine, "select");
  quick.setAttribute("aria-label", "Effort 快选");
  quick.id = "pl-effort";
  const effort = input(effortLine, "手填 Effort 档位", saved?.effort);
  effort.id = "pl-custom-effort";
  const custom = "@custom";
  function effortOptions(choices?: string[]) {
    const manual = quick.value === custom;
    quick.replaceChildren();
    option(quick, "跟随模型", "");
    for (const value of choices?.length ? choices : ["low", "medium", "high"])
      if (value !== "default") option(quick, value, value);
    option(quick, "手动输入", custom);
    const value = effort.value.trim();
    const preset = value === "default" ? "" : value;
    quick.value = !manual && Array.from(quick.options).some((o) => o.value === preset) ? preset : custom;
    effort.hidden = quick.value !== custom;
  }
  quick.onchange = () => {
    effort.hidden = quick.value !== custom;
    effort.value = effort.hidden ? quick.value : "";
    if (!effort.hidden) effort.focus();
  };
  effortOptions();
  function capabilities() {
    effort.disabled = quick.disabled = !enabled.checked;
    testImage.disabled = !vision.checked;
  }
  enabled.onchange = vision.onchange = capabilities;
  capabilities();
  const keyManagement = el(form, "div", "", "pl-key-management");
  el(keyManagement, "span", "密钥管理");
  const clear = toggle(keyManagement, "保存时清除本机旧密钥", false);
  function connection() {
    risk.textContent = /^http:\/\//i.test(url.value.trim())
      ? "HTTP 不加密，密钥和内容可能被读取。仅在可信网络使用。"
      : "";
    let reuse = false;
    try {
      reuse = !!saved && address(url.value) === saved.baseURL;
    } catch {
      // Allow partial input. Validate again when the user saves or connects.
    }
    keyManagement.hidden = !reuse;
    secret.placeholder = reuse ? "留空沿用当前地址的本机密钥" : "只保存在本机凭据存储";
  }
  connection();
  let previousURL = url.value;
  url.oninput = url.onchange = () => {
    if (url.value === previousURL) return;
    previousURL = url.value;
    const hadSecret = !!secret.value;
    secret.value = "";
    secret.disabled = clear.checked = false;
    picker.reset();
    effortOptions();
    rates.reset();
    windowSize.value = "";
    connection();
    if (saved || hadSecret) keyNote.textContent = "地址已变更，原密钥不会发送到新地址。";
  };
  secret.oninput = () => {
    clear.checked = false;
    picker.reset();
    keyNote.textContent = "";
  };
  clear.onchange = () => {
    if (clear.checked) secret.value = "";
    secret.disabled = clear.checked;
    picker.reset();
  };

  el(taskForm, "strong", "为各项任务选择模型");
  el(taskForm, "div", "未指定时使用列表中的第一个配置。", "pl-meta");
  const assignments = el(taskForm, "div", "", "pl-form");
  const reasoning = el(assignments, "div", "", "pl-translation");
  const effortBox = field(reasoning, "翻译推理", "pl-translation-effort");
  const mode = el(effortBox, "select");
  mode.id = "pl-translation-effort";
  mode.setAttribute("aria-label", "翻译推理");
  for (const [key, label] of Object.entries(effortLabels)) option(mode, label, key);
  option(mode, "手动输入档位", "custom");
  const manual = config.translationEffort?.startsWith("custom:");
  mode.value = manual ? "custom" : (config.translationEffort ?? "follow");
  const customEffort = input(effortBox, "自定义翻译档位", manual ? config.translationEffort?.slice(7) : "");
  customEffort.id = "pl-translation-custom";
  customEffort.maxLength = 24;
  const why = el(effortBox, "div", "", "pl-meta");
  why.id = "pl-translation-hint";
  mode.setAttribute("aria-describedby", why.id);
  function updateReasoning() {
    customEffort.hidden = mode.value !== "custom";
    why.textContent = effortHint(mode.value);
  }
  mode.onchange = updateReasoning;
  updateReasoning();
  el(
    effortBox,
    "div",
    "只影响选文翻译、文库标题和原摘要翻译。选文解释仍用翻译模型原配置，问答等任务不变。",
    "pl-meta",
  );
  const displayBox = field(reasoning, "选文思考", "pl-selection-thinking");
  const display = el(displayBox, "select");
  display.id = "pl-selection-thinking";
  display.setAttribute("aria-label", "选文思考");
  for (const [key, label] of Object.entries(displayLabels)) option(display, label, key);
  display.value = config.selectionThinking ?? "collapsed";
  el(displayBox, "div", "仅在翻译或解释时临时展示服务返回的思考片段，正文到达即清除。", "pl-meta");
  function translationPrefs(): TranslationPrefs {
    const effort = mode.value === "custom" ? "custom:" + customEffort.value.trim() : mode.value;
    if (!validEffort(effort))
      throw new Notice("自定义翻译档位须以小写字母开头，限 1–24 个小写字母、数字、连字符或下划线。");
    if (!validDisplay(display.value)) throw new Notice("请选择选文思考展示方式。");
    return {
      translationEffort: effort === "follow" ? undefined : effort,
      selectionThinking: display.value === "collapsed" ? undefined : display.value,
    };
  }
  const assignment: Partial<Record<Task, HTMLSelectElement>> = {};
  for (const [task, title] of [
    ["translate", "翻译"],
    ["chat", "问答"],
    ["image", "看图"],
  ] as const) {
    const select = el(field(assignments, title, "pl-task-" + task), "select");
    select.id = "pl-task-" + task;
    select.setAttribute("aria-label", title);
    option(select, "主配置 · " + (profiles[0]?.name ?? "首项"), "");
    for (const p of profiles) option(select, p.name, p.id);
    if (!saved) option(select, "当前新配置", id);
    select.value = tasks[task] ?? "";
    assignment[task] = select;
    if (task === "translate") assignments.append(reasoning);
  }
  const taskActions = row(taskForm);
  const taskNote = status(taskForm);
  saveActions(taskActions, taskNote);
  const priceLabel = el(priceForm, "div", "", "pl-meta");
  const rates = pricing(priceForm, saved?.price, () =>
    run(priceNote, async (signal) => {
      if (rates.manual()) throw new Notice("已保留手动价。请先清空单价再刷新。");
      const p = read(true);
      requireModel(p);
      const price = await runtime.price(p, signal);
      check(signal);
      if (price) {
        rates.display(price);
        markDirty();
      }
      priceNote.textContent = price ? "已获取自动单价，保存后生效。" : "未匹配到单价，已保留当前值。";
    }),
  );
  const priceActions = row(priceForm);
  const priceNote = status(priceForm);
  saveActions(priceActions, priceNote);
  const stats = usage(panels.usage, runtime, profiles);
  function describeDraft() {
    priceLabel.textContent = "当前模型 · " + (picker.field.value.trim() || "尚未填写 ID");
  }
  describeDraft();
  const notices = { models: message, tasks: taskNote, usage: priceNote };
  if (page === "models" || page === "tasks" || page === "usage") notices[page].textContent = result;

  function read(skipRates = false): Profile {
    const baseURL = address(url.value);
    const apiKey =
      secret.value.trim() || (!clear.checked && saved?.baseURL === baseURL ? hydrate(saved).apiKey : "");
    const model = picker.field.value.trim();
    const size = windowSize.value.trim();
    if (size && !skipRates && (!/^\d+$/.test(size) || !validWindow(Number(size))))
      throw new Notice("上下文窗口须为 1024 到 16777216 的整数。");
    return {
      contextWindow: size ? Number(size) : undefined,
      id,
      baseURL,
      apiKey,
      model,
      name: name.value.trim() || model,
      vision: vision.checked,
      tools: tools.checked,
      effort: effort.value.trim(),
      effortEnabled: enabled.checked,
      price: skipRates ? undefined : rates.read(),
    };
  }
  function requireModel(p: Profile) {
    if (!p.model) throw new Notice("请在「模型连接」填写模型 ID。");
  }
  function checkUnchanged() {
    if (signature !== JSON.stringify(settings()))
      throw new Notice("配置已发生变化，请重新打开设置后再保存。");
  }
  function save(note: HTMLElement) {
    run(
      note,
      async (signal) => {
        check(signal);
        checkUnchanged();
        if (editor.dirty()) throw new Notice("请先保存或取消快捷指令编辑。");
        const translation = translationPrefs();
        const p = read();
        requireModel(p);
        if (!p.price) {
          note.textContent = "正在查询单价，缺价仍会保存…";
          p.price = await automaticPrice(runtime, p, signal);
          check(signal);
          checkUnchanged();
        }
        await saveProfile(
          p,
          {
            translate: assignment.translate!.value || undefined,
            chat: assignment.chat!.value || undefined,
            image: assignment.image!.value || undefined,
          },
          translation,
        );
        if (container.isConnected && !signal.aborted)
          preferences(
            host,
            runtime,
            id,
            "配置已保存" + (p.price ? " · " + p.price.source : " · 单价未知"),
            page === "dav" ? "models" : page,
          );
      },
      { saving: true },
    );
  }
  function test(image: boolean) {
    run(message, async (signal) => {
      const p = read();
      requireModel(p);
      const answer = image
        ? await runtime.ask(
            p,
            [{ role: "user", content: "这张图是什么颜色？", images: [sample(host.ownerDocument)] }],
            signal,
            { stream: false },
          )
        : await runtime.ask(p, [{ role: "user", content: "Reply OK." }], signal);
      check(signal);
      message.textContent =
        (image ? "蓝色测试图 · " + answer.text.slice(0, 100) : "流式文本测试完成") +
        " · " +
        describe(answer.usage);
    });
  }
  const cancellations = [panels.models, panels.tasks, panels.usage].map((panel) => {
    const line = row(panel);
    const busy = status(line);
    const cancel = button(line, "取消操作", () => active?.abort());
    return { line, busy, cancel };
  });
  let saving = false;
  function interlock() {
    editor.form.disabled = !!active || syncing;
    for (const form of forms) form.disabled = !!active || syncing;
    for (const { line, busy, cancel } of cancellations) {
      line.hidden = (!active || saving) && !syncing;
      busy.textContent = syncing ? "WebDAV 操作进行中" : "";
      cancel.hidden = !active;
    }
  }
  function markDirty() {
    dirty = true;
    remove.textContent = "删除";
    warning.textContent = "";
    for (const discard of discards) discard.hidden = false;
    for (const note of Object.values(notices)) note.textContent = "";
    describeDraft();
  }
  for (const section of forms) {
    for (const event of ["input", "change"])
      section.addEventListener(event, (e) => {
        if (e.target !== pick) markDirty();
      });
  }
  function check(signal: AbortSignal) {
    if (signal.aborted || !container.isConnected || runtime.stopped) throw new Notice("已取消。");
  }
  async function run(
    note: HTMLElement,
    work: (signal: AbortSignal) => Promise<void>,
    options: { after?: () => void; saving?: boolean } = {},
  ) {
    if (active || syncing || runtime.stopped || !container.isConnected) return;
    const c = (active = runtime.controller());
    saving = !!options.saving;
    interlock();
    note.classList.remove("pl-error");
    note.textContent = "处理中…";
    const abort = () => c.abort();
    const view = host.ownerDocument.defaultView;
    view?.addEventListener("unload", abort, { once: true });
    let success = false;
    try {
      await work(c.signal);
      success = true;
    } catch (e) {
      note.classList.add("pl-error");
      note.textContent = problem(e);
    } finally {
      view?.removeEventListener("unload", abort);
      runtime.release(c);
      active = undefined;
      saving = false;
      interlock();
      if (container.isConnected) {
        if (success) options.after?.();
        if (page === "usage") stats();
      }
    }
  }
  davPanel(panels.dav, runtime, refresh, {
    canReplace: () => !dirty && !active && !editor.dirty(),
    onBusy: (busy) => {
      syncing = busy;
      interlock();
    },
  });
  interlock();
  show(page);
}
