import { displayLabels, effortLabel } from "./translation";
import { address, listeners, Notice, settings, writeSettings, type Settings } from "./config";
import { davStyles } from "./davStyles";
import type { Runtime } from "./runtime";
import {
  createSnapshot, createWebDAV, diffSettings, parseSettings, restoreSnapshot, serializeSettings,
  SyncError, type Baseline, type Preview, type SyncSettings,
} from "./sync/index";
import { safeAddress } from "./sync/errors";
import { button, el, input, row, status } from "./ui";

const backupKey = "extensions.paperlens.dav.snapshot.v1";
const baseKey = "extensions.paperlens.dav.baseline.v1";
const connectionKey = "extensions.paperlens.dav.connection.v1";
const file = "/PaperLens/settings.v1.json";
type Client = ReturnType<typeof createWebDAV>;
type Refresh = (next?: string, note?: string) => void;
type Guard = { canReplace: () => boolean; onBusy: (busy: boolean) => void };

function connectionInfo(baseURL: string, username: string) {
  if (typeof username !== "string" || !username.trim() || /[:\x00-\x1f\x7f]/.test(username) ||
      username.length > 8192) throw new SyncError("credentials");
  return { baseURL: safeAddress(baseURL), username: username.trim() };
}

function rememberedConnection() {
  try {
    const raw = Zotero.Prefs.get(connectionKey, true);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Object.keys(data).some(k => k !== "baseURL" && k !== "username")) return;
    const { baseURL, username } = data;
    return connectionInfo(baseURL, username);
  } catch {
    return;
  }
}

function supported(data: SyncSettings) {
  return data.glossary === undefined && data.targetLanguage === undefined;
}

function current(signature: string) {
  const local = settings();
  // Also reject changes to local-only fields, e.g. a newly edited manual price.
  if (JSON.stringify(local) !== signature) throw new Notice("本机配置已更改，请重新预览。");
  return local;
}

function mergeLocal(local: Settings, incoming: SyncSettings): Settings {
  const old = new Map(local.profiles.map(p => [p.id, p]));
  const profiles = incoming.profiles.map(p => {
    const match = old.get(p.id);
    const price = match?.price;
    if (!match || address(match.baseURL) !== p.baseURL || match.model !== p.model ||
        !price || price.source !== "手动") return p;
    const { input, output, cached, source, updatedAt } = price;
    return { ...p, price: { input, output, cached, source, updatedAt } };
  });
  return { profiles, tasks: incoming.tasks, prompts:incoming.prompts,
    translationEffort: incoming.translationEffort, selectionThinking: incoming.selectionThinking };
}

function saveBackup(snapshot: string) {
  // Never put a hydrated profile, price cache or login entry in the backup.
  Zotero.Prefs.set(backupKey, snapshot, true);
  if (Zotero.Prefs.get(backupKey, true) !== snapshot) throw new Notice("本机备份未能保存，已停止。");
}

// Conflict detection must not implicitly opt the user into saving the DAV login.
async function connectionId(username: string, url: string) {
  try {
    const data = new TextEncoder().encode(JSON.stringify([username, url]));
    const hash = await crypto.subtle.digest("SHA-256", data);
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  } catch {
    return undefined;
  }
}

function saveBaseline(identity: string | undefined, baseline: Baseline) {
  // One last successful sync on this device. This is only a hint for the diff,
  // never a replacement for a fresh preview or its conditional write.
  const warning = " 最近同步基线未保存，下次请核对两端差异。";
  if (!identity) return warning;
  try {
    const { version, settings } = baseline;
    Zotero.Prefs.set(baseKey, JSON.stringify({ identity, baseline: { version, settings } }), true);
    return "";
  } catch {
    return warning;
  }
}

function diverged(identity: string | undefined, username: string, review: Preview) {
  try {
    const raw = Zotero.Prefs.get(baseKey, true);
    if (!raw || !review.remote) return false;
    const last = JSON.parse(raw);
    const base = last.baseline;
    // The previous release stored the account and destination in clear text.
    const matches = last.identity ? last.identity === identity
      : last.username === username && base.url === review.remote.url;
    if (!matches || base.version !== 1) return false;
    const before = serializeSettings(base.settings);
    return before !== serializeSettings(review.local) && before !== serializeSettings(review.remote.settings);
  } catch {
    return false;
  }
}

