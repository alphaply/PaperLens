import { safeAddress, SyncError } from "./errors";
import { MAX_BYTES } from "./settings";

export type WebDAVOptions = {
  /** Existing WebDAV parent, e.g. https://example.org/dav/alice/ */
  baseURL: string;
  username: string;
  password: string;
  timeoutMs?: number;
};

function basic(username: string, password: string): string {
  if (!username || /[:\x00-\x1f\x7f]/.test(username) || /[\x00-\x1f\x7f]/.test(password) ||
      username.length + password.length > 8192) throw new SyncError("credentials");
  const bytes = new TextEncoder().encode(username + ":" + password);
  return "Basic " + btoa(String.fromCharCode(...bytes));
}

async function readBody(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new SyncError("size");
  if (!response.body) throw new SyncError("format");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (!done && (size += value.byteLength) > MAX_BYTES) throw new SyncError("size");
      try { text += decoder.decode(value, { stream: !done }); }
      catch { throw new SyncError("format"); }
      if (done) return text;
    }
  } finally {
    reader.releaseLock();
  }
}

export function strongETag(value: string | null): string | null {
  return value && /^"[\x21\x23-\x7e]{1,256}"$/.test(value) ? value : null;
}

export function transport(options: WebDAVOptions) {
  const directory = safeAddress(options.baseURL) + "/PaperLens/";
  const authorization = basic(options.username, options.password);
  const timeout = options.timeoutMs ?? 15000;
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 300000) throw new SyncError("timeout");

  async function request(
    file: string, method: "GET" | "PUT" | "PROPFIND" | "MKCOL" | "DELETE", signal?: AbortSignal,
    headers: Record<string, string> = {}, body?: string,
  ) {
    if (signal?.aborted) throw new SyncError("cancelled");
    const url = directory + file;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, timeout);
    let response: Response | undefined;
    try {
      response = await fetch(url, {
        method, headers: { ...headers, Authorization: authorization }, body, signal: controller.signal,
        cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      });
      const { status } = response;
      if (response.redirected || (response.url && response.url !== url)) throw new SyncError("network");
      if (status === 401 || status === 403) throw new SyncError("auth", status);
      if (status === 409 || (!file && status === 404)) throw new SyncError("directory", status);
      const text = method === "GET" && status === 200 ? await readBody(response) : "";
      if (controller.signal.aborted) throw new SyncError("cancelled");
      return { status, text, etag: strongETag(response.headers.get("etag")) };
    } catch (error) {
      if (signal?.aborted) throw new SyncError("cancelled");
      if (controller.signal.aborted) throw new SyncError("timeout");
      if (error instanceof SyncError) throw error;
      throw new SyncError("network");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      void response?.body?.cancel().catch(() => {});
    }
  }
  return { directory, request };
}
