import type { Session, Turn } from "./session";
import { safeURL } from "./search";
import { Notice } from "./config";

export function caption(s: Session) {
  return (
    s.title ||
    (s.turns[0]?.input || s.turns[0]?.question || "").replace(/\s+/g, " ").slice(0, 24) ||
    (s.temporary ? "临时会话" : "新会话")
  );
}
const blank = (temporary = false): Session => ({
  id: crypto.randomUUID(),
  temporary,
  updated: Date.now(),
  draft: "",
  turns: [],
  images: [],
  observers: new Set(),
});
function checkedTurn(t: Turn, nested = false): Turn {
  if (
    !t ||
    !t.done ||
    typeof t.question !== "string" ||
    typeof t.answer !== "string" ||
    !Array.isArray(t.sources) ||
    !Array.isArray(t.rounds) ||
    !Array.isArray(t.tools) ||
    t.sources.some((s) => !Number.isSafeInteger(s.pageIndex) || s.pageIndex < 0) ||
    t.rounds.some((r) => !r || !(r.costUSD === null || Number.isFinite(r.costUSD))) ||
    (t.web && !Array.isArray(t.web))
  )
    throw Error();
  if (
    [t.input, t.modelName, t.reading, t.selected?.text].some((x) => x !== undefined && typeof x !== "string")
  )
    throw Error();
  const {
    question,
    answer,
    input,
    at,
    modelName,
    selected,
    withImages,
    currentOnly,
    reading,
    budget,
    displayQuestion,
  } = t;
  return {
    question,
    answer,
    displayQuestion,
    input,
    at,
    modelName,
    withImages,
    currentOnly,
    reading,
    budget,
    done: true,
    selected: selected && { text: selected.text, source: selected.source && source(selected.source) },
    sources: t.sources.map(source),
    tools: t.tools.filter((v) => typeof v === "string"),
    rounds: t.rounds.map(
      ({ input, output, reasoning, cached, costUSD, estimated, missing, estimateUSD }) => ({
        input,
        output,
        reasoning,
        cached,
        costUSD,
        estimated,
        missing,
        estimateUSD,
      }),
    ),
    web: t.web?.filter((it) => safeURL(it.url)).map(({ title, url }) => ({ title, url, text: "" })),
    alternatives: nested ? undefined : t.alternatives?.map((v) => checkedTurn(v, true)),
  };
}
function source({ pageIndex, label, rect }: Turn["sources"][number]) {
  return { pageIndex, label, rect: rect && { x: rect.x, y: rect.y, w: rect.w, h: rect.h } };
}
function saved(s: Session) {
  const { id, title, updated, pinned, model, effort, endpoint, stamp, autoRead, onlyCurrent } = s;
  return {
    id,
    title,
    updated,
    pinned,
    model,
    effort,
    endpoint,
    stamp,
    autoRead,
    onlyCurrent,
    turns: s.turns.filter((t) => t.done).map((t) => checkedTurn(t)),
  };
}
type RecordData = { version: 1; key: string; current?: string; list: ReturnType<typeof saved>[] };
const prefix = "paperlens-history-v1-";
const uid = (item: PaperItem) => item.libraryID + "/" + item.key;

