import { choose, hydrate, Notice, problem } from "./config";
import { documentID, previewNote, colors, writeNote, type Suggestion } from "./annotations";
import {
  type Mode,
  type Result,
  type Section,
  range,
  generate,
  outlineMarkdown,
  chunk,
  maxPages,
} from "./study";
import type { Runtime } from "./runtime";
import { attachmentKey, type Session } from "./session";
import { action, copyText } from "./readingView";
import { button, el, input, option, row, status } from "./ui";
import { describe, sum } from "./usage";

export function studyView(
  panel: HTMLElement,
  reader: ReaderHost,
  item: PaperItem,
  state: Session,
  runtime: Runtime,
  mode: Mode,
) {
  const key = attachmentKey(item);
  const notes = mode === "notes";
  const name = notes ? "AI 批注" : "AI 大纲";
  const root = el(panel, "section", "", "pl-study pl-" + mode);
  root.hidden = true;
  const form = el(root, "details", "", "pl-setup");
  form.open = true;
  const heading = el(form, "summary", name);
  const controls = row(form);
  const scope = el(controls, "select");
  scope.setAttribute("aria-label", "分析范围");
  option(scope, "当前页", "current");
  option(scope, "全文", "all");
  option(scope, "指定页码", "range");
  scope.value = "current";
  const from = input(controls, "起始页", "1", "number"),
    to = input(controls, "结束页", "1", "number");
  from.min = to.min = "1";
  const extra = el(form, "textarea");
  extra.rows = 2;
  extra.maxLength = 500;
  extra.placeholder = "补充要求（可选） · 如提炼研报数据和风险";
  extra.setAttribute("aria-label", "补充要求");
  const hint = el(form, "div", "", "pl-meta");
  const submit = button(form, "生成" + name, () => void start(), "pl-primary");
  const bar = row(root);
  const message = status(bar);
  const stop = button(bar, "停止", () => active?.abort());
  stop.hidden = true;
  const results = el(root, "div", "", "pl-results");
  const actions = el(root, "div", "", "pl-study-actions");
  const win = panel.ownerDocument.defaultView;
  let data: Result = { sections: [], notes: [], coverage: "", usage: [] };
  let active: AbortController | undefined;
  let disposed = false;
  const current = () => {
    const live: PaperItem = Zotero.Items.get(reader.itemID);
    if (
      disposed ||
      runtime.stopped ||
      reader.itemID !== item.id ||
      !live ||
      live.deleted ||
      attachmentKey(live) !== key
    )
      throw new Notice("当前附件已切换。");
  };
  const profile = () => choose("chat", state.model);
  const pages = () => range(reader, scope.value, Number(from.value), Number(to.value));
  function refresh() {
    const p = profile();
    from.hidden = to.hidden = scope.value !== "range";
    for (const control of [scope, from, to, extra, submit]) control.disabled = !!active;
    stop.hidden = !active;
    results.inert = actions.inert = !!active;
    const model = p ? p.name + " · " + (state.effort || p.effort || "默认推理") : "请先配置模型";
    let desc = "";
    try {
      const list = pages();
      desc =
        "物理页 " + list[0] + "–" + list.at(-1) + " · 最多 " + Math.ceil(list.length / chunk) + " 次调用";
    } catch (e) {
      desc = problem(e);
    }
    hint.textContent =
      model +
      "\n" +
      desc +
      "。每次最多 " +
      maxPages +
      " 页，发送正文" +
      (p?.vision === false ? "" : "及至多 3 张文字不足的页图") +
      "，可能计费。不联网搜索。";
  }
  scope.onchange = from.oninput = to.oninput = refresh;
  form.ontoggle = refresh;
  function link(parent: HTMLElement, page: number) {
    const jump = button(
      parent,
      "第 " + page + " 页",
      async () => {
        try {
          current();
          await reader.navigate({ pageIndex: page - 1 });
        } catch {
          message.textContent = "无法定位原页。";
        }
      },
      "pl-source",
    );
    jump.title = "跳到 PDF 物理页 " + page;
  }
  function outline(parent: HTMLElement, sections: Section[], depth = 0) {
    for (const s of sections) {
      const group = el(parent, "details", "", "pl-section");
      group.open = depth === 0;
      el(group, "summary", s.title);
      link(group, s.page);
      el(group, "p", s.summary);
      if (s.points.length) {
        const ul = el(group, "ul");
        for (const point of s.points) el(ul, "li", point);
      }
      outline(group, s.children, depth + 1);
    }
  }
  function draw() {
    results.replaceChildren();
    actions.replaceChildren();
    const has = notes ? data.notes.length : data.sections.length;
    submit.textContent = has ? "重新生成" : "生成" + name;
    heading.textContent = has ? "调整范围与要求" : name;
    if (!has) return;
    const head = row(results);
    el(head, "div", data.coverage, "pl-meta");
    if (!notes)
      action(head, "copy", "复制 Markdown", () => copyText(outlineMarkdown(data.sections), message));
    action(head, "trash", "清除" + name, () => {
      if (active || !win?.confirm("清除本栏结果？已写入文库的批注会保留。")) return;
      data = { sections: [], notes: [], coverage: "", usage: [] };
      message.textContent = "";
      draw();
      form.open = true;
    });
    if (data.usage.length) {
      const use = el(results, "details");
      el(use, "summary", "用量与费用");
      el(use, "div", describe(sum(data.usage)));
    }
    if (!notes) {
      outline(results, data.sections);
      return;
    }
    const write = button(actions, "写入所选", () => void save(), "pl-primary");
    const update = () => {
      const count = data.notes.filter((n) => n.selected).length;
      write.textContent = "写入所选（" + count + "）";
      write.disabled = !count;
    };
    el(actions, "div", "仅新建高亮和评论。已写入的批注请在 Zotero 中管理或删除。", "pl-meta");
    for (const n of data.notes) {
      const block = el(results, "article", "", "pl-note");
      const head = row(block);
      const box = el(head, "input");
      box.type = "checkbox";
      box.checked = n.selected;
      box.disabled = !!n.reason || !n.anchor || !!n.saved;
      box.setAttribute("aria-label", "选择第 " + n.page + " 页批注");
      box.onchange = () => {
        n.selected = box.checked;
        update();
      };
      const tag = el(head, "strong", n.category);
      tag.style.borderInlineStart = "4px solid " + colors[n.category];
      link(head, n.page);
      el(block, "blockquote", n.quote);
      const comment = el(block, "textarea");
      comment.rows = 3;
      comment.value = n.comment;
      comment.maxLength = 4000;
      comment.readOnly = !!n.saved;
      comment.setAttribute("aria-label", "编辑批注评论");
      comment.oninput = () => {
        n.comment = comment.value;
      };
      el(
        block,
        "div",
        n.saved ? "已写入" : n.reason ? "仅建议 · " + n.reason : n.selection ? "来自本机划选" : "原句已核对",
        "pl-meta",
      );
    }
    update();
  }
  async function task(fn: (signal: AbortSignal) => Promise<void>) {
    if (active || disposed || runtime.stopped) return;
    const c = (active = runtime.controller());
    try {
      current();
      refresh();
      await fn(c.signal);
    } catch (e) {
      message.textContent = c.signal.aborted ? "已停止，原有结果已保留。" : problem(e);
    } finally {
      active = undefined;
      runtime.release(c);
      if (!disposed) refresh();
    }
  }
  function start() {
    return task(async (signal) => {
      const p = profile();
      if (!p) throw new Notice("请先在更多菜单中配置模型。");
      const list = pages();
      const document = documentID(reader);
      const effort = state.effort;
      const validate = () => {
        current();
        if (documentID(reader) !== document) throw new Notice("PDF 已变化，请重新生成。");
        if (signal.aborted || JSON.stringify(p) !== JSON.stringify(profile()) || effort !== state.effort)
          throw new Notice("模型设置已变化，请重新生成。");
      };
      const confirm =
        "将 PDF 物理页 " +
        list[0] +
        "–" +
        list.at(-1) +
        " 的正文" +
        (p.vision === false ? "" : "和必要页图（最多 3 张）") +
        "发送到 " +
        p.name +
        "（" +
        p.baseURL +
        "），最多 " +
        Math.ceil(list.length / chunk) +
        " 次模型调用，可能计费。" +
        (data.sections.length || data.notes.length ? "成功后将替换本栏预览及编辑。" : "") +
        "继续？";
      if (!win?.confirm(confirm)) return;
      validate();
      const config = hydrate(p);
      if (effort?.trim()) config.effort = effort;
      const next = await generate(runtime, reader, config, mode, list, extra.value, signal, validate, (s) => {
        message.textContent = s;
      });
      validate();
      data = next;
      draw();
      form.open = false;
      message.textContent = "";
      root.scrollTop = 0;
    });
  }
  function save() {
    return task(async (signal) => {
      const selected = data.notes.filter((n) => n.selected && !n.saved && n.anchor && !n.reason);
      const group = item.library.libraryType === "group";
      if (
        !selected.length ||
        !win?.confirm(
          (group ? "这是群组文库，其他成员可能看到批注。" : "") +
            "向当前 PDF 新建 " +
            selected.length +
            " 条高亮和评论？已写入的内容请在 Zotero 中删除。",
        )
      )
        return;
      let count = 0,
        last = "";
      try {
        for (const n of selected) {
          if (signal.aborted) break;
          current();
          message.textContent = "正在写入 · " + count + " / " + selected.length;
          try {
            await writeNote(reader, key, n, signal, group);
            count++;
          } catch (e) {
            last = problem(e);
          }
        }
      } finally {
        draw();
        message.textContent =
          (signal.aborted ? "已停止 · " : "") + "已新建 " + count + " / " + selected.length + " 条。" + last;
      }
    });
  }
  function add(n: Suggestion) {
    if (active) throw new Notice("请先等待批注任务结束。");
    current();
    if (documentID(reader) !== n.document) throw new Notice("附件已变化。");
    return task(async (signal) => {
      const note = await previewNote(reader, n, signal);
      if (documentID(reader) !== n.document) throw new Notice("PDF 已变化，请重新划选。");
      current();
      if (signal.aborted) return;
      data.notes.unshift(note);
      draw();
      form.open = false;
      root.scrollTop = 0;
      message.textContent = "已添加划选预览，请核对后勾选。";
    });
  }
  return {
    root,
    refresh,
    add,
    dispose() {
      disposed = true;
      active?.abort();
    },
  };
}
