import { choose, hydrate, listeners, Notice, openSettings, problem, settings } from "./config";
import { currentPage, pageName, preview } from "./pdf";
import { prepare, reset, type Session } from "./session";
import type { Runtime } from "./runtime";
import { describe, sum } from "./usage";
import { button, el, imeGuard, input, option, root, row, status } from "./ui";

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
) {
  const doc = host.ownerDocument;
  const parent = attachment.parentID ? Zotero.Items.get(attachment.parentID) : attachment;
  const panel = root(host, "pl-chat");
  const top = row(panel);
  const heading = el(top, "strong", "新会话");
  heading.style.cssText = "flex:1;min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden";
  const clear = button(top, "新对话", () => {
    if (state.active) return;
    reset(state);
    changed(state);
    area.focus();
  });
  button(top, "设置", openSettings);
  const flow = el(panel, "div", "", "pl-flow");
  flow.setAttribute("role", "log");
  flow.tabIndex = 0;
  const bottom = el(panel, "div", "", "pl-bottom");
  const note = status(bottom);
  const attachments = el(bottom, "div");
  const area = el(bottom, "textarea");
  area.placeholder = "输入问题，Enter 发送 · Shift+Enter 换行";
  area.setAttribute("aria-label", "向纸镜提问");
  area.rows = 2;
  const controls = row(bottom);
  controls.classList.add("pl-controls");
  const model = el(controls, "select");
  model.setAttribute("aria-label", "当前模型");
  const effort = input(controls, "跟随", state.effort);
  effort.title = "临时 Effort，留空跟随配置，default 跟随模型";
  const send = button(controls, "发送", () => void submit(), "pl-primary");
  const stop = button(controls, "停止", () => state.active?.abort(), "pl-error");
  const photos = row(bottom);
  const page = button(photos, "加当前页", () => void capture(false));
  const crop = button(photos, "框选", () => void capture(true));
  const stats = el(photos, "details");
  el(stats, "summary", "用量");
  const counts = status(stats);
  stats.ontoggle = () => {
    counts.textContent = runtime.ledger.summary();
  };
  const task = () => (state.images.length ? "image" : "chat");
  const profile = () => choose(task(), state.model);
  const lifetime = runtime.controller();
  function resize() {
    area.style.height = "auto";
    area.style.height = Math.min(140, Math.max(44, area.scrollHeight + 3)) + "px";
  }
  area.oninput = () => {
    state.draft = area.value;
    resize();
  };
  imeGuard(area, (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!state.active) void submit();
    }
    if (e.key === "Escape" && state.active) {
      e.stopPropagation();
      state.active.abort();
    }
  });
  model.onchange = () => {
    state.model = model.value || undefined;
    state.effort = "";
    changed(state);
  };
  effort.oninput = () => {
    state.effort = effort.value;
  };
  let partial: HTMLElement | undefined;
  function renderFlow() {
    partial = undefined;
    const follow = flow.scrollHeight - flow.scrollTop - flow.clientHeight < 36;
    const offset = flow.scrollTop;
    flow.replaceChildren();
    if (!state.turns.length) {
      el(flow, "div", "选中一段文字，或加入一张 PDF 页面图。", "pl-text");
      el(
        flow,
        "div",
        "发送时包含本对话最近 10 轮文字。图片只随本次发送。启用工具时模型可读取当前文献题录。",
        "pl-meta",
      );
      if (!profile()) button(flow, "配置模型", openSettings);
    }
    for (const turn of state.turns) {
      el(flow, "div", turn.question, "pl-text pl-user");
      for (const name of turn.tools)
        el(flow, "div", name === "current_reference" ? "读取当前文献题录" : "调用 " + name, "pl-meta");
      const response = el(flow, "div", turn.answer || (turn.failure ? "" : "正在回答…"), "pl-text");
      if (!turn.done && !turn.failure) partial = response;
      if (turn.failure) el(flow, "div", turn.failure, "pl-error");
      const refs = row(flow);
      for (const source of turn.sources) {
        button(
          refs,
          pageName(source),
          async () => {
            try {
              if (reader.itemID !== attachment.id) throw new Notice("当前附件已切换。");
              await reader.navigate({ pageIndex: source.pageIndex });
            } catch {
              note.textContent = "无法回到原页，请重新打开该附件。";
            }
          },
          "pl-source",
        );
      }
      if (turn.rounds.length) {
        el(flow, "div", describe(sum(turn.rounds)), "pl-meta");
        if (turn.rounds.length > 1) {
          const rounds = el(flow, "details");
          el(rounds, "summary", turn.rounds.length + " 轮明细");
          for (const usage of turn.rounds) el(rounds, "div", describe(usage), "pl-meta");
        }
      }
    }
    flow.scrollTop = follow ? flow.scrollHeight : offset;
  }
  function render(delta?: string) {
    if (delta && partial) {
      const follow = flow.scrollHeight - flow.scrollTop - flow.clientHeight < 36;
      partial.textContent = state.turns.at(-1)?.answer ?? "";
      if (follow) flow.scrollTop = flow.scrollHeight;
      return;
    }
    heading.textContent = state.turns[0]?.question.slice(0, 16) || "新会话";
    heading.title = attachment.getField("title");
    const busy = !!state.active;
    clear.disabled = page.disabled = crop.disabled = model.disabled = busy;
    stop.hidden = !busy;
    send.hidden = busy;
    note.textContent = state.notice || "";
    if (area.value !== state.draft) {
      area.value = state.draft;
      resize();
    }
    const selected = profile();
    model.replaceChildren();
    option(model, "默认 · " + (choose(task())?.name || "未配置"), "");
    for (const p of settings().profiles) option(model, p.name, p.id);
    model.value = state.model ?? "";
    model.title = selected?.model ?? "请选择模型";
    effort.disabled = busy || selected?.effortEnabled === false;
    effort.value = state.effort || "";
    effort.placeholder = selected?.effortEnabled === false ? "关闭" : selected?.effort || "跟随";
    counts.textContent = runtime.ledger.summary();
    attachments.replaceChildren();
    if (state.selection) {
      const line = row(attachments);
      const excerpt = el(line, "span", state.selection.text.slice(0, 44), "pl-meta");
      excerpt.title = state.selection.text;
      button(line, "移除选文", () => {
        state.selection = undefined;
        changed(state);
      });
    }
    for (const image of state.images) {
      const line = row(attachments);
      const pic = el(line, "img", "", "pl-thumb");
      pic.src = image.url;
      pic.alt = pageName(image);
      pic.onclick = () => void preview(doc, image, lifetime.signal);
      button(line, pageName(image), () => pic.click(), "pl-source");
      button(line, "移除", () => {
        state.images = state.images.filter((img) => img !== image);
        changed(state);
      });
    }
    renderFlow();
  }
  async function capture(region: boolean) {
    if (state.active) return;
    if (state.images.length >= 4) {
      note.textContent = "一次最多 4 张，请先移除图片。";
      return;
    }
    const controller = (state.active = runtime.controller());
    const signal = controller.signal;
    state.notice = "正在本机渲染…";
    changed(state);
    let pageNumber = "";
    try {
      const pdf = await currentPage(reader);
      pageNumber = pageName(pdf);
      const initial = await pdf.render(signal, undefined, region ? 1400 : 2200);
      if (signal.aborted) return;
      const rect = region ? await preview(doc, initial, signal, true) : undefined;
      if (region && !rect) return;
      const image = rect ? await pdf.render(signal, rect) : initial;
      if (signal.aborted) return;
      if (state.images.reduce((n, i) => n + i.url.length, image.url.length) > 16_000_000)
        throw new Notice("图片过大，请减少页数或重新框选。");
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
    const selected = profile();
    if (!selected) {
      note.textContent = "请先在设置中选择模型。";
      return;
    }
    if (state.images.length && selected.vision === false) {
      note.textContent = "该配置已关闭图片，请切换模型或移除图片。";
      return;
    }
    if (state.endpoint && state.endpoint !== selected.baseURL) {
      note.textContent = "服务地址已变更。请新建对话后再发送，避免转发旧会话。";
      return;
    }
    let p;
    try {
      p = hydrate(selected);
    } catch {
      note.textContent = "无法读取本机凭据。";
      return;
    }
    if (state.effort?.trim()) p.effort = state.effort;
    const c = (state.active = runtime.controller());
    const { messages, turn } = prepare(state);
    state.endpoint = p.baseURL;
    state.turns.push(turn);
    state.draft = "";
    state.selection = state.notice = undefined;
    state.images = [];
    changed(state);
    flow.scrollTop = flow.scrollHeight;
    try {
      const result = await runtime.ask(p, messages, c.signal, {
        item: parent,
        onText: (delta) => {
          turn.answer += delta;
          changed(state, delta);
        },
        onTool: (name) => {
          turn.tools.push(name);
          changed(state);
        },
        onRound: (usage) => turn.rounds.push(usage),
      });
      turn.answer = result.text;
      turn.done = true;
    } catch (e) {
      turn.failure = c.signal.aborted ? "已停止，部分回答不会进入下轮。" : problem(e);
    } finally {
      runtime.release(c);
      state.active = undefined;
      changed(state);
    }
  }
  listeners.add(render);
  state.observers.add(render);
  render();
  return () => {
    listeners.delete(render);
    state.observers.delete(render);
    lifetime.abort();
    runtime.release(lifetime);
    panel.remove();
  };
}
