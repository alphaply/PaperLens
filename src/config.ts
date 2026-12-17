import type { Profile } from "./ai/index";
import { validDisplay, validEffort, type TranslationPrefs } from "./translation";
import { modelAddress, modelAddressHint } from "./modelAddress";

export type Saved = Omit<Profile, "apiKey">;
export type Task = "translate" | "chat" | "image";
export type Prompt = { name: string; text: string };
export type Settings = TranslationPrefs & {
  prompts?: Prompt[];
  profiles: Saved[];
  tasks: Partial<Record<Task, string>>;
};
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
  try {
    return modelAddress(raw);
  } catch {
    throw new Notice(modelAddressHint);
  }
}

export function settings(): Settings {
  const raw = Zotero.Prefs.get(pref, true);
  if (!raw) return { profiles: [], tasks: {} };
  const config = JSON.parse(raw);
  if (!Array.isArray(config.profiles) || !config.tasks) throw new Notice("模型配置损坏，请恢复本地备份。");
  verifyTranslation(config);
  return config;
}
function verifyTranslation(value: TranslationPrefs) {
  if (
    (value.translationEffort !== undefined && !validEffort(value.translationEffort)) ||
    (value.selectionThinking !== undefined && !validDisplay(value.selectionThinking))
  )
    throw new Notice("翻译推理设置无效，请检查任务分配。");
}
export const listeners = new Set<() => void>();
export function writeSettings(config: Settings) {
  verifyTranslation(config);
  const profiles = config.profiles.map(
    ({ id, name, model, baseURL, vision, tools, effort, effortEnabled, contextWindow, price }) => ({
      id,
      name,
      model,
      baseURL: address(baseURL),
      vision,
      tools,
      effort,
      effortEnabled,
      contextWindow,
      price,
    }),
  );
  const { translate, chat, image } = config.tasks;
  Zotero.Prefs.set(
    pref,
    JSON.stringify({
      profiles,
      prompts: config.prompts?.map(({ name, text }) => ({ name, text })),
      translationEffort: config.translationEffort,
      selectionThinking: config.selectionThinking,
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
  try {
    return Services.logins.findLogins(host, null, realm(id))[0];
  } catch {
    // An inaccessible login store must not look like a profile without a key.
    throw new Notice("无法读取 Zotero 本机登录管理器，请检查是否已解锁。");
  }
}
export function hydrate(p: Saved): Profile {
  const baseURL = address(p.baseURL);
  const old = login(p.id);
  return { ...p, baseURL, apiKey: old?.username === baseURL ? old.password : "" };
}
export async function saveProfile(p: Profile, tasks: Settings["tasks"], translation?: TranslationPrefs) {
  if (translation) verifyTranslation(translation);
  const baseURL = address(p.baseURL);
  if (!p.model.trim()) throw new Notice("请输入模型名。");
  const old = login(p.id);
  try {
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
  } catch {
    throw new Notice("无法更新 Zotero 本机登录管理器中的密钥，模型配置未保存。");
  }
  const config = settings();
  const index = config.profiles.findIndex((row) => row.id === p.id);
  config.profiles[index < 0 ? config.profiles.length : index] = p;
  writeSettings({ ...config, tasks, ...translation });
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
let commandRequest = false;
export function openCommandSettings() {
  commandRequest = true;
  openSettings();
}
export function initialSettingsPage() {
  const page = commandRequest ? "commands" : "models";
  commandRequest = false;
  return page;
}
export function openSettings() {
  if (Zotero.Utilities?.Internal?.openPreferences)
    Zotero.Utilities.Internal.openPreferences("paperlens-settings");
  else Zotero.getMainWindow().ZoteroPane.openPreferences("paperlens-settings");
}
