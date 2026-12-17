import { action, copyText } from "./readingView";
import { caption } from "./history";
import { button, el, imeGuard, input, row, overlay } from "./ui";
import { previewNote, transcript } from "./notebook";
import type { Session, Turn } from "./session";
import { documentID, resolveNote, type PageCache } from "./annotations";
import { markdown } from "./markdown";

export function threadPicker(parent: HTMLElement, state: Session, done: () => void) {
  const book = state.book!;
  const search = input(parent, "搜索本篇的会话与回答");
  const results = el(parent, "div");
  const win = parent.ownerDocument.defaultView;
  function refresh() {
    results.replaceChildren();
    const list = book.list(search.value);
    for (const s of list) {
      const entry = el(results, "div", "", "pl-thread");
      const title = caption(s);
      const choose = button(entry, (s.pinned ? "★ " : "") + title, () => {
        book.open(s);
        done();
      });
      choose.setAttribute("aria-pressed", String(s === state));
      const actions = row(entry);
      el(
        actions,
        "span",
        (s.temporary ? "临时 · " : "") +
          s.turns.length +
          " 轮 · " +
          new Date(s.updated!).toLocaleDateString(),
        "pl-meta",
      );
      button(actions, s.pinned ? "取消置顶" : "置顶", () => {
        s.pinned = !s.pinned;
        book.change(!s.temporary);
        refresh();
      });
      button(actions, "改名", () => {
        const field = input(entry, "会话名称", title);
        field.maxLength = 80;
        function save() {
          if (field.value.trim()) {
            s.title = field.value.trim();
            book.change(!s.temporary);
            refresh();
          }
        }
        button(entry, "确定", save);
        imeGuard(field, (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        });
        field.focus();
        field.select?.();
      });
      button(actions, "删除", () => {
        if (win?.confirm("删除「" + title + "」及其草稿？")) {
          book.remove(s);
          refresh();
        }
      });
    }
    if (!list.length) el(results, "p", "没有匹配的会话", "pl-meta");
  }
  search.oninput = refresh;
  const actions = row(parent);
  button(actions, "新建临时会话", () => {
    book.open(undefined, true);
    done();
  });
  button(actions, "清除本篇历史", () => {
    if (win?.confirm("清除这篇文献的所有对话、图片和草稿？已保存的笔记会保留。")) {
      book.clear();
      done();
    }
  });
  return () => {
    search.value = "";
    refresh();
  };
}

export function conversationNote(doc: Document, item: PaperItem, turns: Turn[], file = false) {
  const completed = turns.filter((t) => t.done);
  if (completed.length)
    previewNote(
      doc,
      item,
      "阅读对话",
      transcript(completed),
      completed.flatMap((t) => t.sources),
      file,
    );
}

export function quotedText(answer: string) {
  return [
    ...new Set(
      Array.from(
        answer.matchAll(/「([^」\n]{6,800})」|“([^”\n]{6,800})”|"([^"\n]{8,800})"|^>\s+(.{6,800})$/gm),
        (m) => m[1] || m[2] || m[3] || m[4],
      ),
    ),
  ].slice(0, 5);
}
function evidence(
  article: HTMLElement,
  turn: Turn,
  reader: ReaderHost,
  signal: AbortSignal,
  current: () => boolean,
) {
  const pages = [...new Set(turn.sources.map((s) => s.pageIndex + 1))];
  const quotes = quotedText(turn.answer);
  const extra = [
    ...new Set(Array.from(turn.answer.matchAll(/(?:第\s*)?(\d{1,6})\s*页/g), (m) => Number(m[1]))),
  ].filter((n) => !pages.includes(n));
  if (extra.length)
    el(article, "div", "未核实引用 · 本轮未发送第 " + extra.join("、") + " 页", "pl-meta pl-caution");
  if (!quotes.length || !pages.length) return;
  const results = el(article, "div", "", "pl-proof");
  const verify = button(
    results,
    "核对原句 · " + quotes.length,
    async () => {
      if (!current() || signal.aborted) return;
      verify.disabled = true;
      verify.textContent = "正在本机核对…";
      const cache: PageCache = new Map();
      for (const quote of quotes) {
        if (!current() || signal.aborted || !results.isConnected) return;
        const line = el(results, "div");
        el(line, "blockquote", quote);
        try {
          const id = documentID(reader);
          const anchor = await resolveNote(
            reader,
            { quote, selected: false, comment: "", category: "解读", page: pages[0], pages, document: id },
            signal,
            cache,
          );
          if (!current() || signal.aborted || !line.isConnected) return;
          const link = button(
            line,
            "已匹配原句 · 第 " + (anchor.position.pageIndex + 1) + " 页",
            async () => {
              try {
                if (!current() || id !== documentID(reader)) throw Error();
                await reader.navigate({ pageIndex: anchor.position.pageIndex, position: anchor.position });
              } catch {
                link.textContent = "无法定位，请重新核对。";
              }
            },
            "pl-source",
          );
        } catch {
          el(line, "span", "未核实 · 未找到唯一原句或缺少坐标", "pl-meta");
        }
      }
      verify.textContent = "本轮已发送页面内核对 · 请对照原文";
    },
    "pl-source",
  );
}

