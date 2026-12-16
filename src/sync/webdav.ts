import { SyncError } from "./errors";
import { createSnapshot, diffSettings, parseSettings, serializeSettings, type SyncSettings } from "./settings";
import { transport, type WebDAVOptions } from "./transport";

const file = "settings.v1.json";
const json = { "Content-Type": "application/json; charset=utf-8" };
type Request = ReturnType<typeof transport>["request"];

export type Baseline = {
  version: 1;
  url: string;
  etag: string | null;
  settings: SyncSettings;
};

export type Preview = ReturnType<typeof diffSettings> & {
  local: SyncSettings;
  remote: Baseline | null;
  readOnly: boolean;
};

export type UploadResult =
  | { status: "uploaded"; baseline: Baseline }
  | { status: "conflict"; local: SyncSettings; latest: Preview; error?: never }
  | { status: "conflict"; local: SyncSettings; latest: null; error: SyncError };

// A strong-looking ETag alone doesn't show that the server evaluates PUT conditions.
// Exercise both negative conditions and a real change on an isolated, non-secret file.
async function checkConditions(request: Request, signal?: AbortSignal) {
  if (!globalThis.crypto?.randomUUID) throw new SyncError("readonly");
  const name = "check-" + crypto.randomUUID() + ".json";
  const create = { ...json, "If-None-Match": "*" };
  const created = await request(name, "PUT", signal, create, "0");
  if (created.status !== 201) throw new SyncError("readonly", created.status);
  let cleanup = created.etag;
  try {
    const before = await request(name, "GET", signal);
    if (before.status !== 200 || before.text !== "0" || !before.etag) throw new SyncError("readonly");
    if (created.etag && created.etag !== before.etag) throw new SyncError("readonly");
    cleanup = before.etag;
    const mismatch = { ...json, "If-Match": '"' + crypto.randomUUID() + '"' };
    for (const condition of [create, mismatch]) {
      const denied = await request(name, "PUT", signal, condition, "1");
      if (denied.status !== 412) {
        cleanup = denied.etag ?? cleanup;
        throw new SyncError("readonly", denied.status);
      }
    }
    const updated = await request(name, "PUT", signal, { ...json, "If-Match": before.etag }, "1");
    cleanup = updated.etag ?? cleanup;
    if (![200, 204].includes(updated.status)) throw new SyncError("readonly", updated.status);
    const after = await request(name, "GET", signal);
    cleanup = after.etag ?? cleanup;
    if (after.status !== 200 || after.text !== "1" || !after.etag || after.etag === before.etag ||
        (updated.etag && updated.etag !== after.etag)) throw new SyncError("readonly");
  } finally {
    // Never retry a cancelled transfer. A failed probe may leave only a random file with 0 or 1.
    const removed = await request(name, "DELETE", signal, { "If-Match": cleanup ?? "*" });
    if (![200, 204, 404].includes(removed.status)) throw new SyncError("readonly", removed.status);
  }
}

export function createWebDAV(options: WebDAVOptions) {
  const { directory, request } = transport(options);
  const url = directory + file;
  // The approved payload and precondition stay bound to this client and the exact preview.
  const pending = new WeakMap<Preview, { body: string; remote: string | null; etag: string | null }>();

  async function checkDirectory(signal?: AbortSignal): Promise<void> {
    const folder = await request("", "PROPFIND", signal, { Depth: "0" });
    if (folder.status !== 207) throw new SyncError("directory", folder.status);
  }

  /** Explicit user action only. Never create parents or retry the MKCOL. */
  async function createDirectory(signal?: AbortSignal): Promise<void> {
    const result = await request("", "MKCOL", signal);
    if (result.status === 201) return;
    // 405 can mean either an existing collection or an unsupported method.
    if (result.status === 405) return checkDirectory(signal);
    throw new SyncError("directory", result.status);
  }

  async function read(signal?: AbortSignal): Promise<Baseline | null> {
    const first = await request(file, "GET", signal);
    if (first.status === 404) {
      await checkDirectory(signal);
      return null;
    }
    if (first.status !== 200) throw new SyncError("http", first.status);
    const settings = parseSettings(first.text);
    let etag = first.etag;
    if (etag) {
      const second = await request(file, "GET", signal);
      if (second.status !== 200) throw new SyncError("http", second.status);
      if (second.text !== first.text) throw new SyncError("preview");
      if (second.etag !== etag) etag = null;
    }
    return { version: 1, url, settings, etag };
  }

  async function preview(localSettings: SyncSettings, signal?: AbortSignal): Promise<Preview> {
    const body = serializeSettings(localSettings);
    const local = parseSettings(body);
    const remote = await read(signal);
    const readOnly = remote !== null && !remote.etag;
    const diff = remote ? diffSettings(local, remote.settings) : { changes: [], needsCredentials: [] };
    const result = { local, remote, readOnly, ...diff };
    pending.set(result, {
      body, remote: remote ? serializeSettings(remote.settings) : null, etag: remote?.etag ?? null,
    });
    return result;
  }

  function reviewed(review: Preview) {
    const approved = pending.get(review);
    if (!approved || serializeSettings(review.local) !== approved.body ||
        (review.remote ? serializeSettings(review.remote.settings) : null) !== approved.remote) {
      throw new SyncError("preview");
    }
    return approved;
  }

  /** Prepare a local transaction after confirmation. No disk writes or login lookups here. */
  function pull(review: Preview, current: SyncSettings) {
    const { body, remote, etag } = reviewed(review);
    if (!remote || serializeSettings(current) !== body) throw new SyncError("preview");
    const settings = parseSettings(remote);
    const baseline: Baseline = { version: 1, url, etag, settings: parseSettings(remote) };
    const { needsCredentials } = diffSettings(current, settings);
    const backup = createSnapshot(current);
    pending.delete(review);
    return { settings, backup, baseline, needsCredentials };
  }

  async function upload(review: Preview, signal?: AbortSignal): Promise<UploadResult> {
    const approved = reviewed(review);
    if (approved.remote && !approved.etag) throw new SyncError("readonly");
    pending.delete(review);
    const { body, etag } = approved;
    await checkConditions(request, signal);
    const condition: Record<string, string> = etag ? { "If-Match": etag } : { "If-None-Match": "*" };
    const put = await request(file, "PUT", signal, { ...json, ...condition }, body);
    if (put.status === 412) {
      const local = parseSettings(body);
      try {
        return { status: "conflict", local, latest: await preview(local, signal) };
      } catch (error) {
        if (!(error instanceof SyncError) || error.code === "cancelled") throw error;
        return { status: "conflict", local, latest: null, error };
      }
    }
    if (![200, 201, 204].includes(put.status)) throw new SyncError("http", put.status);
    if (etag ? put.status === 201 : put.status !== 201) throw new SyncError("verify");
    const baseline = await read(signal);
    if (!baseline?.etag || serializeSettings(baseline.settings) !== body ||
        (approved.remote !== body && baseline.etag === etag) ||
        (put.etag && put.etag !== baseline.etag)) throw new SyncError("verify");
    return { status: "uploaded", baseline };
  }

  return { test: read, createDirectory, preview, pull, upload };
}
