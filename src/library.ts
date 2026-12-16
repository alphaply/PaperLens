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

export function snapshot(item: PaperItem, field: Field) {
  return {
    id: item.id,
    key: item.key,
    library: item.libraryID,
    group: item.library.libraryType === "group",
    field,
    text: item.getField(field),
    extra: item.getField("extra") || "",
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
export function candidates(items: PaperItem[], field: Field) {
  const seen = new Set<string>();
  const seenText = new Set<string>();
  const jobs: Snapshot[] = [];
  for (const item of items) {
    if (!item.isRegularItem() || item.deleted) continue;
    const job = snapshot(item, field);
    const text = job.text.trim();
    const key = job.library + "/" + item.key;
    const normalized = job.library + "/" + text.normalize().replace(/\s+/g, " ");
    if (!text || translation(job.extra, field) || seen.has(key) || seenText.has(normalized)) continue;
    const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
    if (han && han * 2 >= (text.match(/\p{Letter}/gu)?.length ?? 0)) continue;
    seen.add(key);
    seenText.add(normalized);
    jobs.push(job);
  }
  return jobs;
}
export type Change = { job: Snapshot; after: string };
function check(job: Snapshot, expected: string, allowGroup: boolean) {
  const item: PaperItem = Zotero.Items.get(job.id);
  if (
    !item ||
    item.deleted ||
    item.libraryID !== job.library ||
    item.key !== job.key ||
    !item.isRegularItem() ||
    !item.isEditable() ||
    (item.library.libraryType === "group" && !allowGroup)
  )
    throw new Notice("条目已移除或没有写入权限。");
  if (item.getField(job.field) !== job.text || (item.getField("extra") || "") !== expected)
    throw new Notice("原文或 Extra 已变更，已保护手动编辑。");
  return item;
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
export async function write(
  job: Snapshot,
  value: string,
  signal: AbortSignal,
  allowGroup = false,
  manual = false,
): Promise<Change> {
  const item = check(job, job.extra, allowGroup);
  if (!manual && translation(job.extra, job.field)) throw new Notice("已有译文。");
  const after = replaceTranslation(job.extra, job.field, value);
  if (signal.aborted) throw new Notice("已取消。");
  await save(item, job.extra, after);
  return { job, after };
}
export async function undo({ job, after }: Change) {
  await save(check(job, after, true), after, job.extra);
}
