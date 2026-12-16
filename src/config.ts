import type { Profile } from "./ai/index";

export type Saved = Omit<Profile, "apiKey">;
export type Task = "translate" | "chat" | "image";
export type Settings = { profiles: Saved[]; tasks: Partial<Record<Task, string>> };
const pref = "extensions.paperlens.config.v1";
const host = "chrome://zotero";
const realm = (id: string) => "PaperLens API " + id;

export class Notice extends Error {}
export function problem(e: unknown) {
  return e instanceof Notice || (e instanceof Error && e.name === "AbortError")
    ? e.message
    : "操作失败，请检查本机存储和模型设置。";
}

export function address(raw: string) {
  const value = raw.trim();
  const bad = new Notice("请填写 HTTPS 基础地址，不能含凭据、查询或片段。本机可用 HTTP。");
  if (!/^https?:\/\/[^/]/i.test(value) || /[\\\s?#\x00-\x1f]/.test(value)) throw bad;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw bad;
  }
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !/^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(url.hostname))
  )
    throw bad;
  return url.href.replace(/\/+$/, "");
}

export function settings(): Settings {
  const raw = Zotero.Prefs.get(pref, true);
  if (!raw) return { profiles: [], tasks: {} };
  const config = JSON.parse(raw);
  if (!Array.isArray(config.profiles) || !config.tasks) throw new Notice("模型配置损坏，请恢复本地备份。");
  return config;
}
export const listeners = new Set<() => void>();
export function writeSettings(config: Settings) {
  const profiles = config.profiles.map(
    ({ id, name, model, baseURL, vision, tools, effort, effortEnabled, price }) => ({
      id,
      name,
      model,
      baseURL: address(baseURL),
      vision,
      tools,
      effort,
      effortEnabled,
      price,
    }),
  );
  const { translate, chat, image } = config.tasks;
  Zotero.Prefs.set(
    pref,
    JSON.stringify({
      profiles,
      tasks: { translate: translate || undefined, chat: chat || undefined, image: image || undefined },
    }),
    true,
  );
  for (const notify of listeners) {
    try {
      notify();
    } catch {
      Zotero.debug("PaperLens: a view could not be refreshed");
    }
  }
}
export function choose(task: Task, override?: string): Saved | undefined {
  const { profiles, tasks } = settings();
  return profiles.find((p) => p.id === (override || tasks[task])) ?? (override ? undefined : profiles[0]);
}
function login(id: string) {
  return Services.logins.findLogins(host, null, realm(id))[0];
}
export function hydrate(p: Saved): Profile {
  const old = login(p.id);
  const baseURL = address(p.baseURL);
  return { ...p, baseURL, apiKey: old?.username === baseURL ? old.password : "" };
}
export async function saveProfile(p: Profile, tasks: Settings["tasks"]) {
  const baseURL = address(p.baseURL);
  const old = login(p.id);
  if (!p.model.trim()) throw new Notice("请输入模型名。");
  if (p.apiKey) {
    const Login = new Components.Constructor(
      "@mozilla.org/login-manager/loginInfo;1",
      Components.interfaces.nsILoginInfo,
      "init",
    );
    const entry = new Login(host, null, realm(p.id), baseURL, p.apiKey, "", "");
    if (old) Services.logins.modifyLogin(old, entry);
    else await Services.logins.addLoginAsync(entry);
  } else if (old) Services.logins.removeLogin(old);
  const config = settings();
  const index = config.profiles.findIndex((row) => row.id === p.id);
  config.profiles[index < 0 ? config.profiles.length : index] = p;
  writeSettings({ ...config, tasks });
}
export function removeProfile(id: string) {
  const old = login(id);
  if (old) Services.logins.removeLogin(old);
  const config = settings();
  config.profiles = config.profiles.filter((p) => p.id !== id);
  for (const task of Object.keys(config.tasks) as Task[]) {
    if (config.tasks[task] === id) delete config.tasks[task];
  }
  writeSettings(config);
}
export function openSettings() {
  if (Zotero.Utilities?.Internal?.openPreferences)
    Zotero.Utilities.Internal.openPreferences("paperlens-settings");
  else Zotero.getMainWindow().ZoteroPane.openPreferences("paperlens-settings");
}
