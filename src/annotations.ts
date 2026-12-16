import { Notice } from "./config";
import { openPDF, locatePDF } from "./pdf";
import { attachmentKey } from "./session";

export const colors = {
  核心结论: "#ffd400",
  数据: "#2ea8e5",
  方法: "#5fb236",
  风险: "#ff6666",
  解读: "#a28ae5",
};
export type Category = keyof typeof colors;
type Position = { pageIndex: number; rects: number[][] };
type Anchor = { position: Position; text: string; sortIndex: string };
export type Suggestion = {
  quote: string;
  comment: string;
  category: Category;
  page: number;
  pages: number[];
  document: number;
  selected: boolean;
  reason?: string;
  saved?: boolean;
  anchor?: Anchor;
  selection?: Position;
};
const ids = new WeakMap<object, number>();
let serial = 0;
export function documentID(reader: ReaderHost) {
  const pdf = locatePDF(reader)?.pdf;
  if (!pdf) throw new Notice("PDF 尚未就绪。");
  if (!ids.has(pdf)) ids.set(pdf, ++serial);
  return ids.get(pdf)!;
}
const compact = (s: string) => s.replace(/\s+/gu, "");
function validRect(r: any): r is number[] {
  return (
    Array.isArray(r) && r.length === 4 && Array.from(r).every(Number.isFinite) && r[0] < r[2] && r[1] < r[3]
  );
}
// Only called on the native selection event, never on generated JSON.
export function selectedPosition(p?: {
  pageIndex: number;
  rects?: number[][];
  nextPageRects?: number[][];
}): Position | undefined {
  if (
    !p ||
    !Number.isSafeInteger(p.pageIndex) ||
    p.pageIndex < 0 ||
    !p.rects?.length ||
    p.rects.length > 128 ||
    p.nextPageRects?.length
  )
    return;
  const rects: number[][] = [];
  for (const r of p.rects) {
    if (!validRect(r)) return;
    rects.push(Array.from(r));
  }
  return { pageIndex: p.pageIndex, rects };
}
function inside(r: number[], box: number[]) {
  return validRect(r) && r[0] >= box[0] - 1 && r[1] >= box[1] - 1 && r[2] <= box[2] + 1 && r[3] <= box[3] + 1;
}
function anchor(pageIndex: number, text: string, offset: number, rects: number[][], box: number[]): Anchor {
  if (!validRect(box) || !rects.length || rects.length > 128 || !rects.every((r) => inside(r, box)))
    throw new Notice("页面坐标无效。");
  const top = Math.max(0, Math.floor(box[3] - box[1] - Math.max(...rects.map((r) => r[3]))));
  if (pageIndex > 99999 || offset > 999999 || top > 99999) throw new Notice("位置超出范围。");
  const sortIndex = [
    String(pageIndex).padStart(5, "0"),
    String(offset).padStart(6, "0"),
    String(top).padStart(5, "0"),
  ].join("|");
  return { text, sortIndex, position: { pageIndex, rects } };
}
function matchPage(data: any, needle: string, index: number) {
  const chars = data?.chars;
  if (!chars?.length) return;
  if (chars.length > 60000) throw new Notice("页面字符过多，无法核对。");
  const positions: number[] = [];
  let text = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch.ignorable) continue;
    const value = compact(ch.c || ch.u || "");
    if (value.length > 256 || text.length > 200000) throw new Notice("无法核对字符。");
    text += value;
    for (let j = 0; j < value.length; j++) positions.push(i);
  }
  const start = text.indexOf(needle);
  if (start < 0) return;
  if (text.indexOf(needle, start + 1) >= 0) throw new Notice("原句重复，无法唯一定位。");
  const first = positions[start],
    last = positions[start + needle.length - 1];
  const rects: number[][] = [];
  let local = "",
    line: number[] | undefined;
  for (let i = first; i <= last; i++) {
    const ch = chars[i];
    if (!ch.ignorable) {
      const value = ch.c || ch.u || "";
      local += value + (ch.spaceAfter || ch.lineBreakAfter || ch.paragraphBreakAfter ? " " : "");
      if (value.trim()) {
        const r = ch.rect;
        if (!validRect(r)) throw new Notice("缺少可靠字符坐标。");
        const a = ch.inlineRect;
        const vertical = ch.rotation === 90 || ch.rotation === 270;
        const box = !validRect(a)
          ? Array.from(r)
          : vertical
            ? [a[0], r[1], a[2], r[3]]
            : [r[0], a[1], r[2], a[3]];
        const axis = vertical ? 1 : 0,
          other = 1 - axis;
        if (
          !line ||
          Math.max(box[axis] - line[axis + 2], line[axis] - box[axis + 2]) > 12 ||
          Math.abs(line[other] - box[other]) > 1 ||
          Math.abs(line[other + 2] - box[other + 2]) > 1
        ) {
          line = box;
          rects.push(line);
        } else {
          line[axis] = Math.min(line[axis], box[axis]);
          line[axis + 2] = Math.max(line[axis + 2], box[axis + 2]);
        }
      }
    }
    if (ch.lineBreakAfter || ch.paragraphBreakAfter) line = undefined;
  }
  if (compact(local) !== needle) throw new Notice("原句与字符边界不一致。");
  return anchor(index, local.trim(), first, rects, data.viewBox);
}

