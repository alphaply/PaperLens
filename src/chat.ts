import { commands, expandPrompt, styleReader } from "./commands";
import { caption } from "./history";
import { threadPicker, messageActions, conversationNote } from "./threadView";
import { openPDF } from "./pdf";
import {
  choose,
  hydrate,
  listeners,
  Notice,
  openSettings,
  openCommandSettings,
  problem,
  settings,
} from "./config";
import { currentPage, documentGuard, pageName, preview, type ImagePart } from "./pdf";
import { prepareReading, reset, type Session, type Turn } from "./session";
import type { Runtime } from "./runtime";
import { describe, sum } from "./usage";
import { action, contextRing, copyText, icon, readingRoot } from "./readingView";
import { external, markdown } from "./markdown";
import { searchProvider, searchWeb } from "./search";
import { button, el, imeGuard, input, option, row, status } from "./ui";

import { studyView } from "./studyView";
export type ReadingTab = "chat" | "outline" | "notes";
export function changed(state: Session, delta?: string) {
  if (!delta && !state.active) state.book?.mark();
  for (const notify of state.observers) {
    try {
      notify(delta);
    } catch {
      Zotero.debug("PaperLens: a reading view could not be refreshed");
    }
  }
}
export function mountChat(
  host: HTMLElement,
  runtime: Runtime,
  reader: ReaderHost,
  attachment: PaperItem,
  state: Session,
  expand?: () => boolean,
  close?: () => void,
  onMode?: () => void,
) {
  const doc = host.ownerDocument;
  const parent = attachment.parentID ? Zotero.Items.get(attachment.parentID) : attachment;
  const panel = readingRoot(host, "pl-chat");
  const lifetime = runtime.controller();
  let owned: AbortController | undefined;
  const book = state.book!;
  const header = el(panel, "div", "", "pl-chat-header");
  const top = el(header, "div", "", "pl-tabs");
  const tabs = el(top, "div", "", "pl-tablist");
  tabs.setAttribute("role", "tablist");
  const tabButtons = (["chat", "outline", "notes"] as const).map((mode, i) => {
    const b = button(tabs, ["对话", "大纲", "批注"][i], () => show(mode));
    b.dataset.mode = mode;
    b.setAttribute("role", "tab");
    b.title = ["阅读对话", "AI 大纲", "AI 批注"][i];
    return b;
  });
  const menu = el(panel, "div", "", "pl-menu");
  menu.hidden = true;
  const more = action(top, "more", "更多操作", () => toggle(menu, more));
  more.setAttribute("aria-expanded", "false");
  const clear = action(
    menu,
    "trash",
    "清空对话",
    () => {
      if (state.active) return;
      if (!doc.defaultView?.confirm("清空当前会话的对话、选文、图片和草稿？此操作无法撤销。")) return;
      reset(state);
      context.close();
      changed(state);
      if (!bottom.hidden) area.focus();
    },
    "清空对话",
  );
  const saveAll = action(
    menu,
    "summary",
    "保存完整会话",
    () => conversationNote(doc, attachment, state.turns),
    "保存完整会话",
  );
  const exportAll = action(
    menu,
    "page",
    "导出 Markdown",
    () => conversationNote(doc, attachment, state.turns, true),
    "导出 Markdown",
  );
  action(menu, "settings", "模型与搜索设置", openSettings, "模型与搜索设置");
  if (expand) {
    action(top, "expand", "展开侧栏", () => {
      expand();
    });
  }
  if (close) action(top, "close", "关闭纸镜", close);
  const threads = el(header, "div", "", "pl-threads");
  const history = el(panel, "div", "", "pl-menu pl-history");
  history.hidden = true;
  const title = action(threads, "history", "会话历史", () => {
    if (history.hidden) updatePicker();
    toggle(history, title);
    if (!history.hidden) history.querySelector("input")?.focus();
  });
  const captionEl = el(title, "span");
  icon(title, "chevron");
  const fresh = action(threads, "plus", "新建会话", () => {
    book.open();
    area.focus();
  });
  const updatePicker = threadPicker(history, state, () => {
    hideMenus();
    area.focus();
  });
  const warning = el(header, "div", "", "pl-meta pl-caution");
  const flow = el(panel, "div", "", "pl-flow");
  const tail = button(
    panel,
    "↓ 回到最新回答",
    () => {
      flow.scrollTop = flow.scrollHeight;
      tail.hidden = true;
    },
    "pl-tail",
  );
  tail.hidden = true;
  const offsets = new Map<string, number>();
  let showing = state.id;
  flow.onscroll = () => {
    if (!flow.hidden) {
      if (showing) offsets.set(showing, flow.scrollTop);
      tail.hidden = follow() || !state.turns.length;
    }
  };

  flow.setAttribute("role", "log");
  flow.tabIndex = 0;
  const bottom = el(panel, "div", "", "pl-bottom");
  const note = status(bottom);
  const query = el(bottom, "div", "", "pl-meta pl-query");
  const composer = el(bottom, "div", "", "pl-composer");
  const attachments = el(composer, "div", "", "pl-files");
  const area = el(composer, "textarea");
  area.placeholder = "输入问题，或输入 / 使用快捷指令";
  area.setAttribute("aria-label", "向纸镜提问");
  area.rows = 2;
  const actions = el(composer, "div", "", "pl-actions");
  const files = el(panel, "div", "", "pl-menu pl-add");
  files.hidden = true;
  const add = action(actions, "plus", "添加材料", () => toggle(files, add));
  add.setAttribute("aria-expanded", "false");
  const palette = el(panel, "div", "", "pl-menu pl-palette");
  palette.hidden = true;
  const shortcut = action(actions, "bolt", "快捷指令", () => {
    if (palette.hidden) {
      hideMenus();
      context.close();
      slash = undefined;
      palette.hidden = false;
      shortcut.setAttribute("aria-expanded", "true");
      filter.value = "";
      filter.hidden = false;
      drawCommands("");
      filter.focus();
    } else hideMenus();
  });
  const filter = input(palette, "搜索快捷指令");
  const choices = el(palette, "div");
  button(palette, "管理快捷指令", () => {
    hideMenus();
    openCommandSettings();
  });
  let slash: { start: number; end: number } | undefined;
  let pointer = 0;
  filter.oninput = () => drawCommands(filter.value);
  imeGuard(filter, (e) => pickKey(e));
  function pickKey(e: KeyboardEvent) {
    if (palette.hidden || !["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(e.key)) return false;
    e.preventDefault();
    e.stopPropagation();
    const rows = Array.from(choices.querySelectorAll("button"));
    if (e.key === "Escape") {
      hideMenus();
      area.focus();
    } else if (e.key === "Enter") rows[pointer]?.click();
    else if (rows.length) {
      rows[pointer]?.removeAttribute("aria-current");
      pointer = (pointer + (e.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length;
      rows[pointer].setAttribute("aria-current", "true");
      rows[pointer].scrollIntoView?.({ block: "nearest" });
    }
    return true;
  }
  function insert(text: string) {
    const at = area.selectionStart ?? state.draft.length;
    state.draft = state.generatedDraft = state.draft.slice(0, at) + text + state.draft.slice(at);
    state.search = undefined;
    changed(state, "draft");
    area.focus();
    area.setSelectionRange?.(at + text.length, at + text.length);
  }
  function execute(cmd: ReturnType<typeof commands>[number]) {
    if (state.active || book.loading) return;
    let page = "";
    try {
      page = String(openPDF(reader).pageIndex + 1);
    } catch {}
    try {
      const text = expandPrompt(cmd.text, {
        selection: state.selection?.text || "",
        title: parent?.getField("title") || "",
        page,
        language: "简体中文",
      });
      const range = slash;
      hideMenus();
      if (range) {
        state.draft = state.draft.slice(0, range.start) + state.draft.slice(range.end);
        changed(state, "draft");
        area.setSelectionRange?.(range.start, range.start);
      }
      if (!cmd.builtin || !profile()) {
        insert(text);
        if (!profile()) note.textContent = "请先配置模型。";
        return;
      }
      void submit({ quick: text, current: cmd.name === "解读当前页" });
    } catch (e) {
      hideMenus();
      note.textContent = problem(e);
    }
  }
  function drawCommands(q: string) {
    choices.replaceChildren();
    pointer = 0;
    const query = q.trim().toLowerCase();
    for (const cmd of commands().filter((c) => (c.name + " " + c.text).toLowerCase().includes(query))) {
      const choice = button(choices, "", () => execute(cmd));
      el(choice, "span", (cmd.star ? "★ " : "") + cmd.name);
      el(choice, "small", cmd.builtin ? "发送" : "填入");
      choice.title = cmd.text;
    }
    if (!choices.children.length) el(choices, "p", "未找到指令", "pl-meta");
    choices.querySelector("button")?.setAttribute("aria-current", "true");
  }
  function hideMenus() {
    slash = undefined;
    palette.hidden = history.hidden = files.hidden = menu.hidden = true;
    for (const b of [add, more, title, shortcut]) b.setAttribute("aria-expanded", "false");
  }
  function toggle(box: HTMLElement, b: HTMLElement) {
    const open = box.hidden;
    hideMenus();
    context.close();
    box.hidden = !open;
    b.setAttribute("aria-expanded", String(open));
    if (open) box.querySelector("button")?.focus();
  }
  function outside(e: Event) {
    if (files.hidden && menu.hidden && history.hidden && palette.hidden) return;
    if (!palette.hidden && e.target === area && slash) return;
    if (
      !panel.contains(e.target as Node) ||
      ![more, add, menu, files, title, history, shortcut, palette].some((b) => b.contains(e.target as Node))
    )
      hideMenus();
  }
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("focusin", outside, true);
  menu.onclick = files.onclick = hideMenus;
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (!files.hidden || !menu.hidden || !history.hidden || !palette.hidden)) {
      (!palette.hidden ? shortcut : !history.hidden ? title : files.hidden ? more : add).focus();
      hideMenus();
      e.stopPropagation();
    }
  });
  const page = action(files, "image", "加当前页", () => void capture(false), "加当前页");
  const crop = action(files, "crop", "框选页面区域", () => void capture(true), "框选页面区域");
  const web = action(actions, "web", "本次联网搜索", () => {
    if (state.active) return;
    state.search = state.search ? undefined : searchProvider();
    state.notice = !state.search && !searchProvider() ? "请先在设置的「联网搜索」中保存服务和密钥。" : "";
    changed(state);
  });
  const context = contextRing(actions, panel, () => runtime.ledger.summary());
  const auto = el(actions, "select", "", "pl-scope");
  auto.setAttribute("aria-label", "自动阅读当前 PDF");
  option(auto, "自动 · 正文", "auto");
  option(auto, "仅本页", "current");
  option(auto, "不附正文", "off");
  auto.onchange = () => {
    if (state.active) return;
    state.autoRead = auto.value !== "off";
    state.onlyCurrent = auto.value === "current";
    changed(state);
  };
  const controls = el(composer, "div", "", "pl-controls");
  const model = el(controls, "select");
  model.setAttribute("aria-label", "当前模型");
  const quick = el(controls, "select");
  quick.setAttribute("aria-label", "推理强度");
  for (const value of ["", "default", "minimal", "low", "medium", "high", "xhigh", "custom"])
    option(quick, value === "custom" ? "自定义…" : value || "跟随", value);
  const effort = input(composer, "自定义 Effort", state.effort);
  quick.onchange = () => {
    if (state.active) return;
    effort.hidden = quick.value !== "custom";
    state.effort = effort.hidden ? quick.value : "";
    changed(state, "draft");
    if (!effort.hidden) effort.focus();
  };
  effort.title = "临时 Effort · 留空跟随配置，default 跟随模型";
  const send = action(controls, "send", "发送", () => void submit());
  const stop = action(controls, "stop", "停止", () => state.active?.abort());
  for (const b of [send, stop]) b.classList.add("pl-send");
  const task = () => (state.images.length ? "image" : "chat");
  const profile = () => choose(task(), state.model);
  const current = () => {
    if (reader.itemID !== attachment.id || lifetime.signal.aborted) return false;
    const item = Zotero.Items.get(reader.itemID);
    return item && !item.deleted && item.libraryID === attachment.libraryID && item.key === attachment.key;
  };
  const outline = studyView(panel, reader, attachment, state, runtime, "outline");
  const notes = studyView(panel, reader, attachment, state, runtime, "notes");
  let currentMode: ReadingTab = "chat";
  function show(mode: ReadingTab) {
    currentMode = mode;
    context.close();
    hideMenus();
    for (const tab of tabButtons) {
      const selected = mode === tab.dataset.mode;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    threads.hidden = warning.hidden = flow.hidden = bottom.hidden = mode !== "chat";
    if (mode !== "chat") tail.hidden = true;
    clear.hidden = saveAll.hidden = exportAll.hidden = mode !== "chat";
    outline.root.hidden = mode !== "outline";
    notes.root.hidden = mode !== "notes";
    if (mode === "chat") {
      resize();
      tail.hidden = follow() || !state.turns.length;
    } else (mode === "outline" ? outline : notes).refresh();
    onMode?.();
  }
  tabs.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const i = tabButtons.indexOf(e.target as HTMLButtonElement);
    const next = tabButtons[(i + (e.key === "ArrowRight" ? 1 : 2)) % 3];
    next.click();
    next.focus();
  };
  const resizeObserver = doc.defaultView?.ResizeObserver
    ? new doc.defaultView.ResizeObserver(() => {
        if (!bottom.hidden) resize();
      })
    : undefined;
  resizeObserver?.observe(panel);
  function resize() {
    area.style.height = "auto";
    area.style.height =
      Math.min(
        Math.max(45, (panel.clientHeight || 500) * 0.35 - 80),
        Math.max(40, (area.scrollHeight || 0) + 2),
      ) + "px";
  }
  function updateQuery() {
    query.textContent = state.search
      ? "仅发给 " + state.search + " 的查询 · " + (state.draft.trim() || "请手填问题")
      : "";
    web.setAttribute("aria-pressed", String(!!state.search));
  }
  function updateDraft() {
    if (area.value !== state.draft) area.value = state.draft;
    resize();
    updateQuery();
    if (effort.value !== (state.effort || "")) effort.value = state.effort || "";
  }
  area.oninput = () => {
    if (state.active) return;
    state.draft = area.value;
    if (state.generatedDraft) state.generatedDraft = state.draft.trim() || undefined;
    changed(state, "draft");
    const end = area.selectionStart ?? area.value.length;
    const match = area.value.slice(0, end).match(/(?:^|\n)\/([^\s/]{0,40})$/);
    if (match) {
      hideMenus();
      context.close();
      slash = { start: end - match[1].length - 1, end };
      palette.hidden = false;
      filter.hidden = true;
      shortcut.setAttribute("aria-expanded", "true");
      drawCommands(match[1]);
    } else if (!palette.hidden) hideMenus();
  };
  imeGuard(area, (e) => {
    if (pickKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!state.active) void submit();
    }
    if (e.key === "Escape" && state.active) {
      e.stopPropagation();
      state.active.abort();
    }
  });
  model.onchange = () => {
    if (state.active) return;
    state.model = model.value || undefined;
    state.effort = "";
    changed(state);
  };
  effort.oninput = () => {
    if (!state.active) {
      state.effort = effort.value;
      changed(state, "draft");
    }
  };
  let partial: HTMLElement | undefined;
  let lastPaint = 0,
    painted = 0;
  const follow = () => flow.scrollHeight - flow.scrollTop - flow.clientHeight < 44;
  function empty() {
    const box = el(flow, "div", "", "pl-empty");
    if (book.loading) {
      el(box, "p", "正在载入本机历史…");
      return;
    }
    let meta = "PDF 阅读";
    try {
      const pdf = openPDF(reader);
      meta = "第 " + (pdf.pageIndex + 1) + " 页 / 共 " + pdf.count + " 页";
    } catch {}
    el(box, "div", meta, "pl-kicker");
    const heading = el(
      box,
      "h3",
      parent?.getField("title") || attachment.attachmentFilename || "一起读这篇文献",
    );
    heading.title = heading.textContent || "";
    el(
      box,
      "p",
      state.selection
        ? "已添加选文，可直接追问。"
        : state.images.length
          ? "已附图片，可询问图表。"
          : "选中一段原文，或从下方问题开始。",
    );
    const all = commands();
    for (const cmd of all.slice(0, 4)) {
      const b = button(box, "", () => execute(cmd), "pl-prompt");
      b.disabled = !!state.active;
      icon(
        el(b, "span"),
        cmd.name === "提炼关键数据"
          ? "chart"
          : cmd.name === "解读当前页"
            ? "page"
            : cmd.name === "分析研究局限"
              ? "limits"
              : "summary",
      );
      el(b, "span", cmd.name);
      icon(b, cmd.builtin ? "arrow" : "plus");
      b.title = cmd.text;
    }
    button(box, "全部指令 · " + all.length, () => shortcut.click(), "pl-all-prompts");
    const recent = book
      .list()
      .filter((s) => s !== state && !s.temporary && s.turns.length)
      .slice(0, 3);
    if (recent.length) el(box, "div", "最近会话", "pl-kicker");
    for (const s of recent) button(box, caption(s), () => book.open(s), "pl-recent");
    if (!profile()) action(box, "settings", "配置模型", openSettings, "配置模型");
  }
  function invalidate() {
    flow.replaceChildren();
    partial = undefined;
  }
  const cache = new WeakMap<Turn, HTMLElement>();
  let rendered: Turn[] = [];
  function renderFlow() {
    if (rendered.some((v, i) => v !== state.turns[i])) invalidate();
    rendered = state.turns.slice();
    const stick = follow(),
      offset = flow.scrollTop;
    partial = undefined;
    if (!state.turns.length) {
      flow.replaceChildren();
      empty();
      return;
    }
    flow.querySelector(".pl-empty")?.remove();
    for (const turn of state.turns) {
      const cached = cache.get(turn);
      if (cached?.parentNode === flow) continue;
      flow.querySelector(".pl-pending")?.remove();
      const article = el(flow, "article");
      if (turn.withImages) el(article, "div", "本轮含图 · 图片仅随原请求发送", "pl-meta");
      const question = turn.displayQuestion ?? turn.question;
      if (question.length > 320) {
        const fold = el(article, "details", "", "pl-long-question");
        el(fold, "summary", (turn.input || question).slice(0, 80) + " · 展开材料");
        el(fold, "div", question, "pl-user");
      } else el(article, "div", question, "pl-user");
      if (turn.modelName)
        el(
          article,
          "div",
          turn.modelName +
            (turn.at
              ? " · " + new Date(turn.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : ""),
          "pl-meta",
        );

      if (turn.displayQuestion) el(article, "div", "输入过长，已截短发送。", "pl-meta");
      if (turn.reading) el(article, "div", turn.reading, "pl-meta pl-reading-status");
      for (const tool of turn.tools)
        el(article, "div", tool === "current_reference" ? "读取当前文献题录" : "调用 " + tool, "pl-meta");
      const response = el(article, "div");
      if (turn.done || turn.failure) {
        markdown(response, turn.answer);
        cache.set(turn, article);
      } else {
        article.className = "pl-pending";
        partial = response;
        response.className = "pl-text";
        painted = turn.answer.length;
        lastPaint = 0;
        response.textContent = turn.answer || "正在回答…";
      }
      if (turn.failure) el(article, "div", turn.failure, "pl-error");
      if (turn.web)
        turn.web.forEach((item, i) => {
          const line = el(article, "div", "", "pl-meta");
          line.append("[" + (i + 1) + "] ");
          external(line, item.title, item.url);
        });
      let refs = article;
      if (turn.sources.length > 4) {
        refs = el(article, "details");
        el(refs, "summary", "查看 " + turn.sources.length + " 个页面来源");
      }
      const links = row(refs);
      for (const source of turn.sources)
        button(
          links,
          pageName(source),
          async () => {
            try {
              if (!current()) throw new Notice();
              await reader.navigate({ pageIndex: source.pageIndex });
            } catch {
              note.textContent = "无法回到原页，请重新打开该附件。";
            }
          },
          "pl-source",
        );
      const foot = row(article);
      if (turn.done || turn.failure) {
        const edit = () => {
          const idx = state.turns.indexOf(turn);
          book.fork(idx);
          state.draft = state.generatedDraft = turn.input ?? turn.question;
          state.selection = turn.selected;
          state.notice = turn.withImages
            ? "原图片未保存，请重新添加后发送。"
            : "已在分支中编辑，原会话保留。";
          changed(state);
          area.focus();
        };
        messageActions({
          article,
          response,
          foot,
          turn,
          item: attachment,
          reader,
          state,
          note,
          signal: lifetime.signal,
          current,
          insert,
          invalidate,
          edit,
          retry: () => {
            if (turn.withImages || turn.web?.length) {
              edit();
              state.notice = turn.withImages ? "请重新添加图片后发送。" : "重新编辑问题并按需开启联网。";
              changed(state);
              return;
            }
            const idx = state.turns.indexOf(turn);
            if (idx !== state.turns.length - 1) book.fork(idx + 1);
            void submit({ retry: state.turns.at(-1)! });
          },
        });
      }
      if (turn.rounds.length) {
        const usage = el(foot, "details");
        const summary = sum(turn.rounds);
        const fee =
          summary.costUSD === null
            ? "价格未知"
            : (summary.estimated ? "估 " : "") + "$" + Number(summary.costUSD.toPrecision(3));
        const label = el(usage, "summary", "↑" + summary.input + " ↓" + summary.output + " · " + fee);
        label.title = "用量与费用";
        el(usage, "div", describe(sum(turn.rounds)), "pl-meta");
        if (turn.rounds.length > 1) for (const u of turn.rounds) el(usage, "div", describe(u), "pl-meta");
      }
    }
    flow.scrollTop = stick ? flow.scrollHeight : offset;
    tail.hidden = flow.hidden || follow();
  }
  function render(delta?: string) {
    if (delta === "draft") {
      if (!outline.root.hidden) outline.refresh();
      if (!notes.root.hidden) notes.refresh();
      updateDraft();
      return;
    }
    if (delta && partial) {
      const stick = follow();
      const answer = state.turns.at(-1)?.answer ?? "";
      if (answer.length < 40000 && Date.now() - lastPaint > 100) {
        partial.classList.remove("pl-text");
        markdown(partial, answer);
        lastPaint = Date.now();
      } else if (!partial.classList.contains("pl-markdown") || answer.length >= 40000) {
        partial.textContent = answer;
      } else partial.append(answer.slice(painted));
      painted = answer.length;
      if (stick) flow.scrollTop = flow.scrollHeight;
      return;
    }
    const busy = !!state.active;
    const switched = showing !== state.id;
    if (switched) {
      if (showing && !flow.hidden) offsets.set(showing, flow.scrollTop);
      showing = state.id;
      invalidate();
      context.close();
      hideMenus();
    }
    styleReader(panel);
    captionEl.textContent = (state.temporary ? "临时 · " : "") + caption(state);
    title.title = "会话历史 · " + caption(state);
    warning.textContent =
      book.fault ||
      (book.stale ? "附件已变化，历史页码可能失效。" : state.temporary ? "临时会话 · 不写入本机历史" : "");
    warning.hidden = currentMode !== "chat" || !warning.textContent;
    saveAll.disabled = exportAll.disabled = busy || !state.turns.some((t) => t.done);
    for (const b of [clear, model, page, crop, web, auto, add, title, fresh, shortcut, send])
      b.disabled = busy || book.loading;
    area.readOnly = busy || book.loading;
    send.hidden = busy;
    stop.hidden = !busy;
    note.textContent = state.notice || "";
    const selected = profile();
    model.replaceChildren();
    option(model, choose(task())?.name || "未配置", "");
    for (const p of settings().profiles) option(model, p.name, p.id);
    model.value = state.model ?? "";
    model.title = selected ? selected.name + " · " + selected.model + " · " + selected.baseURL : "请配置模型";
    effort.disabled = busy || selected?.effortEnabled === false;
    effort.placeholder = selected?.effortEnabled === false ? "关闭" : selected?.effort || "Effort";
    quick.disabled = effort.disabled;
    const preset = Array.from(quick.options).some((o) => o.value === (state.effort || ""));
    quick.value = preset ? state.effort || "" : "custom";
    quick.options[0].textContent = selected?.effortEnabled === false ? "关闭" : selected?.effort || "跟随";
    quick.title = effort.title;
    effort.hidden = preset;
    auto.value = state.autoRead === false ? "off" : state.onlyCurrent ? "current" : "auto";
    auto.title =
      state.autoRead === false
        ? "仅发送会话与手动材料"
        : (state.onlyCurrent ? "仅附当前页" : "自动附相关正文摘录") +
          (selected?.vision === false ? " · 图片能力已关" : " · 文字不足时可附扫描页图");
    if (!outline.root.hidden) outline.refresh();
    if (!notes.root.hidden) notes.refresh();
    updateDraft();
    context.update(state.turns.at(-1)?.budget, selected?.contextWindow);
    attachments.replaceChildren();
    function file(label: string, remove: () => void, image?: ImagePart) {
      const line = el(attachments, "div", "", "pl-file");
      if (image) {
        const b = button(line, "", () => void preview(doc, image, lifetime.signal));
        b.title = "预览" + label;
        const pic = el(b, "img", "", "pl-thumb");
        pic.src = image.url;
        pic.alt = label;
      }
      const excerpt = el(line, "span", label, "pl-meta");
      excerpt.title = label;
      action(line, "close", image ? "移除图片" : "移除选文", () => {
        if (!state.active) {
          remove();
          changed(state);
        }
      }).disabled = busy;
    }
    if (state.selection)
      file("选文 · " + state.selection.text, () => {
        state.selection = undefined;
      });
    for (const image of state.images)
      file(
        pageName(image),
        () => {
          state.images = state.images.filter((i) => i !== image);
        },
        image,
      );
    renderFlow();
    if (switched) {
      flow.scrollTop = offsets.get(showing!) ?? flow.scrollHeight;
      tail.hidden = flow.hidden || follow();
    }
    if (!state.turns.length) tail.hidden = true;
    if (busy) bottom.scrollTop = bottom.scrollHeight;
  }
  async function capture(region: boolean) {
    if (state.active || !current()) return;
    if (state.images.length >= 4) {
      note.textContent = "一次最多 4 张，请先移除图片。";
      return;
    }
    const controller = (owned = state.active = runtime.controller());
    const signal = controller.signal;
    state.notice = "正在本机渲染…";
    changed(state);
    let pageNumber = "";
    try {
      const verify = documentGuard(reader);
      const pdf = await currentPage(reader, signal);
      pageNumber = pageName(pdf);
      const initial = await pdf.render(signal, undefined, region ? 1400 : 2200);
      if (signal.aborted) return;
      const rect = region ? await preview(doc, initial, signal, true) : undefined;
      if (region && !rect) return;
      const image = rect ? await pdf.render(signal, rect) : initial;
      if (signal.aborted) return;
      if (state.images.reduce((n, i) => n + i.url.length, image.url.length) > 16_000_000)
        throw new Notice("图片过大，请减少页数或重新框选。");
      verify();
      state.images.push(image);
    } catch (e) {
      state.notice = e instanceof Notice ? e.message : pageNumber + " 渲染失败，请重新打开 PDF 或使用选文。";
    } finally {
      if (signal.aborted || state.notice === "正在本机渲染…") state.notice = "";
      state.active = undefined;
      runtime.release(controller);
      changed(state);
    }
  }
  async function submit(options: { quick?: string; current?: boolean; retry?: Turn } = {}) {
    const { retry } = options;
    if (
      book.loading ||
      state.active ||
      !(options.quick || retry || state.draft.trim() || state.selection || state.images.length)
    )
      return;
    if (!current()) {
      note.textContent = "当前附件已切换，请重新打开对话。";
      return;
    }
    const sendingProfile = () => (retry || options.current ? choose("chat", state.model) : profile());
    const selected = sendingProfile();
    if (!selected) {
      note.textContent = "请先在设置中选择模型。";
      return;
    }
    if (!retry && !options.current && state.images.length && selected.vision === false) {
      note.textContent = "该模型已关闭图片，请切换模型或移除图片。";
      return;
    }
    if (state.endpoint && state.endpoint !== selected.baseURL) {
      note.textContent = "服务地址已变更，点会话栏的 ＋ 新建会话。原对话会保留。";
      return;
    }
    const snapshot: Session = { ...state };
    if (options.quick) snapshot.draft = options.quick;
    if (options.current) {
      if (state.autoRead === false) {
        note.textContent = "已关闭自动阅读，请先选择「仅本页」。";
        return;
      }
      snapshot.onlyCurrent = true;
      snapshot.images = [];
      snapshot.selection = undefined;
      snapshot.turns = [];
    }
    if (retry) {
      snapshot.draft = retry.input ?? retry.question;
      snapshot.selection = retry.selected;
      snapshot.images = [];
      snapshot.onlyCurrent = retry.currentOnly;
      snapshot.turns = state.turns.slice(0, -1);
    }
    const enabled = snapshot.autoRead !== false;
    const requested = retry || options.quick ? undefined : state.search;
    const question = snapshot.draft.trim();
    hideMenus();
    const c = (owned = state.active = runtime.controller());
    let turn: Turn | undefined;
    try {
      const p = hydrate(selected);
      if (!current()) throw new Notice("当前附件已切换。");
      const verify = enabled ? documentGuard(reader) : undefined;
      const validate = () => {
        if (c.signal.aborted || !current()) throw new Notice("附件已切换或操作已取消。");
        verify?.();
        if (JSON.stringify(sendingProfile()) !== JSON.stringify(selected))
          throw new Notice("模型或服务已变化，请核对后重试。");
      };
      if (state.effort?.trim()) p.effort = state.effort;
      state.notice = requested ? "正在搜索 " + requested + "…" : "正在准备材料…";
      changed(state);
      let results;
      if (requested) {
        if (!question || state.generatedDraft) throw new Notice("联网仅发送手填问题，请先输入或关闭联网。");
        if (searchProvider() !== requested) throw new Notice("搜索服务已变化，请关闭联网并重新选择。");
        try {
          results = await searchWeb(question, c.signal);
        } catch (e) {
          throw new Notice("联网失败 · " + problem(e) + " 可关闭联网后重试。");
        }
        validate();
      }
      state.notice = enabled ? "正在本机读取 PDF…" : "正在整理上下文…";
      changed(state);
      const prepared = await prepareReading(snapshot, reader, p, c.signal, {
        autoRead: enabled,
        web: results,
      });
      if (options.current && !prepared.turn.sources.length)
        throw new Notice("未读到当前页，请尝试添加页图。");
      validate();
      turn = prepared.turn;
      const activeTurn = turn;
      state.endpoint = p.baseURL;
      state.turns.push(turn);
      context.close();
      if (!options.quick && !retry) {
        state.draft = "";
        state.generatedDraft = undefined;
      }
      if (!options.current && !retry && !(options.quick && state.draft.trim())) {
        state.images = [];
        state.selection = undefined;
      }
      if (!options.quick && !retry) state.search = undefined;
      state.notice = "正在回答…";
      changed(state);
      flow.scrollTop = flow.scrollHeight;
      const valid = () => {
        if (reader.itemID !== attachment.id) c.abort();
        return !c.signal.aborted && state.active === c;
      };
      const result = await runtime.ask(p, prepared.messages, c.signal, {
        item: parent,
        onText: (delta) => {
          if (valid()) {
            activeTurn.answer += delta;
            changed(state, "stream");
          }
        },
        onTool: (name) => {
          if (valid()) {
            activeTurn.tools.push(name);
            changed(state);
          }
        },
        onRound: (usage) => {
          if (valid()) activeTurn.rounds.push(usage);
        },
      });
      if (!valid()) throw new Notice("已停止。");
      turn.answer = result.text;
      turn.done = true;
      if (retry) {
        const { alternatives, ...old } = retry;
        if (old.done) turn.alternatives = [...(alternatives ?? []), old];
        state.turns.splice(state.turns.indexOf(retry), 1);
        invalidate();
      }
      state.notice = "";
    } catch (e) {
      if (turn) {
        turn.failure = c.signal.aborted ? "已停止，部分回答不会进入下轮。" : problem(e);
        state.notice = "";
      } else state.notice = c.signal.aborted ? "已停止，草稿已保留。" : problem(e);
    } finally {
      runtime.release(c);
      if (state.active === c) state.active = undefined;
      changed(state);
    }
  }
  const unload = () => owned?.abort();
  doc.defaultView?.addEventListener("unload", unload, { once: true });
  listeners.add(render);
  state.observers.add(render);
  show("chat");
  render();
  return Object.assign(
    () => {
      resizeObserver?.disconnect();
      notes.dispose();
      outline.dispose();
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("focusin", outside, true);
      doc.defaultView?.removeEventListener("unload", unload);
      unload();
      listeners.delete(render);
      state.observers.delete(render);
      lifetime.abort();
      runtime.release(lifetime);
      panel.remove();
    },
    { show, mode: () => currentMode, addNote: notes.add, resize },
  );
}
