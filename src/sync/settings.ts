import { validDisplay, validEffort, type TranslationPrefs } from "../translation";
import { type Profile, validWindow } from "../ai/types";
import { modelAddress } from "../modelAddress";
import { SyncError } from "./errors";

export const MAX_BYTES = 1024 * 1024;
const tasks = ["translate", "chat", "image"] as const;
const flags = ["vision", "tools", "effortEnabled"] as const;

export type SyncProfile = Pick<Profile,
  "id" | "name" | "model" | "baseURL" | "effort" | "contextWindow" | typeof flags[number]>;
export type SyncSettings = TranslationPrefs & {
  profiles: SyncProfile[];
  tasks: Partial<Record<typeof tasks[number], string>>;
  targetLanguage?: string;
  prompts?: { name: string; text: string }[];
  glossary?: { source: string; target: string }[];
};

type Row = Record<string, unknown>;
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new SyncError("format");
}

function row(value: unknown, allowed?: readonly string[]): Row {
  requireValid(value && typeof value === "object" && !Array.isArray(value));
  const proto = Object.getPrototypeOf(value);
  requireValid(proto === Object.prototype || proto === null);
  for (const key of Object.keys(value)) {
    requireValid(!["__proto__", "prototype", "constructor"].includes(key));
    if (allowed) requireValid(allowed.includes(key));
  }
  return value as Row;
}

function text(value: unknown, limit: number, empty = false): string {
  requireValid(typeof value === "string" && value.length <= limit && (empty || value.trim()) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
  return value;
}

function profileAddress(value: unknown): string {
  const raw = text(value, 4096);
  try {
    return modelAddress(raw);
  } catch {
    throw new SyncError("address");
  }
}

function list<T>(value: unknown, limit: number, convert: (item: unknown) => T): T[] {
  requireValid(Array.isArray(value) && value.length <= limit);
  return Array.from(value, convert);
}

// Local input may contain secrets and caches. Construct fresh objects at every level.
// Reject unrecognized keys in the wire format to avoid silently dropping future data.
function project(input: unknown, strict: boolean): SyncSettings {
  const fields = (value: unknown, keys: readonly string[]) => row(value, strict ? keys : undefined);
  const data = fields(input, ["profiles", "tasks", "translationEffort", "selectionThinking", "targetLanguage", "prompts", "glossary"]);
  const ids = new Set<string>();
  const profiles = list(data.profiles, 256, item => {
    const p = fields(item, ["id", "name", "baseURL", "model", "effort", "contextWindow", ...flags]);
    const id = text(p.id, 128);
    requireValid(/^[a-zA-Z0-9_-]+$/.test(id) && !Object.hasOwn(Object.prototype, id) &&
      id !== "prototype" && !ids.has(id));
    ids.add(id);
    const profile: SyncProfile = {
      id, name: text(p.name, 256), baseURL: profileAddress(p.baseURL), model: text(p.model, 512),
    };
    if (p.contextWindow !== undefined) {
      requireValid(validWindow(p.contextWindow));
      profile.contextWindow = p.contextWindow;
    }
    if (p.effort !== undefined) profile.effort = text(p.effort, 64, true);
    for (const flag of flags) {
      const value = p[flag];
      if (value === undefined) continue;
      requireValid(typeof value === "boolean");
      profile[flag] = value;
    }
    return profile;
  });
  const assignments = fields(data.tasks, tasks);
  const result: SyncSettings = { profiles, tasks: {} };
  for (const task of tasks) {
    const id = assignments[task];
    // The host stores an empty selection for "use the first profile".
    if (id === undefined || id === "") continue;
    requireValid(typeof id === "string" && ids.has(id));
    result.tasks[task] = id;
  }
  if (data.translationEffort !== undefined) {
    requireValid(validEffort(data.translationEffort));
    result.translationEffort = data.translationEffort;
  }
  if (data.selectionThinking !== undefined) {
    requireValid(validDisplay(data.selectionThinking));
    result.selectionThinking = data.selectionThinking;
  }
  if (data.targetLanguage !== undefined) result.targetLanguage = text(data.targetLanguage, 128);
  if (data.prompts !== undefined) result.prompts = list(data.prompts, 256, item => {
    const p = fields(item, ["name", "text"]);
    requireValid(typeof p.text==="string");
    text(p.text.replace(/[\r\n\t]/g," "),65536);
    return { name: text(p.name, 256), text:p.text };
  });
  if (data.glossary !== undefined) result.glossary = list(data.glossary, 10000, item => {
    const g = fields(item, ["source", "target"]);
    return { source: text(g.source, 1024), target: text(g.target, 4096) };
  });
  return result;
}

function bounded(value: string): string {
  if (value.length > MAX_BYTES || new TextEncoder().encode(value).length > MAX_BYTES) throw new SyncError("size");
  return value;
}

function parse(raw: string): Row {
  let value: unknown;
  bounded(raw);
  try { value = JSON.parse(raw); } catch { throw new SyncError("format"); }
  const data = row(value);
  if (data.version !== 1) throw new SyncError("version");
  return data;
}

export function serializeSettings(local: SyncSettings): string {
  return bounded(JSON.stringify({ version: 1, settings: project(local, false) }));
}

export function parseSettings(raw: string): SyncSettings {
  const data = row(parse(raw), ["version", "settings"]);
  return project(data.settings, true);
}

/** Offline backup of the syncable fields only. Keep login-manager entries separate. */
export function createSnapshot(local: SyncSettings): string {
  return bounded(JSON.stringify({
    version: 1, kind: "PaperLens.snapshot", savedAt: Date.now(), settings: project(local, false),
  }));
}

export function restoreSnapshot(raw: string): SyncSettings {
  const data = row(parse(raw), ["version", "kind", "savedAt", "settings"]);
  requireValid(data.kind === "PaperLens.snapshot" && Number.isSafeInteger(data.savedAt));
  return project(data.settings, true);
}

export function diffSettings(local: SyncSettings, remote: SyncSettings) {
  const left = project(local, false);
  const right = project(remote, false);
  const sections = ["profiles", "tasks", "translationEffort", "selectionThinking", "targetLanguage", "prompts", "glossary"] as const;
  const changes = sections.filter(key => JSON.stringify(left[key]) !== JSON.stringify(right[key]))
    .map(field => ({ field, local: left[field], remote: right[field] }));
  const addresses = new Map(left.profiles.map(p => [p.id, p.baseURL]));
  const needsCredentials = right.profiles.filter(p => addresses.get(p.id) !== p.baseURL).map(p => p.id);
  return { changes, needsCredentials };
}
