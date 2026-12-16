import { Notice, choose, openSettings, problem } from "./config";
import { check } from "./ai/transport";
import { translation } from "./library";
import {
  candidates,
  current,
  defaultSource,
  localMaterial,
  material,
  maxMaterial,
  publicAbstract,
  publicQuery,
  targets,
  type Material,
  type Reference,
} from "./materials";
import {
  comparisonMarkdown,
  dimensions,
  generateWork,
  names,
  saveReviewed,
  tagValues,
  type Edit,
  type Result,
  type Work,
} from "./research";
import type { Runtime } from "./runtime";
import { button, el, input, option, overlay, row, status } from "./ui";
import { copyText } from "./readingView";
import { external } from "./markdown";

type Entry = {
  ref: Reference;
  message: HTMLElement;
  result: HTMLElement;
  basis: HTMLElement;
  sourceEditor: HTMLDetailsElement;
  source?: Material;
  answer?: Result;
  tags: { tag: string; checked: boolean }[];
  existing: string[];
  destination: "extra" | "abstractNote" | "";
  saved: boolean;
  error?: string;
};
const panels = new WeakMap<Runtime, HTMLElement>();
const windows = new WeakMap<Document, () => void>();
export const closeResearch = (doc: Document) => windows.get(doc)?.();
const label = (ref: Reference) => (ref.info.title || "无题名") + " · " + (ref.info.year || "年份未知");
export function research(runtime: Runtime, doc: Document, items: PaperItem[], mode: Work) {
  if (runtime.stopped) return;
  const previous = panels.get(runtime);
  if (previous) {
    previous.ownerDocument.defaultView?.focus?.();
    previous.focus();
    return;
  }
  const { refs, skipped } = targets(items);
  const { outer, box } = overlay(doc, names[mode]);
  outer.classList.add("pl-research", "pl-research-" + mode);
  el(outer, "style", styles);
  const win = doc.defaultView;
  box.tabIndex = -1;
  const top = row(box);
  top.classList.add("pl-work-head");
  const selected = choose("chat");
  const lifetime = runtime.controller();
  let running: AbortController | undefined;
  const close = () => lifetime.abort();
  panels.set(runtime, box);
  windows.set(doc, close);
  lifetime.signal.addEventListener(
    "abort",
    () => {
      running?.abort();
      panels.delete(runtime);
      windows.delete(doc);
      win?.removeEventListener("unload", close);
      outer.remove();
      runtime.release(lifetime);
    },
    { once: true },
  );
  win?.addEventListener("unload", close, { once: true });
  const compare = mode === "compare",
    tags = mode === "tags";
  const valid = compare ? refs.length >= 2 && refs.length <= 6 : refs.length >= 1 && refs.length <= 30;
  el(
    top,
    "div",
    refs.length +
      " 篇" +
      (skipped ? " · 跳过 " + skipped + " 条不支持的记录" : "") +
      (selected ? " · " + selected.name + "（" + selected.baseURL + "）" : " · 尚未配置问答模型"),
    "pl-meta",
  );
  if (!selected) button(top, "模型设置", openSettings);
  button(top, "关闭", close);
  if (!valid) {
    el(
      box,
      "p",
      compare
        ? "请选择 2–6 篇不同的文献或独立 PDF。"
        : "请一次选择 1–30 篇文献或独立 PDF。子附件按父条目去重。",
    );
    box.focus();
    return;
  }
  el(
    box,
    "div",
    "生成时逐篇发送题名与下列材料，每篇最多 1 次模型调用，最多 2 篇同时进行，可能计费。" +
      (compare
        ? "对比仅展示，可复制表格。"
        : tags
          ? "写入仅追加选中标签，保留原标签。"
          : "请审阅后选择写入位置，摘要会注明【AI 生成】。"),
    "pl-meta",
  );
  const content = el(box, "div", "", "pl-work-scroll");
  const comparison = el(content, "div", "", "pl-comparison");
  const entries: Entry[] = [];
  const controls = row(box);
  controls.classList.add("pl-work-controls");
  const info = status(controls);
  const start = button(controls, "生成预览", () => void run(entries.filter(pending)), "pl-primary");
  const write = button(controls, "写入所选", () => void save(entries.filter(ready)), "pl-primary");
  const stop = button(controls, "停止", () => running?.abort());
  const copy = button(controls, "复制 Markdown 表格", () => copyText(comparisonMarkdown(tableRows()), info));
  const pending = (e: Entry) => !e.saved && !e.answer && (!tags || !e.tags.length);
  function editable(e: Entry) {
    return (
      !e.saved &&
      !compare &&
      e.ref.writable &&
      ["group", "user"].includes(e.ref.info.type) &&
      (tags || e.ref.info.regular)
    );
  }
  function ready(e: Entry) {
    return (
      editable(e) &&
      (tags ? e.tags.some((t) => t.checked && t.tag.trim()) : !!e.answer?.summary?.trim() && !!e.destination)
    );
  }
  function tableRows() {
    return entries.map((e) => [
      label(e.ref),
      ...(e.answer?.comparison ?? [e.error || "待补充或生成", "—", "—", "—", "—"]),
      e.answer?.material.label || e.source?.label || defaultSource(e.ref),
    ]);
  }
  function table() {
    if (!compare) return;
    comparison.replaceChildren();
    if (!entries.some((e) => e.answer?.comparison)) return;
    const t = el(comparison, "table");
    const head = el(el(t, "thead"), "tr");
    for (const k of dimensions) el(head, "th", k);
    const body = el(t, "tbody");
    for (const values of tableRows()) {
      const tr = el(body, "tr");
      for (const v of values) el(tr, "td", v);
    }
  }
  function update() {
    const count = entries.filter(ready).length;
    content.inert = !!running;
    stop.hidden = !running;
    start.hidden = !!running || !selected || !entries.some(pending);
    start.textContent = entries.some((e) => e.error && pending(e)) ? "重试失败及剩余项" : "生成预览";
    write.hidden = !!running || compare || !count;
    write.textContent = (tags ? "追加所选标签" : "写入已审阅摘要") + "（" + count + " 篇）";
    copy.hidden = !compare || !!running || !entries.some((e) => e.answer?.comparison);
  }
  async function task(fn: (signal: AbortSignal) => Promise<void>) {
    if (running || lifetime.signal.aborted) return;
    const c = (running = runtime.controller());
    info.textContent = "";
    update();
    try {
      await fn(c.signal);
    } catch (e) {
      if (!c.signal.aborted) info.textContent = problem(e);
    } finally {
      if (c.signal.aborted) info.textContent = "已停止，已提交的内容保留。";
      runtime.release(c);
      running = undefined;
      if (!lifetime.signal.aborted) {
        update();
        table();
      }
    }
  }
  function feedback(e: Entry, text: string, error = false) {
    e.message.textContent = text;
    e.message.classList.toggle("pl-error", error);
    e.error = error ? text : undefined;
  }
  function displaySource(e: Entry) {
    e.basis.replaceChildren();
    const m = e.answer?.material ?? e.source;
    const name =
      m?.label ?? (tags && defaultSource(e.ref) === "缺少材料" ? "仅题名推断" : defaultSource(e.ref));
    el(e.basis, "span", "依据 · " + name);
    if (m?.url) external(e.basis, "核查 DOI", m.url);
    if (m?.text) {
      const d = el(e.basis, "details");
      el(d, "summary", "查看材料");
      el(d, "div", m.text, "pl-source-text");
    }
  }
  function replace(e: Entry, value?: Material) {
    if ((e.answer || e.tags.length) && !win?.confirm("更换材料将清除此篇的预览和编辑，继续？")) return;
    e.destination = "";
    e.answer = undefined;
    e.tags = [];
    e.source = value;
    e.sourceEditor.open = false;
    feedback(e, "已选择材料，点击生成预览。");
    displaySource(e);
    draw(e);
    table();
    update();
  }
  function sourceActions(e: Entry) {
    const d = e.sourceEditor;
    el(d, "summary", "选择材料或粘贴原文");
    const area = el(d, "textarea");
    area.placeholder = "粘贴摘要、正文节选或 OCR 文字，最多 12000 字";
    area.maxLength = maxMaterial;
    area.setAttribute("aria-label", "粘贴材料");
    const buttons = row(d);
    const matches = el(d, "div", "", "pl-candidates");
    button(buttons, "使用粘贴内容", () => {
      try {
        if (!running) replace(e, material(area.value, "手动粘贴"));
      } catch (err) {
        feedback(e, problem(err), true);
      }
    });
    if (defaultSource(e.ref) !== "缺少材料")
      button(buttons, "恢复默认材料", () => {
        if (!running) replace(e);
      });
    if (tags && e.ref.info.title)
      button(buttons, "仅用题名", () => {
        if (!running) replace(e, { text: "", label: "仅题名推断" });
      });
    const load = (name: string, fn: (signal: AbortSignal) => Promise<void>) =>
      task(async (signal) => {
        feedback(e, name + "…");
        try {
          await fn(signal);
        } catch (err) {
          feedback(e, signal.aborted ? "已停止。" : problem(err), true);
        }
      });
    if (e.ref.pdfs.length && e.ref.info.abstract.trim())
      button(
        buttons,
        "改用本机 PDF",
        () =>
          void load("正在取文", async (signal) => {
            const m = await localMaterial(e.ref, e.ref, signal, true);
            check(signal);
            replace(e, m);
          }),
      );
    button(
      buttons,
      "查找同库候选",
      () =>
        void load("正在本机匹配", async (signal) => {
          matches.replaceChildren();
          const refs = await candidates(e.ref, signal);
          check(signal);
          feedback(
            e,
            refs.length
              ? "请核对候选，选择后才会读取材料。"
              : "未找到可靠同库来源，请粘贴材料或查询公开摘要。",
            !refs.length,
          );
          for (const ref of refs) {
            const line = el(matches, "div");
            el(
              line,
              "div",
              label(ref) +
                " · " +
                (ref.info.doi || "无 DOI") +
                " · " +
                (ref.pdfs.length ? "原摘要或 PDF 附件" : "原摘要待核对") +
                " · " +
                ref.info.identity.key,
            );
            button(
              line,
              "使用此来源",
              () =>
                void load("正在读取候选", async (sig) => {
                  const m = await localMaterial(e.ref, ref, sig);
                  check(sig);
                  replace(e, m);
                }),
            );
          }
        }),
    );
    button(
      buttons,
      "查公开摘要",
      () =>
        void load("核对公开标识", async (signal) => {
          const query = publicQuery(e.ref);
          if (
            !win?.confirm(
              "将仅向 Crossref 发送以下" +
                (e.ref.info.doi ? " DOI" : "公开题名") +
                "，不会发送附件、笔记、粘贴材料或密钥。确认公开查询？\n" +
                query,
            )
          ) {
            feedback(e, "已取消公开查询。");
            return;
          }
          const m = await publicAbstract(e.ref, signal);
          check(signal);
          matches.replaceChildren();
          feedback(e, "已匹配公开摘要，请核对后选择。");
          el(matches, "div", m.label);
          external(matches, "核查 DOI", m.url!);
          el(matches, "div", m.text, "pl-source-text");
          button(matches, "使用公开摘要", () => replace(e, m));
        }),
    );
  }

  function tagEditor(e: Entry) {
    const options = row(e.result);
    if (e.existing.length) el(e.result, "div", "已有 · " + e.existing.join("、"), "pl-meta");
    const list = el(e.result, "div", "", "pl-tag-list");
    const all = button(options, "全选", () => {
      const checked = !e.tags.every((t) => t.checked);
      for (const t of e.tags) t.checked = checked;
      draw(e);
      update();
    });
    function sync() {
      all.hidden = !e.tags.length;
      all.textContent = e.tags.every((t) => t.checked) ? "取消全选" : "全选";
      update();
    }
    const custom = input(options, "自填标签");
    function add() {
      try {
        const values = tagValues([custom.value], [...e.existing, ...e.tags.map((t) => t.tag)]);
        if (!values.length) throw new Notice("标签为空或已存在。");
        e.tags.push({ tag: values[0], checked: true });
        feedback(e, "自填标签只在确认后追加。");
        draw(e);
        update();
      } catch (err) {
        feedback(e, problem(err), true);
      }
    }
    button(options, "添加", add);
    custom.onkeydown = (ev) => {
      if (ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        add();
      }
    };
    e.tags.forEach((t, i) => {
      const line = row(list);
      const box = el(line, "input");
      box.type = "checkbox";
      box.checked = t.checked;
      box.setAttribute("aria-label", "选择标签 " + (i + 1));
      box.onchange = () => {
        t.checked = box.checked;
        sync();
      };
      const field = input(line, "编辑标签 " + (i + 1), t.tag);
      field.maxLength = 60;
      field.oninput = () => {
        t.tag = field.value;
        sync();
      };
      button(line, "移除", () => {
        e.tags.splice(i, 1);
        draw(e);
        update();
      });
    });
    sync();
  }
  function draw(e: Entry) {
    e.result.replaceChildren();
    if (e.saved) {
      if (e.answer?.summary) el(e.result, "div", "【AI 生成】" + e.answer.summary, "pl-text");
      if (tags)
        el(
          e.result,
          "div",
          "已核对 · " +
            e.tags
              .filter((t) => t.checked)
              .map((t) => t.tag)
              .join("、"),
          "pl-meta",
        );
      return;
    }
    const answer = e.answer;
    if (answer) el(e.result, "div", answer.usage, "pl-meta");
    if (tags) tagEditor(e);
    if (answer?.summary) {
      const editor = el(e.result, "textarea");
      editor.rows = 5;
      editor.value = answer.summary;
      editor.maxLength = 2000;
      editor.setAttribute("aria-label", "审阅中文摘要");
      editor.oninput = () => {
        answer.summary = editor.value;
        update();
      };
      const buttons = row(e.result);
      button(buttons, "复制摘要", () => copyText(editor.value, e.message));
      if (editable(e)) {
        const dest = el(buttons, "select");
        dest.setAttribute("aria-label", "摘要写入位置");
        option(dest, "仅预览，不写入", "");
        if (!translation(e.ref.extra, "abstractNote")) option(dest, "纸镜中文摘要 · Extra", "extra");
        if (!e.ref.info.abstract.trim()) option(dest, "填入空的 Zotero 摘要", "abstractNote");
        dest.value = e.destination;
        dest.onchange = () => {
          e.destination = dest.value as Entry["destination"];
          update();
        };
        if (dest.options.length === 1) el(e.result, "div", "已有原摘要及中文摘要，仅可复制。", "pl-meta");
      }
    }
    const tools = row(e.result);
    if (selected)
      button(tools, answer ? "重新生成" : "仅生成此篇", () => {
        if ((answer || e.tags.length) && !win?.confirm("重新生成将替换此篇的编辑，继续？")) return;
        void run([e]);
      });
    if (editable(e) && (tags || answer))
      button(tools, tags ? "追加本篇标签" : "写入本篇", () => {
        if (ready(e)) void save([e]);
        else feedback(e, "请先勾选标签或选择摘要写入位置。", true);
      });
  }
  function run(queue: Entry[]) {
    if (!selected || !queue.length) return;
    return task(async (signal) => {
      let done = 0,
        success = 0,
        next = 0;
      async function worker() {
        while (!signal.aborted && next < queue.length) {
          const e = queue[next++];
          feedback(e, "正在读取材料和生成…");
          try {
            const answer = await generateWork(runtime, mode, e.ref, selected!, signal, e.source);
            check(signal);
            const recommended = tagValues(answer.tags ?? [], e.existing);
            e.destination = "";
            e.answer = answer;
            e.tags = recommended.map((tag) => ({ tag, checked: true }));
            feedback(
              e,
              tags && !recommended.length ? "推荐标签已存在，可自行添加。" : "已生成 · 请核对依据与结果",
            );
            e.sourceEditor.open = false;
            success++;
            displaySource(e);
            draw(e);
          } catch (err) {
            feedback(e, signal.aborted ? "已停止。" : problem(err), true);
            if (!signal.aborted) e.sourceEditor.open = true;
          }
          info.textContent = "完成 " + ++done + " / " + queue.length + " · 已生成 " + success;
        }
      }
      await Promise.all(Array.from({ length: Math.min(2, queue.length) }, worker));
      if (!success && !signal.aborted) info.textContent = "请按逐篇提示补充材料或重试。";
      else if (success < done && !signal.aborted)
        info.textContent = "已生成 " + success + " 篇 · " + (done - success) + " 篇需处理";
      if (compare && success) content.scrollTop = 0;
    });
  }
  function save(queue: Entry[]) {
    const group = queue.some((e) => e.ref.info.type === "group");
    if (
      !queue.length ||
      !win?.confirm(
        (group ? "包含群组文库，其他成员可能看到写入内容。\n" : "") +
          "确认" +
          (tags
            ? "为 " + queue.length + " 篇追加选中标签"
            : "写入 " +
              queue.length +
              " 篇 AI 生成摘要，其中填入原生空摘要 " +
              queue.filter((e) => e.destination === "abstractNote").length +
              " 篇") +
          "？已提交的写入不会因停止而撤销。",
      )
    )
      return;
    return task(async (signal) => {
      let count = 0;
      for (const e of queue) {
        if (signal.aborted) break;
        const edit: Edit = tags
          ? { kind: "tags", values: e.tags.filter((t) => t.checked).map((t) => t.tag) }
          : { kind: e.destination as "extra" | "abstractNote", value: e.answer!.summary! };
        try {
          const result = await saveReviewed(e.ref, e.answer?.material, edit, group, signal);
          e.saved = true;
          e.sourceEditor.hidden = true;
          draw(e);
          feedback(e, result);
          count++;
        } catch (err) {
          feedback(e, problem(err), true);
        }
      }
      info.textContent = "已写入 " + count + " 篇" + (count < queue.length ? "，请查看逐篇提示。" : "");
    });
  }
  for (const ref of refs) {
    const card = el(content, "article", "", "pl-work-item");
    el(card, "strong", label(ref) + (ref.info.type === "group" ? " · 群组" : ""));
    if (ref.info.doi) el(card, "div", ref.info.doi, "pl-meta");
    const basis = el(card, "div", "", "pl-meta pl-basis");
    const sourceEditor = el(card, "details");
    const message = status(card);
    const result = el(card, "div", "", "pl-work-result");
    let existing: string[] = [];
    if (tags)
      try {
        existing =
          current(ref)
            .getTags?.()
            .map((t) => t.tag) ?? [];
      } catch {
        /* guarded again at commit */
      }
    const e: Entry = {
      ref,
      basis,
      sourceEditor,
      message,
      result,
      saved: false,
      tags: [],
      existing,
      destination: "",
    };
    entries.push(e);
    displaySource(e);
    sourceActions(e);
    if (!compare && !editable(e))
      el(
        card,
        "div",
        !tags && !ref.info.regular ? "独立 PDF 无摘要字段，支持生成后复制。" : "条目只读，仅可预览。",
        "pl-meta",
      );
    if (defaultSource(ref) === "缺少材料" && !tags) {
      sourceEditor.open = true;
      feedback(e, "没有原摘要或本机 PDF，先补充材料。");
    }
    draw(e);
  }
  table();
  update();
  box.focus();
  box.onkeydown = (e) => {
    if (e.key === "Escape" && !e.isComposing) {
      e.stopPropagation();
      if (running) running.abort();
      else close();
    }
  };
}
const styles = `
.pl-root.pl-research .pl-box{display:flex;flex-direction:column;gap:8px;width:min(720px,95vw);max-height:92vh;padding:16px 18px;border:1px solid var(--pl-border);border-radius:13px;overflow:auto;outline:none;user-select:text;color-scheme:light dark}
.pl-root.pl-research.pl-research-compare .pl-box{width:min(1080px,96vw)}
.pl-research .pl-box>strong{font-size:16px}
.pl-research .pl-box>*{flex:none;min-width:0}
.pl-research .pl-box .pl-work-scroll{flex:1 1 auto;min-height:min(24vh,120px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.pl-research .pl-work-item{padding:12px 4px;border-top:1px solid var(--pl-border);overflow-wrap:anywhere}
.pl-research .pl-box .pl-row {gap:6px}
.pl-research .pl-work-head .pl-meta,.pl-research .pl-work-controls .pl-meta{flex:1 1 140px}
.pl-research .pl-work-controls{padding-top:9px;border-top:1px solid var(--pl-border)}
.pl-research .pl-box .pl-meta{font-size:12px;line-height:1.55;margin-block:4px}
.pl-research .pl-box .pl-error{color:var(--pl-danger)}
.pl-research .pl-box button{height:auto!important;max-height:none!important;min-height:28px!important;white-space:normal!important;line-height:1.45!important;padding:4px 9px!important;border-radius:7px;font-size:12px}
.pl-research .pl-box :is(input,select,textarea){background:Canvas;color:CanvasText;font-size:13px}
.pl-research .pl-box textarea{padding:8px;line-height:1.6;margin-block:7px;resize:vertical}
.pl-research .pl-box input[type=checkbox]{appearance:auto!important;width:16px;height:16px;accent-color:#2863d6}
.pl-research .pl-box details{margin:6px 0;padding:4px 0;border:0}
.pl-research .pl-box summary{color:var(--pl-accent);font-size:12px}
.pl-research .pl-source-text{max-height:10em;overflow:auto;padding:8px;background:var(--pl-subtle)}
.pl-research .pl-candidates>div{padding-block:5px}
.pl-research .pl-tag-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:0 12px}
.pl-research .pl-comparison{overflow:auto;max-height:46vh;scrollbar-width:thin}
.pl-research .pl-comparison table{border-collapse:collapse;width:100%;font-size:12px;line-height:1.6;table-layout:fixed;min-width:870px}
.pl-research .pl-comparison :is(td,th){border:1px solid var(--pl-border);padding:8px;vertical-align:top;text-align:start;white-space:normal;overflow-wrap:anywhere}
.pl-research .pl-comparison th {position:sticky;top:0;background:Canvas;color:var(--pl-accent)}
@media(max-height:480px){.pl-root.pl-research .pl-box{display:block}}
`;
