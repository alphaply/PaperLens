import { modelAddress, modelAddressHint } from "../modelAddress";
import { object } from "./types";

// Only locally authored diagnostics can escape the transport boundary.
export class AIError extends Error {
  constructor(message = "", readonly unsupported?: "tools" | "stream_options" | "stream") {
    super(message);
    this.name = "AIError";
  }
}

function aborted(): Error {
  const error = new Error("已取消请求。");
  error.name = "AbortError";
  return error;
}

export function check(signal?: AbortSignal) {
  if (signal?.aborted) throw aborted();
}

export function endpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(modelAddress(raw));
  } catch {
    throw new AIError(modelAddressHint);
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (/\/(?:responses|completions)$/.test(path) && !path.endsWith("/chat/completions")) {
    throw new AIError("请填写 Chat Completions 的 API 基础地址。");
  }
  if (path) return url.origin + path.replace(/\/(?:chat\/completions|models)$/, "");
  if (url.origin === "https://openrouter.ai") return url.origin + "/api/v1";
  if (url.origin === "https://generativelanguage.googleapis.com") return url.origin + "/v1beta/openai";
  return url.origin + "/v1";
}

// Also abort promptly for a host callback or reader that does not observe the signal.
export function cancellable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(aborted());
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

function delay(ms: number, signal?: AbortSignal) {
  check(signal);
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

function retryDelay(response: Response): number | undefined {
  if (![408, 429, 502, 503, 504].includes(response.status)) return;
  const hint = response.headers.get("retry-after");
  if (!hint) return 350;
  const ms = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
  if (ms <= 5000) return Math.max(ms, 0);
  // Long Retry-After values return control to the caller, never retry early.
}

async function httpError(response: Response, signal: AbortSignal) {
  const status = response.status;
  let message = "模型服务请求失败。";
  if (status === 401 || status === 403) message = "请检查 API Key 和模型访问权限。";
  if (status === 404) message = "请检查基础地址与模型名。";
  if (status === 429) message = "请求限流或额度不足，请稍后重试。";
  if (status === 400 || status === 422) {
    message = "请检查模型名及视觉、工具和推理参数。";
    const body: unknown = await cancellable(response.json(), signal).catch(() => null);
    if (object(body)) {
      const error = object(body.error) ? body.error : body;
      const param = error.param;
      const detail = typeof body.error === "string" ? body.error : error.message;
      const hint = typeof param === "string" ? param : typeof detail === "string" ? detail : "";
      const reasoning = hint + " " + (typeof detail === "string" ? detail : "");
      if (/reasoning_effort|\bthinking\b/i.test(reasoning))
        message = "请核对网关支持的 thinking 或 reasoning_effort 参数。翻译请在「任务分配 → 翻译推理」切换兼容选项，其他任务请检查模型配置。";
      else if (/stream_options|include_usage/i.test(hint)) return new AIError("服务不支持 stream_options。", "stream_options");
      else if ((param === "stream" && !detail) ||
        (typeof detail === "string" && (!param || param === "stream") &&
          /(?:\bstream(?:ing)?\b.{0,25}(?:not supported|unsupported|must be false|is disabled)|(?:does not support|unsupported|not support)\s+(?:the\s+)?['"\x60]?stream(?:ing)?\b|only supports? non-streaming|不支持流式)/i.test(detail)))
        return new AIError("服务不支持流式输出。", "stream");
      else if (/image_url|vision/i.test(hint)) message = "请切换至支持图片输入的模型。";
      else if (/\btools\b/i.test(hint)) return new AIError("请检查工具参数或关闭工具调用后重试。", "tools");
    }
  }
  return new AIError("HTTP " + status + " · " + message);
}

export async function request<T>(
  url: string,
  key: string,
  body: string | undefined,
  signal: AbortSignal | undefined,
  consume: (response: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  check(signal);
  const headers: Record<string, string> = {};
  if (key.trim()) headers.Authorization = "Bearer " + key.trim();
  if (body) headers["Content-Type"] = "application/json";
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, body ? 180_000 : 15_000);
    let wait: number | undefined;
    try {
      const current = controller.signal;
      const response = await cancellable(fetch(url, {
        method: body ? "POST" : "GET", headers, body, signal: current,
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
      }), current);
      if (response.redirected || (response.url && response.url !== url)) {
        throw new AIError("已阻止模型服务重定向。");
      }
      if (response.ok) return await cancellable(consume(response, current), current);
      wait = attempt === 0 ? retryDelay(response) : undefined;
      if (wait === undefined) throw await httpError(response, current);
      void response.body?.cancel().catch(() => {});
    } catch (error) {
      check(signal);
      if (controller.signal.aborted) throw new AIError("模型服务请求超时。");
      if (error instanceof AIError) throw error;
      throw new AIError("模型服务连接失败或响应中断，请检查网络和服务地址。");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
    await delay(wait, signal);
  }
}

export async function getJSON(url: string, key: string, signal?: AbortSignal): Promise<unknown> {
  return request(url, key, undefined, signal, async response => {
    try {
      return await response.json();
    } catch {
      throw new AIError("服务返回了无效的 JSON。");
    }
  });
}