function showDiff(parent: HTMLElement, local: SyncSettings, other: SyncSettings | undefined, label: string) {
  const diff = other && diffSettings(local, other);
  const names = { profiles: "模型配置", tasks: "任务分工", translationEffort: "翻译推理", selectionThinking: "选文思考展示", targetLanguage: "目标语言", prompts: "提示词", glossary: "术语表" };
  el(parent, "strong", diff ? (diff.changes.map(c => names[c.field]).join("、") || "两端一致") : "远端尚无配置文件");
  const columns = el(parent, "div");
  columns.style.cssText = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;max-height:280px;overflow:auto";
  columns.tabIndex = 0;
  columns.setAttribute("role", "region");
  columns.setAttribute("aria-label", "本机与" + label + "配置对照");
  el(columns, "strong", "本机已保存");
  el(columns, "strong", label + (other ? "" : " · 无配置文件"));
  function pair(left: string, right: string) {
    for (const value of [left, right]) {
      const box = el(columns, "div", value || "无此项", "pl-text pl-meta");
      box.style.cssText = "border-top:1px solid var(--pl-border);padding-block:4px;unicode-bidi:plaintext";
      if (left !== right) {
        box.style.background = "var(--pl-subtle)";
        el(box, "div", value ? (left && right ? "有差异" : "仅此端") : "缺少", "pl-meta");
      }
    }
  }
  const describe = (data: SyncSettings | undefined, id: string) => {
    const index = data?.profiles.findIndex(p => p.id === id) ?? -1;
    const p = data?.profiles[index];
    if (!p) return "";
    const flag = (v?: boolean) => v === false ? "关" : "开";
    return [
      (index === 0 ? "主配置" : "第 " + (index + 1) + " 项") + " · " + p.name + " (" + p.id + ")",
      p.model, p.baseURL, "图片" + flag(p.vision) + " · 工具" + flag(p.tools),
      "上下文 " + (p.contextWindow ?? "默认 32768") + " tokens",
      "Effort " + flag(p.effortEnabled) + " · " + (p.effort || "跟随模型"),
    ].join("\n");
  };
  const ids = new Set([...local.profiles, ...(other?.profiles ?? [])].map(p => p.id));
  for (const id of ids) pair(describe(local, id), describe(other, id));
  for (const [key, title] of [["translate", "翻译"], ["chat", "问答"], ["image", "看图"]] as const) {
    const task = (data?: SyncSettings) => data ? title + " · " + (data.tasks[key] || "主配置") : "";
    pair(task(local), task(other));
  }
  const effort = (data?: SyncSettings) => data ? "翻译推理 · " + effortLabel(data.translationEffort) : "";
  const display = (data?: SyncSettings) => data ? "选文思考 · " + displayLabels[data.selectionThinking ?? "collapsed"] : "";
  pair(effort(local), effort(other));
  pair(display(local), display(other));
  const describePrompts=(data?:SyncSettings)=>data?.prompts?.map((p,i)=>(i+1)+" · "+p.name+"\n"+p.text).join("\n\n")||"";
  if (local.prompts||other?.prompts) pair(describePrompts(local),describePrompts(other));
  const changed = other?.profiles.filter(p => diff?.needsCredentials.includes(p.id)) ?? [];
  if (changed.length) {
    el(parent, "div", "若采用" + label + "，以下模型为新增或地址已变。请核对地址，在本机重新配置 API Key。\n" +
      changed.map(p => p.name + " · " + p.model + " → " + p.baseURL).join("\n"), "pl-meta pl-error");
  }
  return changed;
}