// Keep one live object per attachment. Multiple windows share it and their observers
// stay attached when the user switches threads. Inactive drafts never go to disk.
export class Book {
  readonly live = blank();
  private others: Session[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private pending = Promise.resolve();
  private dirty = false;
  private corrupt = false;
  private path?: string;
  private last?: string;
  private closed = false;
  stop() {
    this.closed = true;
    void this.flush();
  }
  readonly ready: Promise<void>;
  loading = false;
  fault = "";
  mtime?: number;
  constructor(readonly item: PaperItem) {
    this.live.attachmentID = item.id;
    this.live.book = this;
    if (typeof IOUtils !== "undefined" && IOUtils.getChildren && /^\d+\/[a-z0-9]+$/i.test(uid(item))) {
      this.path = PathUtils.join(PathUtils.profileDir, prefix + item.libraryID + "-" + item.key + ".json");
      this.loading = true;
      this.ready = this.load().finally(() => {
        this.loading = false;
        this.refresh();
      });
    } else this.ready = Promise.resolve();
  }
  private async load() {
    try {
      if (this.path && (await IOUtils.exists(this.path))) {
        const v = (await IOUtils.readJSON(this.path)) as RecordData;
        if (v.version !== 1 || v.key !== uid(this.item) || !Array.isArray(v.list)) throw Error();
        const list = v.list.map((s) => {
          if (
            typeof s.id !== "string" ||
            !Array.isArray(s.turns) ||
            s.turns.some((t) => !t.done) ||
            (s.turns.length && (typeof s.endpoint !== "string" || !s.endpoint)) ||
            (s.title !== undefined && typeof s.title !== "string")
          )
            throw Error();
          return { ...blank(), ...saved({ ...blank(), ...s }) };
        });
        this.others = list;
        const first = list.find((s) => s.id === v.current) ?? list[0];
        if (first) this.swap(first);
      }
    } catch {
      this.corrupt = true;
      this.fault = "无法读取历史，已保留原文件。本次对话仅在内存中。";
    }
    try {
      this.mtime = await this.item.attachmentModificationTime;
    } catch {
      /* file may be offline */
    }
  }
  async checkAttachment() {
    await this.ready;
    try {
      const current = await this.item.attachmentModificationTime;
      if (current && current !== this.mtime) {
        this.mtime = current;
        this.refresh();
      }
    } catch {
      /* A missing local attachment does not invalidate its transcript. */
    }
  }
  get stale() {
    return !!(this.live.stamp && this.mtime && this.live.stamp !== this.mtime);
  }
  list(query = "") {
    const q = query.trim().toLowerCase();
    return [this.live, ...this.others]
      .filter(
        (s) =>
          !q ||
          caption(s).toLowerCase().includes(q) ||
          s.turns.some((t) => (t.question + "\n" + t.answer).toLowerCase().includes(q)),
      )
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updated ?? 0) - (a.updated ?? 0));
  }
  private swap(next: Session, keep = true) {
    const { observers, attachmentID, book, ...old } = this.live;
    if (keep && !old.temporary && (old.title || old.turns.some((t) => t.done))) this.last = old.id;
    this.others = this.others.filter((s) => s !== next);
    if (keep && (old.title || old.draft || old.turns.length || old.selection || old.images.length))
      this.others.push({ ...old, observers: new Set() });
    for (const key of Object.keys(old)) Reflect.deleteProperty(this.live, key);
    Object.assign(this.live, next, { observers, book, attachmentID });
  }
  open(next?: Session, temporary = false) {
    if (this.live.active || this.loading || next === this.live) return;
    if (next && !this.others.includes(next)) return;
    this.swap(next ?? blank(temporary));
    this.change();
  }
  fork(count: number) {
    const s = this.live;
    if (s.active || this.loading) return;
    const next = blank(s.temporary);
    Object.assign(next, {
      turns: s.turns
        .slice(0, count)
        .filter((t) => t.done)
        .map((t) => ({ ...t })),
      model: s.model,
      effort: s.effort,
      endpoint: s.endpoint,
      stamp: s.stamp,
      autoRead: s.autoRead,
      onlyCurrent: s.onlyCurrent,
      title: ("分支 · " + caption(s)).slice(0, 80),
    });
    this.swap(next);
    this.change();
  }
  remove(s: Session) {
    if (this.live.active || this.loading) return;
    if (s === this.live) this.swap(this.others[0] ?? blank(), false);
    else this.others = this.others.filter((it) => it !== s);
    this.change(true);
  }
  clear() {
    if (this.live.active || this.loading) return;
    this.others = [];
    this.swap(blank(), false);
    this.corrupt = false;
    this.fault = "";
    this.change(true);
  }
  refresh() {
    for (const f of this.live.observers) f();
  }
  change(force = false) {
    this.mark(force);
    this.refresh();
  }
  mark(force = false) {
    const s = this.live;
    if (this.closed || this.loading || this.corrupt || (!force && s.temporary)) return;
    s.updated = Date.now();
    if (s.turns.length) s.stamp ??= this.mtime;
    if (!s.temporary && (s.title || s.turns.some((t) => t.done))) this.last = s.id;
    if (!this.path) return;
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 250);
  }
  flush() {
    clearTimeout(this.timer);
    const path = this.path;
    if (!this.dirty || !path) return this.pending;
    this.dirty = false;
    const rows = this.list().filter((s) => !s.temporary && (s.title || s.turns.some((t) => t.done)));
    if (!this.live.temporary && rows.includes(this.live)) this.last = this.live.id;
    let payload: RecordData;
    try {
      payload = { version: 1, key: uid(this.item), current: this.last, list: rows.map(saved) };
    } catch {
      this.fault = "对话格式异常，已保留上次保存的历史。";
      this.refresh();
      return this.pending;
    }
    this.pending = this.pending
      .then(async () => {
        if (!payload.list.length && IOUtils.remove) {
          await IOUtils.remove(path, { ignoreAbsent: true });
          await IOUtils.remove(path + ".tmp", { ignoreAbsent: true });
        } else await IOUtils.writeJSON(path, payload, { tmpPath: path + ".tmp" });
        if (this.fault) {
          this.fault = "";
          this.refresh();
        }
      })
      .catch(() => {
        this.fault = "本机历史写入失败，请导出重要回答。";
        this.dirty = true;
        this.refresh();
      });
    return this.pending;
  }
}
export class Sessions {
  all = new Map<string, Session>();
  get(item: PaperItem) {
    const key = uid(item);
    if (!this.all.has(key)) this.all.set(key, new Book(item).live);
    return this.all.get(key)!;
  }
  async clearAll() {
    const books = Array.from(this.all.values(), (s) => s.book!);
    if (books.some((b) => b.loading || b.live.active))
      throw new Notice("请先等待历史载入或停止正在进行的对话。");
    for (const b of books) b.clear();
    await this.flush();
    if (books.some((b) => b.fault)) throw new Notice("部分历史未能清除，请重试。");
    if (typeof IOUtils !== "undefined" && IOUtils.getChildren && IOUtils.remove) {
      const paths = await IOUtils.getChildren(PathUtils.profileDir);
      for (const p of paths) {
        const name = p.split(/[\\/]/).pop()!;
        const m = /^paperlens-history-v1-(\d+)-([a-z0-9]+)\.json(?:\.tmp)?$/i.exec(name);
        if (m && !this.all.has(m[1] + "/" + m[2])) await IOUtils.remove(p, { ignoreAbsent: true });
      }
    }
  }
  async flush() {
    await Promise.all(Array.from(this.all.values(), (s) => s.book?.flush()));
  }
  close() {
    for (const s of this.all.values()) s.book?.stop();
    this.all.clear();
  }
}