// A review group may contain several quotes on the same six pages. Cache only
// within that preview. Commit always reloads page data and rechecks the anchor.
export type PageCache = Map<number, Promise<unknown>>;
export async function resolveNote(reader: ReaderHost, n: Suggestion, signal: AbortSignal, cache?: PageCache) {
  if (documentID(reader) !== n.document) throw new Notice("PDF 已变化，请重新生成。");
  const pdf = openPDF(reader);
  const needle = compact(n.quote);
  if (!needle || needle.length > 2000) throw new Notice("选文长度不合适。");
  if (n.selection) {
    const { pageIndex, rects } = n.selection;
    const { page } = await pdf.getPage(pageIndex, signal);
    pdf.verify(signal);
    return anchor(pageIndex, n.quote, 0, rects, page.view);
  }
  if (needle.length < 6) throw new Notice("原句太短，请手动划选。");
  let found: Anchor | undefined;
  for (const page of n.pages) {
    let loading = cache?.get(page);
    if (!loading) {
      loading = pdf.charData(page - 1, signal);
      cache?.set(page, loading);
    }
    const data = await loading;
    pdf.verify(signal);
    const match = matchPage(data, needle, page - 1);
    if (!match) continue;
    if (found) throw new Notice("多页出现相同原句。");
    found = match;
  }
  if (!found) throw new Notice("未找到唯一原句或缺少文本坐标。");
  return found;
}
export async function previewNote(reader: ReaderHost, n: Suggestion, signal: AbortSignal, cache?: PageCache) {
  try {
    n.anchor = await resolveNote(reader, n, signal, cache);
    n.page = n.anchor.position.pageIndex + 1;
    n.quote = n.anchor.text;
  } catch (e) {
    if (signal.aborted) throw e;
    n.reason = e instanceof Notice ? e.message : "无法核实原句位置。";
  }
  return n;
}

const writing = new Set<string>();
export function noteInventory(reader: ReaderHost, key: string) {
  const item: PaperItem = Zotero.Items.get(reader.itemID);
  if (
    !item ||
    attachmentKey(item) !== key ||
    item.deleted ||
    !item.isPDFAttachment?.() ||
    !item.isEditable() ||
    item.parentItem?.deleted ||
    reader._isReadOnly?.() ||
    reader._internalReader?._state?.readOnly ||
    reader._internalReader?._annotationManager?._readOnly
  )
    throw new Notice("附件不可编辑或已切换。");
  if (!["user", "group"].includes(item.library.libraryType)) throw new Notice("附件不可编辑。");
  const existing = item.getAnnotations?.();
  if (!existing) throw new Notice("无法检查已有批注。");
  const pages = new Map<number, { text: string; rects: number[][] }[]>();
  function record(pos: Position, text: string) {
    if (!pos) return;
    const list = pages.get(pos.pageIndex) ?? [];
    list.push({ text: compact(text || ""), rects: pos.rects || [] });
    pages.set(pos.pageIndex, list);
  }
  for (const old of existing) record(JSON.parse(old.annotationPosition), old.annotationText);
  // Include native edits that have not yet been flushed to the item database.
  for (const live of reader._internalReader?._annotationManager?._annotations ?? [])
    record(live.position, live.text);
  const document = documentID(reader);
  return {
    item,
    check(n: Suggestion) {
      if (!n.anchor || n.document !== document) throw new Notice("文档或位置已变化。");
      const { position, text } = n.anchor;
      for (const old of pages.get(position.pageIndex) ?? []) {
        if (
          old.text === compact(text) ||
          old.rects.some((a) =>
            position.rects.some((b) => validRect(a) && a.every((x, i) => Math.abs(x - b[i]) < 0.1)),
          )
        )
          throw new Notice("此处已有批注，已跳过。");
      }
    },
  };
}
export async function writeNote(
  reader: ReaderHost,
  key: string,
  n: Suggestion,
  signal: AbortSignal,
  groupConfirmed: boolean,
) {
  if (writing.has(key)) throw new Notice("已有写入任务。");
  if (n.saved || !n.anchor || n.reason) throw new Notice("请先核对批注。");
  writing.add(key);
  try {
    const verified = await resolveNote(reader, n, signal);
    if (JSON.stringify(n.anchor) !== JSON.stringify(verified))
      throw new Notice("原文或坐标已变化，请重新生成。");
    const { text, position, sortIndex } = verified;
    const inventory = noteInventory(reader, key);
    inventory.check(n);
    const item = inventory.item;
    if (item.library.libraryType === "group" && !groupConfirmed) throw new Notice("需要群组确认。");
    const newKey = Zotero.DataObjectUtilities.generateKey();
    const pageLabel = openPDF(reader).source(position.pageIndex).label || String(position.pageIndex + 1);
    if (
      signal.aborted ||
      documentID(reader) !== n.document ||
      !/^[A-Z0-9]{8}$/.test(newKey) ||
      Zotero.Items.getByLibraryAndKey(item.libraryID, newKey)
    )
      throw new Notice("操作已取消或批注键冲突。");
    await Zotero.Annotations.saveFromJSON(item, {
      key: newKey,
      type: "highlight",
      text,
      comment: n.comment.slice(0, 4000),
      color: colors[n.category],
      pageLabel,
      sortIndex,
      position,
      tags: [],
    });
    n.saved = true;
    n.selected = false;
  } finally {
    writing.delete(key);
  }
}
