import { Notice } from "./config";
export type Field = "title" | "abstractNote";
const names = { title: "titleTranslation", abstractNote: "abstractTranslation" };
function line(field: Field) {
  return new RegExp("^([\\t ]*" + names[field] + "[\\t ]*[:：][\\t ]*)([^\\r\\n]*)", "gim");
}
export function translation(extra: string, field: Field) {
  for (const match of extra.matchAll(line(field))) if (match[2].trim()) return match[2].trim();
  return "";
}
export function replaceTranslation(extra: string, field: Field, value: string) {
  const clean = value.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
  if (!clean) throw new Notice("译文为空。");
  const matches = Array.from(extra.matchAll(line(field)));
  if (matches.length > 1) throw new Notice("Extra 中有多个同名字段，请先手动整理。");
  if (matches.length) return extra.replace(line(field), (_, prefix) => prefix + clean);
  const newline = extra.includes("\r\n") ? "\r\n" : "\n";
  return extra + (extra && !extra.endsWith("\n") ? newline : "") + names[field] + ": " + clean;
}

export function standalone(item: PaperItem) {
  return (
    !item.parentID &&
    !item.isRegularItem() &&
    (item.isPDFAttachment?.() ??
      (item.attachmentContentType === "application/pdf" || /\.pdf$/i.test(item.attachmentFilename ?? "")))
  );
}
export function attachmentTitle(item: PaperItem) {
  const title = item.getField("title")?.trim() ?? "";
  const meaningful = (s: string) =>
    s &&
    !/^(?:full[\s_-]*text|pdf|attachment|全文|附件|正文|full[\s_-]*text\s*pdf|pdf\s*全文|全文\s*pdf)(?:\.pdf)?$/i.test(
      s,
    );
  if (meaningful(title)) return title;
  const fallback = (item.attachmentFilename ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.pdf$/i, "")
    .trim();
  return meaningful(fallback) ? fallback : "";
}
// A single local preference per attachment keeps column reads synchronous and
// each update atomic. This namespace is outside the WebDAV settings projection.
const localKey = (library: number, key: string) => "extensions.paperlens.pdfTitle.v1." + library + "." + key;
function localValue(raw: string, source: string) {
  try {
    const data = JSON.parse(raw);
    return data.source === source && typeof data.title === "string" ? data.title : "";
  } catch {
    return "";
  }
}
export function columnTitle(item: PaperItem) {
  if (item.isRegularItem()) return translation(item.getField("extra") || "", "title");
  try {
    if (!item.deleted && standalone(item))
      return localValue(
        Zotero.Prefs.get(localKey(item.libraryID, item.key), true) || "",
        attachmentTitle(item),
      );
  } catch {
    /* An unavailable attachment should not break tree rendering. */
  }
  return "";
}
export function snapshot(item: PaperItem, field: Field) {
  const local = standalone(item);
  return {
    local,
    id: item.id,
    key: item.key,
    library: item.libraryID,
    group: item.library.libraryType === "group",
    field,
    text: local ? attachmentTitle(item) : item.getField(field),
    extra: local
      ? String(Zotero.Prefs.get(localKey(item.libraryID, item.key), true) || "")
      : item.getField("extra") || "",
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
export function plan(items: PaperItem[], field: Field) {
  const seen = new Set<string>(),
    seenText = new Set<string>();
  const jobs: Snapshot[] = [];
  const skipped = new Map<string, number>();
  function skip(reason: string) {
    skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  }
  for (let item of items)
    try {
      if (!item || item.deleted) {
        skip("已删除");
        continue;
      }
      if (
        !item.isRegularItem() &&
        item.parentID &&
        (item.isAttachment?.() ?? item.isPDFAttachment?.() ?? !!item.attachmentFilename)
      ) {
        const parent = Zotero.Items.get(item.parentID);
        if (!parent?.isRegularItem() || parent.deleted || parent.libraryID !== item.libraryID) {
          skip("父条目不可用");
          continue;
        }
        item = parent;
      }
      if (!item.isRegularItem() && !standalone(item)) {
        skip("不支持的条目");
        continue;
      }
      if (!item.isRegularItem() && field !== "title") {
        skip("独立 PDF 没有摘要");
        continue;
      }
      if (!item.isEditable()) {
        skip("没有编辑权限");
        continue;
      }
      const job = snapshot(item, field);
      const text = job.text.trim();
      const key = job.library + "/" + item.key;
      const normalized = job.library + "/" + text.normalize().replace(/\s+/g, " ");
      if (!text) {
        skip("缺少可翻译原文");
        continue;
      }
      if (job.local ? localValue(job.extra, job.text) : translation(job.extra, field)) {
        skip("已有译文");
        continue;
      }
      if (seen.has(key) || (!job.local && seenText.has(normalized))) {
        skip("重复条目或原文");
        continue;
      }
      const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
      if (han && han * 2 >= (text.match(/\p{Letter}/gu)?.length ?? 0)) {
        skip("主要为中文");
        continue;
      }
      seen.add(key);
      if (!job.local) seenText.add(normalized);
      jobs.push(job);
    } catch {
      skip("条目无法读取");
    }
  return { jobs, skipped };
}
export function candidates(items: PaperItem[], field: Field) {
  return plan(items, field).jobs;
}
export type Change = { job: Snapshot; after: string };
function check(job: Snapshot, expected: string, allowGroup: boolean) {
  const item: PaperItem = Zotero.Items.get(job.id);
  if (
    !item ||
    item.deleted ||
    item.libraryID !== job.library ||
    item.key !== job.key ||
    (job.local ? !standalone(item) : !item.isRegularItem()) ||
    (item.library.libraryType === "group") !== job.group ||
    !item.isEditable() ||
    (item.library.libraryType === "group" && !allowGroup)
  )
    throw new Notice("条目已移除或没有写入权限。");
  const current = snapshot(item, job.field);
  if (current.text !== job.text || current.extra !== expected)
    throw new Notice("原文或 Extra 已变更，已保护手动编辑。");
  return item;
}
export function checkPending(job: Snapshot) {
  check(job, job.extra, true);
}
async function saveLocal(job: Snapshot, value: string) {
  const key = localKey(job.library, job.key);
  if (value) Zotero.Prefs.set(key, value, true);
  else Zotero.Prefs.clear(key, true);
  try {
    await Zotero.Notifier.trigger("refresh", "item", [job.id]);
  } catch {
    try {
      Zotero.ItemTreeManager?.refreshColumns?.();
    } catch {
      /* already persisted */
    }
  }
}
async function save(item: PaperItem, expected: string, next: string) {
  item.setField("extra", next);
  try {
    await item.saveTx();
  } catch {
    if (item.getField("extra") === next) item.setField("extra", expected);
    throw new Notice("保存失败，请检查条目权限。");
  }
}
// Manual edits, automatic writes and undo share the same commit queue. Check
// identity, rights and the full snapshot only once a job reaches its head.
let pending = Promise.resolve();
export function commit<T>(action: () => Promise<T>) {
  const result = pending.then(action);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}
export function flushWrites() {
  return pending;
}
export function write(
  job: Snapshot,
  value: string,
  signal: AbortSignal,
  allowGroup = false,
  manual = false,
): Promise<Change> {
  return commit(async () => {
    if (signal.aborted) throw new Notice("已取消。");
    const item = check(job, job.extra, allowGroup);
    if (job.local) {
      if (signal.aborted) throw new Notice("已取消。");
      if (job.field !== "title" || localValue(job.extra, job.text))
        throw new Notice("已有译文或类型不支持。");
      const title = value.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
      if (!title || title.length > 4096) throw new Notice("译文为空或过长。");
      const after = JSON.stringify({ source: job.text, title });
      await saveLocal(job, after);
      return { job, after };
    }
    if (!manual && translation(job.extra, job.field)) throw new Notice("已有译文。");
    const after = replaceTranslation(job.extra, job.field, value);
    if (signal.aborted) throw new Notice("已取消。");
    await save(item, job.extra, after);
    return { job, after };
  });
}
export function undo({ job, after }: Change, signal?: AbortSignal) {
  return commit(async () => {
    if (signal?.aborted) throw new Notice("已取消。");
    const item = check(job, after, true);
    if (job.local) await saveLocal(job, job.extra);
    else await save(item, after, job.extra);
  });
}