/** The host owns tab navigation. Only disable this panel's fields during a request. */
export function davPanel(container: HTMLElement, runtime: Runtime, refresh: Refresh, guard?: Guard): void {
  const panel = el(container, "section", "", "pl-dav");
  el(panel, "style", davStyles);
  el(panel, "h3", "WebDAV · 手动同步配置");
  el(panel, "div", "同步已保存的模型、任务分工和自定义指令。指令是明文，请勿填写密钥。", "pl-meta");
  const controls = el(panel, "fieldset");
  const saved = rememberedConnection();
  function field(title: string, hint: string, value = "", type = "text") {
    const label = el(controls, "label", "", "pl-dav-field");
    el(label, "span", title);
    const box = input(label, hint, value, type);
    box.autocomplete = "off";
    box.setAttribute("aria-label", title);
    return box;
  }
  const url = field("父目录 URL", "https://dav.example/users/name/", saved?.baseURL);
  const danger = el(controls, "div", "", "pl-risk pl-error");
  danger.setAttribute("role","alert");
  const user = field("用户名", "WebDAV 用户名", saved?.username);
  const password = field("密码", "仅本次使用，不保存", "", "password");
  const rememberLabel = el(controls, "label", "", "pl-dav-check pl-dav-remember");
  const remember = input(rememberLabel, "在本机记住父目录和用户名", "", "checkbox");
  remember.checked = !!saved;
  rememberLabel.append("在本机记住父目录和用户名");
  const memoryNote = status(controls);
  const connection = el(controls, "div", "", "pl-row pl-dav-connection");
  button(connection, "测试连接", () => run(async signal => {
    const remote = await connect().test(signal);
    return probeFailed ? "连接可用，但上次条件写入验证失败，本次连接只读。" : !remote ? "目录可用，尚无配置文件。" : !remote.etag
      ? "连接成功。缺少稳定的强 ETag，只能拉取。"
      : "连接成功，已取得强 ETag。";
  }, { connection: true }));
  button(connection, "创建 PaperLens 目录", () => run(async signal => {
    await connect().createDirectory(signal);
    return "PaperLens 目录已就绪。";
  }, { connection: true, writing: true }));
  const connectionNote = status(controls);
  const target = el(controls, "div", "", "pl-dav-target");
  el(target, "span", "目标文件", "pl-meta");
  el(target, "span", file.slice(1), "pl-text");
  const actions = row(controls);
  button(actions, "预览并上传", () => preview("upload"), "pl-primary");
  button(actions, "预览并拉取", () => preview("pull"), "pl-primary");
  button(actions, "预览恢复本机备份", () => run(async () => {
    const raw = Zotero.Prefs.get(backupKey, true);
    if (!raw) throw new Notice("尚无本机备份。");
    const restored = restoreSnapshot(raw);
    const local = settings();
    const signature = JSON.stringify(local);
    const clean = parseSettings(serializeSettings(local));
    const changed = showDiff(reviewBox, clean, restored, "本机备份");
    if (!supported(restored) || !supported(clean)) return unsupported();
    confirmLocal("确认恢复", changed.length, false, () => {
      if (Zotero.Prefs.get(backupKey, true) !== raw) throw new Notice("备份已更改，请重新预览。");
      const now = current(signature);
      apply(now, restored, createSnapshot(now), "已恢复备份。");
    });
    cancelPreview();
    return "恢复前会将当前配置保存为新备份。";
  }, { offline: true }));
  const note = status(controls);
  note.setAttribute("aria-live", "polite");
  const reviewBox = el(controls, "div", "", "pl-dav-review");
  const draftNote = status(controls);
  draftNote.className = "pl-meta pl-error";
  const stop = button(panel, "取消操作", () => active?.abort());
  stop.hidden = true;
  const help = el(panel, "details");
  el(help, "summary", "同步范围与连接说明");
  const destination = el(help, "div", "", "pl-text pl-meta");
  el(help, "div", "填写已有父目录，首次可创建 PaperLens 子目录。修改地址或用户名会清空密码。", "pl-meta");
  el(help, "div", "同步模型名称、ID、地址、能力、上下文窗口、Effort、任务分工、翻译推理、选文展示偏好与自定义指令。单价、对话、图片、缓存和统计留在本机，不改动文库或附件同步。", "pl-meta");
  el(help, "div", "测试和预览只读。拉取前自动备份。上传前会创建并删除临时文件以验证条件写入，验证失败则只读，中断可能留下临时文件。", "pl-meta");
  let active: AbortController | undefined;
  let probeFailed = false;
  let revision = 0;
  let disposed = false;
  let decisions: HTMLElement | undefined;

  function parentURL() {
    return safeAddress(url.value.trim());
  }
  function saveConnection() {
    memoryNote.className = "pl-meta";
    memoryNote.textContent = "";
    let value = "";
    if (remember.checked) {
      try {
        value = JSON.stringify(connectionInfo(url.value.trim(), user.value));
      } catch {
        memoryNote.textContent = "填写有效的父目录和用户名后会自动记住。";
      }
    }
    try {
      if (value !== (Zotero.Prefs.get(connectionKey, true) || "")) {
        Zotero.Prefs.set(connectionKey, value, true);
      }
    } catch {
      memoryNote.className = "pl-meta pl-error";
      memoryNote.textContent = value ? "未能在本机记住连接信息。" : "未能清除本机连接信息。";
    }
  }
  remember.onchange = saveConnection;
  let previousTarget = [url.value, user.value];
  url.onchange = user.onchange = () => {
    if (previousTarget[0] !== url.value || previousTarget[1] !== user.value) edit(true);
    if (remember.checked) saveConnection();
  };
  function connect() {
    if (remember.checked) saveConnection();
    if (!password.value) throw new SyncError("credentials");
    return createWebDAV({ baseURL: parentURL(), username: user.value.trim(), password: password.value });
  }
  function clear() {
    revision++;
    reviewBox.replaceChildren();
    decisions = undefined;
    draftNote.textContent = "";
  }
  function decisionRow() {
    return decisions ??= row(reviewBox);
  }
  function cancelPreview() {
    button(decisionRow(), "取消预览", () => {
      clear();
      note.className = "pl-meta";
      note.textContent = "已取消预览。";
    });
  }
  function edit(clearPassword: boolean) {
    active?.abort();
    clear();
    probeFailed = false;
    if (clearPassword) {
      password.value = "";
      previousTarget = [url.value,user.value];
    }
    danger.textContent = /^http:\/\//i.test(url.value.trim()) ? "HTTP 明文传输，用户名、密码和配置可能被窃取或篡改。建议改用 HTTPS。" : "";
    connectionNote.textContent = "";
    note.textContent = "";
    try {
      destination.textContent = "完整路径 · " + parentURL() + file;
    } catch {
      destination.textContent = "请填写 HTTPS 或 HTTP 父目录，优先使用 HTTPS。";
    }
  }
  url.oninput = user.oninput = () => edit(true);
  password.oninput = () => edit(false);
  edit(false);

  const view = panel.ownerDocument.defaultView;
  const observer = view && new view.MutationObserver(() => { if (!panel.isConnected) dispose(); });
  function dispose() {
    disposed = true;
    active?.abort();
    password.value = "";
    clear();
    observer?.disconnect();
    view?.removeEventListener("unload", dispose);
  }
  observer?.observe(panel.ownerDocument.documentElement, { childList: true, subtree: true });
  view?.addEventListener("unload", dispose, { once: true });

  function check(signal: AbortSignal) {
    if (signal.aborted || disposed || runtime.stopped || !panel.isConnected) throw new SyncError("cancelled");
  }
  async function run(work: (signal: AbortSignal) => Promise<string>,
    { connection = false, writing = false, offline = false } = {}) {
    if (active || disposed || !panel.isConnected || runtime.stopped) return;
    clear();
    const controller = active = runtime.controller();
    controls.disabled = true;
    stop.hidden = offline;
    note.textContent = connectionNote.textContent = "";
    const feedback = connection ? connectionNote : note;
    feedback.className = "pl-meta";
    feedback.textContent = "处理中…";
    try {
      if (!offline) guard?.onBusy(true);
      const result = await work(controller.signal);
      check(controller.signal);
      feedback.textContent = result;
    } catch (error) {
      clear();
      if (disposed || !panel.isConnected) return;
      feedback.className = "pl-meta pl-error";
      if (error instanceof SyncError && error.code === "readonly") probeFailed = true;
      const message = error instanceof SyncError || error instanceof Notice ? error.message : "请检查本机存储及配置。";
      feedback.textContent = (controller.signal.aborted ? "已取消。" : message) +
        (writing ? " 请重新预览以核实远端状态。" : error instanceof SyncError ? " 本机配置未改动。" : "");
    } finally {
      runtime.release(controller);
      active = undefined;
      controls.disabled = false;
      stop.hidden = true;
      if (!offline) guard?.onBusy(false);
    }
  }

  function unsupported() {
    note.className = "pl-meta pl-error";
    return "包含本机暂不支持的目标语言或术语表。为避免丢失内容，已阻止覆盖，请升级后再试。";
  }

  const draftWarning = "请先保存或放弃模型修改，再确认同步。";
  function canCommit(version: number) {
    if (version !== revision) return false;
    if (!guard || guard.canReplace()) return true;
    draftNote.textContent = draftWarning;
    return false;
  }

  function confirmLocal(label: string, changed: number, network: boolean,
    commit: (signal: AbortSignal) => void | Promise<void>) {
    const version = revision;
    let agree: HTMLInputElement | undefined;
    if (changed) {
      const wrapper = el(reviewBox, "label", "", "pl-dav-check");
      agree = input(wrapper, "确认模型地址", "", "checkbox");
      wrapper.append("已核对新增或变更的模型地址，知晓需重配凭据");
    }
    const confirm = button(decisionRow(), label, () => {
      if (!canCommit(version) || (agree && !agree.checked)) return;
      return run(async signal => { await commit(signal); return "已更新本机配置。"; }, { offline: !network });
    }, "pl-primary");
    if (agree) {
      confirm.disabled = true;
      agree.onchange = () => { confirm.disabled = !agree!.checked; };
    }
  }

  function apply(local: Settings, next: SyncSettings, snapshot: string, description: string,
    base?: Baseline, identity?: string) {
    // A draft could have appeared while a pull was rechecking the remote file.
    if (guard && !guard.canReplace()) throw new Notice(draftWarning);
    const merged = mergeLocal(local, next);
    const ids = diffSettings(local, next).needsCredentials;
    saveBackup(snapshot);
    current(JSON.stringify(local));
    writeSettings(merged);
    const warning = base ? saveBaseline(identity, base) : "";
    const names = next.profiles.filter(p => ids.includes(p.id)).map(p => p.name).join("、");
    refresh(ids[0], description + " 原配置已备份。" + (names ? " 请核对并配置 API Key · " + names : "") + warning);
  }

  function preview(mode: "upload" | "pull") {
    return run(async signal => {
      const dav = connect();
      const local = settings();
      const signature = JSON.stringify(local);
      const review = await dav.preview(local, signal);
      const identity = await connectionId(user.value.trim(), parentURL() + file);
      check(signal);
      current(signature);
      return display(dav, review, signature, mode, identity);
    });
  }

  function display(dav: Client, review: Preview, signature: string, mode: "upload" | "pull" | "conflict",
    identity: string | undefined): string {
    const { remote, local } = review;
    const readOnly = review.readOnly || probeFailed;
    const conflict = mode === "conflict" || (review.changes.length && diverged(identity, user.value.trim(), review));
    if (conflict) el(reviewBox, "div", "检测到冲突。两端配置均已保留，请核对最新差异后选择。", "pl-meta pl-error");
    const changed = showDiff(reviewBox, local, remote?.settings, "WebDAV");
    if (!supported(local) || (remote && !supported(remote.settings))) return unsupported();
    if (remote && !review.changes.length) return "配置相同，无需覆盖。";
    if (readOnly) el(reviewBox, "div", probeFailed ? "条件写入验证失败，本次连接只读。" : "没有稳定的强 ETag，远端只读。", "pl-meta pl-error");
    if (remote && (mode === "pull" || conflict || readOnly)) {
      confirmLocal("确认拉取并替换本机配置", changed.length, true, async signal => {
        current(signature);
        const latest = await dav.test(signal);
        check(signal);
        if (!latest || latest.etag !== remote.etag ||
            serializeSettings(latest.settings) !== serializeSettings(remote.settings)) {
          throw new Notice("远端配置已更改，本机配置未改动，请重新预览。");
        }
        const now = current(signature);
        const plan = dav.pull(review, now);
        apply(now, plan.settings, plan.backup, "已拉取配置。", plan.baseline, identity);
      });
    }
    if (!readOnly && (mode === "upload" || conflict)) {
      const version = revision;
      button(decisionRow(), remote ? "确认上传并覆盖远端" : "确认首次上传", () => {
        if (!canCommit(version)) return;
        return run(async signal => {
          current(signature);
          // Cancel if another settings window writes while the DAV probe runs.
          const cancel = () => active?.abort();
          listeners.add(cancel);
          try {
            const result = await dav.upload(review, signal);
            check(signal);
            if (result.status === "uploaded") return "上传成功。" + saveBaseline(identity, result.baseline);
            if (!result.latest) throw result.error;
            current(signature);
            return display(dav, result.latest, signature, "conflict", identity);
          } finally {
            listeners.delete(cancel);
          }
        }, { writing: true });
      }, "pl-primary");
    }
    cancelPreview();
    if (readOnly && !remote) return "远端尚无配置文件，当前连接无法上传。";
    if (!remote && mode === "pull") return "远端没有配置文件。可从已有配置的设备首次上传。";
    return "请核对差异，确认后将整体替换目标配置。";
  }
}
