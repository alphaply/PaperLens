import { cancellable, check } from "./ai/transport";
import { object } from "./ai/types";
import { Notice, problem } from "./config";
import { button, el, input, row, status } from "./ui";

const endpoints = { Tavily: "https://api.tavily.com/search", Exa: "https://api.exa.ai/search" };
type Provider = keyof typeof endpoints;
export type WebSource = { title: string; url: string; text: string };
const pref = "extensions.paperlens.search.provider";
const host = "chrome://zotero";
const realm = (provider: Provider) => "PaperLens Search " + provider;

export function safeURL(raw: unknown) {
  if (
    typeof raw !== "string" ||
    raw.length > 2048 ||
    !/^https?:\/\/[^/]/i.test(raw) ||
    /[\s\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(raw) ||
    /^https?:\/\/[^/?#]*@/i.test(raw)
  )
    return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password && url.hostname) return url.href;
  } catch {
    /* Untrusted link, keep the label only. */
  }
}
function login(name: Provider) {
  try {
    return Services.logins
      .findLogins(host, null, realm(name))
      .find((v: { username: string }) => v.username === endpoints[name]);
  } catch {
    throw new Notice("请先解锁本机登录管理器。");
  }
}
// The selection is only saved after a key has been stored. No password-manager
// access during reader render or when the user hasn't enabled a search.
export function searchProvider(): Provider | undefined {
  const value = Zotero.Prefs.get(pref, true);
  return value === "Tavily" || value === "Exa" ? value : undefined;
}
export async function saveSearch(name: Provider, key: string | null) {
  const old = login(name);
  try {
    if (key === null) {
      if (old) Services.logins.removeLogin(old);
      if (searchProvider() === name) Zotero.Prefs.set(pref, "", true);
      return;
    }
    key = key.trim();
    if (key) {
      if (!/^[\x21-\x7e]{1,4096}$/.test(key)) throw new Notice("请检查密钥格式。");
      const Login = new Components.Constructor(
        "@mozilla.org/login-manager/loginInfo;1",
        Components.interfaces.nsILoginInfo,
        "init",
      );
      const entry = new Login(host, null, realm(name), endpoints[name], key, "", "");
      if (old) Services.logins.modifyLogin(old, entry);
      else await Services.logins.addLoginAsync(entry);
    } else if (!old?.password) throw new Notice("请先填写该服务的 API Key。");
    Zotero.Prefs.set(pref, name, true);
  } catch (e) {
    if (e instanceof Notice) throw e;
    throw new Notice("无法更新本机搜索设置，请检查登录管理器。");
  }
}

export async function readResults(response: Response, signal: AbortSignal) {
  const max = 512 * 1024;
  const large = new Notice("搜索结果过大，请缩小问题范围。");
  if (Number(response.headers.get("content-length")) > max) throw large;
  const stream = response.body?.getReader();
  if (!stream) throw new Notice("搜索服务未返回内容。");
  let text = "",
    size = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await cancellable(stream.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > max) throw large;
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    void stream.cancel().catch(() => {});
  }
}

export async function searchWeb(query: string, signal: AbortSignal): Promise<WebSource[]> {
  check(signal);
  query = query.trim();
  if (!query || query.length > 2000) throw new Notice("请输入 1 至 2000 个字符的搜索问题。");
  const name = searchProvider();
  const key = name && login(name)?.password;
  if (!name || !key) throw new Notice("请在设置的「联网搜索」中保存服务和密钥。");
  const url = endpoints[name];
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (name === "Tavily") headers.Authorization = "Bearer " + key;
  else headers["x-api-key"] = key;
  const body =
    name === "Tavily"
      ? { query, max_results: 5, search_depth: "basic" }
      : { query, numResults: 5, contents: { highlights: true } };
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 15000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    check(signal);
    const response = await cancellable(
      fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      }),
      controller.signal,
    );
    if (response.redirected || (response.url && response.url !== url)) throw new Notice("搜索重定向已阻止。");
    if (!response.ok) throw new Notice("搜索失败（HTTP " + response.status + "），请检查密钥或额度。");
    const data = await readResults(response, controller.signal);
    const results: WebSource[] = [];
    const clean = (v: unknown, n: number) =>
      typeof v === "string"
        ? v
            .replace(/[\s\x00-\x1f\x7f]+/g, " ")
            .trim()
            .slice(0, n)
        : "";
    if (object(data) && Array.isArray(data.results))
      for (const result of data.results) {
        if (!object(result)) continue;
        const url = safeURL(result.url);
        if (!url || results.some((r) => r.url === url)) continue;
        const text = clean(
          Array.isArray(result.highlights)
            ? result.highlights.filter((v) => typeof v === "string").join(" ")
            : (result.content ?? result.text),
          1200,
        );
        if (!text) continue;
        results.push({ title: clean(result.title, 160) || new URL(url).hostname, url, text });
        if (results.length >= 5) break;
      }
    check(signal);
    if (!results.length) throw new Notice("没有可用的搜索结果。");
    return results;
  } catch (e) {
    check(signal);
    if (controller.signal.aborted) throw new Notice("搜索超时。");
    if (e instanceof Notice) throw e;
    throw new Notice("搜索连接或响应异常。");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    abort();
  }
}

export function searchSettings(parent: HTMLElement) {
  const panel = el(parent, "section", "", "pl-search");
  el(panel, "strong", "联网搜索");
  el(
    panel,
    "div",
    "默认关闭。每次提问前点亮地球图标，才会将手填问题发给所选服务。搜索可能单独计费，结果会交给模型。",
    "pl-meta",
  );
  const actions = el(panel, "fieldset");
  const note = status(panel);
  const update: Array<() => void> = [];
  for (const provider of ["Tavily", "Exa"] as const) {
    const card = el(actions, "div", "", "pl-provider");
    const head = row(card);
    el(head, "strong", provider);
    const label = el(head, "span", "", "pl-meta");
    const field = input(card, "API Key · 仅保存到本机", "", "password");
    field.autocomplete = "off";
    field.spellcheck = false;
    field.setAttribute("aria-label", provider + " API Key");
    const buttons = row(card);
    const save = button(buttons, "保存并选用", () => void change(false), "pl-primary");
    const remove = button(buttons, "删除密钥", () => void change(true));
    update.push(() => {
      try {
        const has = !!login(provider)?.password;
        const chosen = searchProvider() === provider && has;
        label.textContent = chosen ? "当前服务 · 已配置" : has ? "已配置" : "未配置";
        card.classList.toggle("pl-selected", chosen);
        field.placeholder = has ? "已保存 · 输入新密钥替换" : "API Key · 仅保存到本机";
        save.textContent = has ? "选用或更新" : "保存并选用";
        remove.hidden = !has;
        remove.textContent = "删除密钥";
      } catch (e) {
        note.textContent = problem(e);
      }
    });
    async function change(deleting: boolean) {
      if (actions.disabled) return;
      if (deleting && remove.textContent === "删除密钥") {
        remove.textContent = "确认删除 " + provider + " 密钥";
        return;
      }
      actions.disabled = true;
      try {
        await saveSearch(provider, deleting ? null : field.value);
        field.value = "";
        note.textContent = deleting
          ? "已删除 " + provider + " 本机密钥。"
          : "已选用 " + provider + "，仍需在对话中主动开启。";
        update.forEach((f) => f());
      } catch (e) {
        note.textContent = problem(e);
      } finally {
        actions.disabled = false;
      }
    }
  }
  el(panel, "div", "密钥独立保存在 Zotero 登录管理器，不参与 WebDAV 同步。", "pl-meta");
  return { panel, refresh: () => update.forEach((f) => f()) };
}
