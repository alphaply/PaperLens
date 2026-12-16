import { choose, hydrate, listeners, Notice, openSettings, problem, settings } from "./config";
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
  const top = el(panel, "div", "", "pl-tabs");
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
      if (!doc.defaultView?.confirm("清空此附件的对话、选文、图片和草稿？此操作无法撤销。")) return;
      reset(state);
      context.close();
      changed(state);
      if (!bottom.hidden) area.focus();
    },
    "清空对话",
  );
  action(menu, "settings", "模型与搜索设置", openSettings, "模型与搜索设置");
  if (expand) {
    action(top, "expand", "展开侧栏", () => {
      expand();
    });
  }
  if (close) action(top, "close", "关闭纸镜", close);
  const flow = el(panel, "div", "", "pl-flow");
  flow.setAttribute("role", "log");
  flow.tabIndex = 0;
  const bottom = el(panel, "div", "", "pl-bottom");
  const note = status(bottom);
  const query = el(bottom, "div", "", "pl-meta pl-query");
  const composer = el(bottom, "div", "", "pl-composer");
  const attachments = el(composer, "div", "", "pl-files");
  const area = el(composer, "textarea");
  area.placeholder = "输入问题，Shift + Enter 换行";
  area.setAttribute("aria-label", "向纸镜提问");
  area.rows = 2;
  const actions = el(composer, "div", "", "pl-actions");
  const files = el(panel, "div", "", "pl-menu pl-add");
  files.hidden = true;
  const add = action(actions, "plus", "添加材料", () => toggle(files, add));
  add.setAttribute("aria-expanded", "false");
  function hideMenus() {
    files.hidden = menu.hidden = true;
    for (const b of [add, more]) b.setAttribute("aria-expanded", "false");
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
    if (files.hidden && menu.hidden) return;
    if (
      !panel.contains(e.target as Node) ||
      ![more, add, menu, files].some((b) => b.contains(e.target as Node))
    )
      hideMenus();
  }
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("focusin", outside, true);
  menu.onclick = files.onclick = hideMenus;
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (!files.hidden || !menu.hidden)) {
      (files.hidden ? more : add).focus();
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
    flow.hidden = bottom.hidden = mode !== "chat";
    outline.root.hidden = mode !== "outline";
    notes.root.hidden = mode !== "notes";
    if (mode === "chat") resize();
    else (mode === "outline" ? outline : notes).refresh();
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
  show("chat");
  const resizeObserver = doc.defaultView?.ResizeObserver
    ? new doc.defaultView.ResizeObserver(() => {
        if (!bottom.hidden) resize();
      })
    : undefined;
  resizeObserver?.observe(panel);
  function resize() {
    area.style.height = "auto";
    area.style.height = Math.min(130, Math.max(40, (area.scrollHeight || 0) + 2)) + "px";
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
    state.generatedDraft = undefined;
    changed(state, "draft");
  };
  imeGuard(area, (e) => {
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
    el(box, "h3", "一起读这篇文献");
    el(box, "p", "划选一段原文，或从下方问题开始。");
    for (const [key, title, text] of [
      ["summary", "总结本文", "请总结本文的研究问题、方法和主要结论，标出依据页码。"],
      ["page", "解读当前页", "请解读当前页的核心观点、术语和图表。"],
      ["chart", "提炼关键数据", "请提炼关键数据、单位、样本量和主要结果，用表格列出并标注页码。"],
      ["limits", "分析研究局限", "请分析研究局限，区分作者原述与推断。"],
    ] as const) {
      const b = button(
        box,
        "",
        () => {
          if (state.active) return;
          if (state.draft.trim() || state.search || state.autoRead === false || !profile()) {
            if (!state.draft.trim() && !state.search) {
              state.draft = state.generatedDraft = text;
              changed(state, "draft");
            } else note.textContent = "已保留当前草稿，请手动输入问题或关闭联网。";
            area.focus();
            return;
          }
          state.draft = state.generatedDraft = text;
          changed(state, "draft");
          void submit();
        },
        "pl-prompt",
      );
      b.disabled = !!state.active;
      icon(el(b, "span"), key);
      el(b, "span", title);
      icon(b, "arrow");
    }
    if (!profile()) action(box, "settings", "配置模型", openSettings, "配置模型");
  }
  const cache = new WeakMap<Turn, HTMLElement>();
  function renderFlow() {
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
      el(article, "div", turn.displayQuestion ?? turn.question, "pl-user");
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
      if (turn.answer) action(foot, "copy", "复制回答", () => copyText(turn.answer, note));
      if (turn.rounds.length) {
        const usage = el(foot, "details");
        el(usage, "summary", "用量与费用");
        el(usage, "div", describe(sum(turn.rounds)), "pl-meta");
        if (turn.rounds.length > 1) for (const u of turn.rounds) el(usage, "div", describe(u), "pl-meta");
      }
    }
    flow.scrollTop = stick ? flow.scrollHeight : offset;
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
    for (const b of [clear, model, page, crop, web, auto, add]) b.disabled = busy;
    area.readOnly = busy;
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
  async function submit() {
    if (state.active || !(state.draft.trim() || state.selection || state.images.length)) return;
    if (!current()) {
      note.textContent = "当前附件已切换，请重新打开对话。";
      return;
    }
    const selected = profile();
    if (!selected) {
      note.textContent = "请先在设置中选择模型。";
      return;
    }
    if (state.images.length && selected.vision === false) {
      note.textContent = "该模型已关闭图片，请切换模型或移除图片。";
      return;
    }
    if (state.endpoint && state.endpoint !== selected.baseURL) {
      note.textContent = "服务地址已变更，请先清空对话，避免转发旧会话。";
      return;
    }
    const enabled = state.autoRead !== false;
    const requested = state.search;
    const question = state.draft.trim();
    const c = (owned = state.active = runtime.controller());
    let turn: Turn | undefined;
    try {
      const p = hydrate(selected);
      if (!current()) throw new Notice("当前附件已切换。");
      const verify = enabled ? documentGuard(reader) : undefined;
      const validate = () => {
        if (c.signal.aborted || !current()) throw new Notice("附件已切换或操作已取消。");
        verify?.();
        if (JSON.stringify(profile()) !== JSON.stringify(selected))
          throw new Notice("模型或服务已变化，请核对后重试。");
      };
      if (state.effort?.trim()) p.effort = state.effort;
      state.notice = requested ? "正在搜索 " + requested + "…" : "正在准备材料…";
      changed(state);
      let results;
      if (requested) {
        if (!question || state.generatedDraft === question)
          throw new Notice("联网仅发送手填问题，请先输入或关闭联网。");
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
      const prepared = await prepareReading(state, reader, p, c.signal, { autoRead: enabled, web: results });
      validate();
      turn = prepared.turn;
      const activeTurn = turn;
      state.endpoint = p.baseURL;
      state.turns.push(turn);
      context.close();
      state.draft = "";
      state.generatedDraft = undefined;
      state.images = [];
      state.selection = undefined;
      state.search = undefined;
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