export function messageActions(args: {
  article: HTMLElement;
  response: HTMLElement;
  foot: HTMLElement;
  turn: Turn;
  item: PaperItem;
  reader: ReaderHost;
  state: Session;
  note: HTMLElement;
  signal: AbortSignal;
  current: () => boolean;
  insert: (text: string) => void;
  retry: () => void;
  edit: () => void;
  invalidate: () => void;
}) {
  const {
    article,
    response,
    foot,
    turn,
    item,
    reader,
    state,
    note,
    signal,
    current,
    insert,
    retry,
    edit,
    invalidate,
  } = args;
  const doc = article.ownerDocument;
  const book = state.book!;
  const selection = () => {
    const sel = doc.defaultView?.getSelection?.();
    return sel?.anchorNode &&
      sel.focusNode &&
      response.contains(sel.anchorNode) &&
      response.contains(sel.focusNode)
      ? String(sel).trim()
      : "";
  };
  const available = () => !state.active && current() && state.turns.includes(turn);
  for (const pre of response.querySelectorAll("pre")) {
    const code = pre.textContent || "";
    const copy = button(pre, "复制代码", () => copyText(code, note), "pl-copy-code");
    pre.prepend(copy);
  }
  foot.classList.add("pl-message-actions");
  foot.addEventListener("mousedown", (e) => {
    if (selection() && (e.target as Element)?.closest?.("button")) e.preventDefault();
  });
  if (turn.answer) action(foot, "copy", "复制回答", () => copyText(selection() || turn.answer, note), "复制");
  if (turn.done) {
    action(
      foot,
      "summary",
      "保存回答到笔记",
      () => {
        if (!current()) return;
        const piece = selection();
        previewNote(doc, item, piece ? "回答摘录" : "阅读笔记", piece || transcript([turn]), turn.sources);
      },
      "存笔记",
    );
    button(foot, "追问", () => {
      if (available())
        insert("关于下面这段回答：\n> " + (selection() || turn.answer).replace(/\n/g, "\n> ") + "\n\n");
    }).title = "可先选中回答的一部分";
  }
  if (turn.failure)
    button(foot, "重试", () => {
      if (available()) retry();
    });
  const tools = el(article, "div", "", "pl-more-actions");
  tools.hidden = true;
  const more = action(foot, "more", "回答操作", () => {
    tools.hidden = !tools.hidden;
    more.setAttribute("aria-expanded", String(!tools.hidden));
  });
  more.setAttribute("aria-expanded", "false");
  function cmd(label: string, fn: () => void) {
    button(tools, label, () => {
      if (available()) {
        tools.hidden = true;
        more.setAttribute("aria-expanded", "false");
        fn();
      }
    });
  }
  cmd("编辑问题", edit);
  if (turn.done) cmd("重新生成", retry);
  cmd("从此处分支", () => book.fork(state.turns.indexOf(turn) + 1));
  if (turn.done) cmd("导出 Markdown", () => conversationNote(doc, item, [turn], true));
  if (turn.answer)
    cmd("展开阅读", () => {
      const { outer, box } = overlay(doc, "展开阅读");
      const close = () => {
        outer.remove();
        more.focus();
      };
      const b = button(box, "关闭", close);
      markdown(el(box, "div", "", "pl-expanded"), turn.answer);
      imeGuard(box, (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      });
      b.focus();
    });
  cmd("删除本轮", () => {
    if (doc.defaultView?.confirm("删除这轮问答及所有版本？")) {
      state.turns.splice(state.turns.indexOf(turn), 1);
      invalidate();
      book.change();
    }
  });
  if (turn.alternatives?.length) {
    const versions = [...turn.alternatives, turn];
    const vs = el(foot, "select");
    vs.setAttribute("aria-label", "回答版本");
    versions.forEach(
      (v, i) => (el(vs, "option", "版本 " + (i + 1) + " / " + versions.length).value = String(i)),
    );
    vs.value = String(versions.length - 1);
    vs.onchange = () => {
      if (!available()) {
        vs.value = String(versions.length - 1);
        return;
      }
      const chosen = versions[Number(vs.value)];
      state.turns[state.turns.indexOf(turn)] = {
        ...chosen,
        alternatives: versions.filter((v) => v !== chosen).map(({ alternatives, ...rest }) => rest),
      };
      invalidate();
      book.change();
    };
  }
  if (turn.done) evidence(article, turn, reader, signal, current);
}
