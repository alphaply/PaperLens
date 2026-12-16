import { check, cancellable } from "./ai/transport";
import { object } from "./ai/types";
import { Notice } from "./config";
import { attachmentTitle, standalone } from "./library";
import { readResults } from "./search";

export const maxMaterial = 12000;
const maxBytes = 64 * 1024 * 1024;
const plain = (s: string) => s.replace(/[\s\x00-\x1f\x7f]+/g, " ").trim();
const normalizeTitle = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const yearOf = (s: string) => s.match(/\b(?:1[5-9]|20|21)\d{2}\b/)?.[0] ?? "";
function doiOf(value: string) {
  const doi = value
    .trim()
    .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, "")
    .toLowerCase();
  return /^10\.\d{4,9}\/[a-z0-9._;()/:+-]{1,220}$/i.test(doi) ? doi : "";
}
type Identity = { id: number; key: string; library: number; parent: number };
const identity = (it: PaperItem): Identity => ({
  id: it.id,
  key: it.key,
  library: it.libraryID,
  parent: it.parentID || 0,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function get(ref: Identity) {
  const item: PaperItem = Zotero.Items.get(ref.id);
  if (!item || item.deleted || !same(identity(item), ref))
    throw new Notice("目标或材料已移除、移动或切换，请重新选择。");
  return item;
}
function metadata(item: PaperItem, indexOnly = false) {
  const regular = item.isRegularItem();
  const rawDOI = regular ? item.getField("DOI") || "" : "";
  return {
    identity: identity(item),
    regular,
    title: plain(regular ? item.getField("title") || "" : attachmentTitle(item)),
    year: regular ? yearOf(item.getField("date") || "") : "",
    doi: doiOf(rawDOI),
    rawDOI,
    abstract: regular && !indexOnly ? item.getField("abstractNote") || "" : "",
    type: item.library.libraryType,
  };
}
export function reference(item: PaperItem, selected?: PaperItem, indexOnly = false) {
  if (item.deleted || (!item.isRegularItem() && !standalone(item))) throw new Notice("请选择文献或 PDF。");
  const info = metadata(item, indexOnly);
  const pdfs: Identity[] = [];
  const collect = (pdf: PaperItem) => {
    if (
      pdf &&
      !pdf.deleted &&
      pdf.isPDFAttachment?.() &&
      pdf.libraryID === item.libraryID &&
      (info.regular ? pdf.parentID === item.id : pdf.id === item.id) &&
      !pdfs.some((p) => p.id === pdf.id)
    )
      pdfs.push(identity(pdf));
  };
  if (selected) collect(selected);
  if (!info.regular) collect(item);
  else {
    try {
      for (const id of (item.getAttachments?.() ?? []).slice(0, 24)) collect(Zotero.Items.get(id));
    } catch {
      /* An unavailable child index must not prevent paste or title tagging. */
    }
  }
  return {
    info,
    pdfs,
    indexOnly,
    extra: info.regular && !indexOnly ? item.getField("extra") || "" : "",
    writable: item.isEditable(),
  };
}
export type Reference = ReturnType<typeof reference>;
export function current(ref: Reference) {
  const item = get(ref.info.identity);
  if (!same(metadata(item, ref.indexOnly), ref.info) || (!ref.info.regular && !standalone(item)))
    throw new Notice("条目、原摘要或来源已变化，请重新选择。");
  return item;
}
export function targets(items: PaperItem[]) {
  const unique = new Map<string, Reference>();
  let skipped = 0;
  for (const selected of items) {
    try {
      if (!selected || selected.deleted) throw new Notice();
      let item = selected;
      if (
        !selected.isRegularItem() &&
        selected.parentID &&
        (selected.isAttachment?.() || selected.isPDFAttachment?.())
      ) {
        item = Zotero.Items.get(selected.parentID);
        if (!item?.isRegularItem() || item.libraryID !== selected.libraryID) throw new Notice();
      }
      const key = item.libraryID + "/" + item.key;
      if (!unique.has(key) || selected.isPDFAttachment?.()) unique.set(key, reference(item, selected));
    } catch {
      skipped++;
    }
  }
  return { refs: Array.from(unique.values()), skipped };
}
type Citation = { title: string; year: string; doi: string };
export function matches(a: Citation, b: Citation) {
  if (a.year && b.year && a.year !== b.year) return false;
  if (a.doi && b.doi) {
    if (a.doi !== b.doi) return false;
    const left = normalizeTitle(a.title),
      right = normalizeTitle(b.title);
    // A DOI copied onto an unrelated record must not silently outrank the title.
    return (
      !left ||
      !right ||
      left === right ||
      (Math.min(left.length, right.length) >= 12 && (left.includes(right) || right.includes(left)))
    );
  }
  const title = normalizeTitle(a.title);
  return (
    title.length >= 5 && title === normalizeTitle(b.title) && (!!(a.year && b.year) || title.length >= 12)
  );
}
async function timed<T>(fn: () => Promise<T>, signal: AbortSignal, ms = 12000) {
  check(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await cancellable(
      Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Notice("读取超时，请粘贴材料或重试。")), ms);
        }),
      ]),
      signal,
    );
  } finally {
    clearTimeout(timer);
  }
}
export async function candidates(ref: Reference, signal: AbortSignal) {
  const { info } = ref;
  current(ref);
  const ids = new Set<number>();
  const terms: string[][] = [];
  if (info.doi) terms.push(["DOI", "contains", info.doi]);
  const fragment = info.title
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/gu)
    .sort((a, b) => b.length - a.length)[0]
    ?.slice(0, 15);
  if (fragment?.length >= 2) terms.push(["title", "contains", fragment]);
  for (const term of terms) {
    check(signal);
    const search = new Zotero.Search();
    search.libraryID = info.identity.library;
    search.addCondition(...term);
    const found = await timed<number[]>(() => search.search(), signal, 5000);
    for (const id of found.slice(0, 80)) ids.add(id);
  }
  current(ref);
  check(signal);
  const result: Reference[] = [];
  for (const id of ids) {
    if (id === info.identity.id) continue;
    try {
      const item: PaperItem = Zotero.Items.get(id);
      if (!item || item.deleted || item.libraryID !== info.identity.library || item.parentID) continue;
      const data = metadata(item, true);
      if (!matches(info, data) || (data.rawDOI && !data.doi) || (info.rawDOI && !info.doi)) continue;
      result.push(reference(item, undefined, true));
      if (result.length === 6) break;
    } catch {
      /* Skip unavailable records without disclosing host errors. */
    }
  }
  return result;
}
export type Material = {
  text: string;
  label: string;
  source?: Reference;
  pdf?: Identity;
  stamp?: string;
  url?: string;
};
export function material(raw: string, label: string): Material {
  const text = plain(raw.slice(0, maxMaterial * 3));
  if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 16 || new Set(text).size < 7)
    throw new Notice("有效文字不足，请粘贴正文、查找同库来源或查询公开摘要。");
  return { text: text.slice(0, maxMaterial), label: label + (text.length > maxMaterial ? " · 节选" : "") };
}
async function stamp(item: PaperItem) {
  if (!item.isPDFAttachment?.()) throw new Notice("PDF 已变化。");
  if (item.getFilePathAsync && typeof IOUtils !== "undefined" && IOUtils.stat) {
    const path = await item.getFilePathAsync();
    if (!path) throw new Notice("本机缺少 PDF，请先下载或粘贴材料。");
    const info = await IOUtils.stat(path);
    if (!Number.isFinite(info.size) || info.size > maxBytes) throw new Notice("PDF 超过 64 MB，请粘贴节选。");
    // This stamp stays in memory. Never expose a local path to the model or UI.
    return JSON.stringify([path, info.size, info.lastModified]);
  }
  if (item.fileExists && !(await item.fileExists())) throw new Notice("本机缺少 PDF，请先下载或粘贴材料。");
  return String((await item.attachmentModificationTime) ?? "");
}
async function readPDF(ref: Identity, signal: AbortSignal) {
  return timed(async () => {
    const item = get(ref);
    const before = await stamp(item);
    check(signal);
    const worker = Zotero.PDFWorker;
    const text = worker?.getFullText
      ? (await worker.getFullText(item.id, 12))?.text
      : await item.attachmentText;
    check(signal);
    if (before !== (await stamp(get(ref)))) throw new Notice("PDF 已变化。");
    if (typeof text !== "string") throw new Notice("PDF 无可用文本，请粘贴 OCR 结果。");
    return {
      ...material(
        text.slice(0, maxMaterial * 3),
        worker?.getFullText ? "本机 PDF · 前 12 页内节选" : "本机 PDF · 文本节选",
      ),
      pdf: ref,
      stamp: before,
    };
  }, signal);
}
export function defaultSource(ref: Reference) {
  return ref.info.abstract.trim() ? "原摘要" : ref.pdfs.length ? "本机 PDF · 前 12 页内节选" : "缺少材料";
}
export async function localMaterial(
  target: Reference,
  source: Reference,
  signal: AbortSignal,
  pdfOnly = false,
): Promise<Material> {
  check(signal);
  current(target);
  current(source);
  const other = target.info.identity.id !== source.info.identity.id;
  if (
    target.info.identity.library !== source.info.identity.library ||
    (other && !matches(target.info, source.info))
  )
    throw new Notice("同库来源信息不匹配。");
  if (source.indexOnly) {
    const chosen = reference(current(source));
    if (!same(chosen.pdfs, source.pdfs)) throw new Notice("候选附件已变化，请重新查找。");
    source = chosen;
  }
  const attach = (m: Material) => ({
    ...m,
    source,
    label:
      (other ? "同库 · " + source.info.title + " · " + (source.info.year || "年份未知") + " · " : "") +
      m.label,
  });
  let error: unknown;
  if (!pdfOnly && source.info.abstract.trim()) {
    try {
      return attach(material(source.info.abstract, "原摘要"));
    } catch (e) {
      if (!other || !source.pdfs.length) throw e;
    }
  }
  for (const pdf of source.pdfs.slice(0, 3)) {
    try {
      const value = await readPDF(pdf, signal);
      check(signal);
      current(target);
      current(source);
      return attach({ ...value, label: value.label + " · " + pdf.key });
    } catch (e) {
      check(signal);
      error = e;
      if (e instanceof Notice && e.message.includes("超时")) break;
    }
  }
  if (error instanceof Notice) throw error;
  throw new Notice("无可用摘要或本机 PDF，请粘贴材料、查找同库来源或查询公开摘要。");
}
export async function verifyMaterial(target: Reference, m: Material, signal: AbortSignal) {
  check(signal);
  if (m.pdf) {
    if (m.stamp) {
      if (m.stamp !== (await timed(() => stamp(get(m.pdf!)), signal, 4000)))
        throw new Notice("PDF 文件已变化，请重新取材。");
    } else if ((await readPDF(m.pdf, signal)).text !== m.text)
      throw new Notice("PDF 文字已变化，请重新取材。");
    get(m.pdf);
  }
  check(signal);
  current(target);
  if (m.source) current(m.source);
}
export function publicQuery(ref: Reference) {
  const { doi, title, regular, rawDOI } = ref.info;
  if (doi) return doi;
  if (
    !regular ||
    rawDOI ||
    title.length > 350 ||
    normalizeTitle(title).length < 5 ||
    /[\\/@]|https?:|[\x00-\x1f]/i.test(title)
  )
    throw new Notice("请先核对 DOI 或公开题名，独立附件可粘贴材料。");
  return title;
}
function parseWork(v: unknown) {
  if (!object(v) || !Array.isArray(v.title) || typeof v.title[0] !== "string" || typeof v.DOI !== "string")
    return;
  const date = v.published ?? v.issued ?? v["published-print"] ?? v["published-online"];
  const parts = object(date) ? date["date-parts"] : undefined;
  const year = Array.isArray(parts) && Array.isArray(parts[0]) ? yearOf(String(parts[0][0])) : "";
  const doi = doiOf(v.DOI);
  if (!doi) return;
  return { doi, year, title: plain(v.title[0]), abstract: typeof v.abstract === "string" ? v.abstract : "" };
}
export async function publicAbstract(ref: Reference, signal: AbortSignal): Promise<Material> {
  current(ref);
  check(signal);
  const query = publicQuery(ref);
  const byDOI = !!ref.info.doi;
  const url =
    "https://api.crossref.org/works" +
    (byDOI ? "/" + encodeURIComponent(query) : "?query.title=" + encodeURIComponent(query) + "&rows=5");
  const c = new AbortController(),
    abort = () => c.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 12000);
  try {
    const response = await cancellable(
      fetch(url, {
        signal: c.signal,
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
      }),
      c.signal,
    );
    if (response.redirected || (response.url && response.url !== url))
      throw new Notice("公开查询已阻止重定向。");
    if (response.status === 429) throw new Notice("Crossref 限流，请稍后重试或粘贴材料。");
    if (!response.ok) throw new Notice("Crossref 查询失败（HTTP " + response.status + "），请改用本机材料。");
    const result = await readResults(response, c.signal);
    check(signal);
    current(ref);
    const msg = object(result) ? result.message : null;
    const works = byDOI ? [msg] : object(msg) && Array.isArray(msg.items) ? msg.items.slice(0, 5) : [];
    const valid = works
      .map(parseWork)
      .filter(
        (w) =>
          w &&
          matches(ref.info, w) &&
          (!byDOI || !ref.info.title || normalizeTitle(w.title) === normalizeTitle(ref.info.title)),
      );
    const work = valid[0];
    if (!work || valid.length !== 1)
      throw new Notice("题名、年份或 DOI 不符，或有多个匹配，请核对后粘贴材料。");
    const text = work.abstract
      .replace(/<[^>]{1,500}>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
    if (!text.trim()) throw new Notice("Crossref 未收录公开摘要，请使用本机 PDF 或粘贴材料。");
    return {
      ...material(text, "Crossref · " + work.title + " · " + (work.year || "年份未知") + " · " + work.doi),
      url: "https://doi.org/" + work.doi,
    };
  } catch (e) {
    check(signal);
    if (e instanceof Notice) throw e;
    throw new Notice(
      c.signal.aborted ? "Crossref 查询超时，请稍后重试。" : "公开查询不可用，请使用本机材料。",
    );
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    abort();
  }
}
