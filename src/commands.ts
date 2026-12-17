import { listeners, settings, writeSettings, type Prompt, Notice, problem } from "./config";
import type { Runtime } from "./runtime";
import { button, el, input, option, row, status } from "./ui";
export const builtins: Prompt[] = [
  ["总结本文", "概括研究问题、方法和主要结果，列出最重要的贡献和依据页码。"],
  ["解读当前页", "只解读当前页的核心观点、术语和图表，附原文依据。"],
  ["提炼关键数据", "用表格提取关键数字、单位、样本量、比较组和物理页码。"],
  ["分析研究局限", "分析研究局限，区分作者原述与推断。"],
  ["一句话总结", "用一句话说明本文试图解决的问题及最重要的结论。"],
  ["研究背景", "梳理研究动机、争论、已有工作和研究空白。"],
  ["拆解研究方法", "按样本、变量、实验设计、分析方法和可复现性拆解本文。"],
  ["分析创新点", "逐条梳理相对于已有研究的增量和依据。"],
  ["未来方向", "区分作者提出和你推测的未来研究方向。"],
  ["解读图表", "解释所附图表的坐标、单位、分组、变化趋势和注意事项。无法看清的部分请标明。"],
  ["检查统计方法", "检查统计假设、显著性、效应量、多重比较与稳健性。"],
  ["解释回归结果", "逐列解释回归系数、标准误、控制变量、固定效应和样本范围。"],
  ["解释术语", "从所选材料中提取术语，给出原文、中译、定义与应用实例。"],
  ["解释公式", "列出符号、假设、单位，再逐步解释推导与直观含义。"],
  ["通俗讲解", "用日常例子解释材料，指出类比的适用范围。"],
  ["梳理论证", "按前提、假设、证据、推理和结论梳理论证链。"],
  ["审稿人视角", "检查证据是否充分、潜在偏差、替代解释与逻辑漏洞，并列出建议补充的实验。"],
  ["分析研报", "梳理核心观点、关键假设、盈利预测和风险因素。保留数字、年份、单位和页码。"],
  [
    "整理阅读笔记",
    "结合当前会话和论文，按研究背景、核心问题、方法、主要发现、局限和待研究问题生成 Markdown 笔记。引用原句并附物理页码。",
  ],
  ["整理问答", "整理本次会话的主要问答，列出已解决和待核实的问题。"],
  ["提出研究问题", "列出值得研究的问题、可行的验证方法及所需资料。"],
].map(([name, text]) => ({ name, text }));
const pref = "extensions.paperlens.reading.v1";
export function readerPrefs() {
  let p: any;
  try {
    p = JSON.parse(Zotero.Prefs.get(pref, true) || "{}");
  } catch {}
  return {
    size: [12, 13, 14, 15, 16, 18, 20].includes(p?.size) ? Number(p.size) : 14,
    line: [1.45, 1.65, 1.85, 2].includes(p?.line) ? Number(p.line) : 1.65,
    compact: !!p?.compact,
    stars: (Array.isArray(p?.stars) ? p.stars : []).filter((s: unknown) => typeof s === "string") as string[],
  };
}
function savePrefs(p: ReturnType<typeof readerPrefs>) {
  Zotero.Prefs.set(pref, JSON.stringify(p), true);
  for (const f of listeners) f();
}
export function styleReader(node: HTMLElement) {
  const p = readerPrefs();
  node.style.setProperty("--pl-body", p.size + "px");
  node.style.setProperty("--pl-leading", String(p.line));
  node.classList.toggle("pl-compact", p.compact);
}
export function commands() {
  const p = readerPrefs();
  const all = [
    ...builtins.map((x) => ({ ...x, builtin: true })),
    ...(settings().prompts ?? []).map((x) => ({ ...x, builtin: false })),
  ];
  const rank = (x: (typeof all)[number]) => p.stars.indexOf((x.builtin ? "b:" : "u:") + x.name);
  return all
    .map((x) => ({ ...x, star: rank(x) >= 0 }))
    .sort((a, b) => Number(b.star) - Number(a.star) || rank(a) - rank(b));
}
export function expandPrompt(
  text: string,
  vars: Record<"selection" | "title" | "page" | "language", string>,
) {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(vars, key)) throw new Notice("不支持的变量 · " + key);
    const v = vars[key as keyof typeof vars];
    if (!v) throw new Notice(key === "selection" ? "请先将选文添加到侧栏。" : "缺少模板所需的材料 · " + key);
    return v;
  });
}
export function readingSettings(box: HTMLElement, runtime: Runtime) {
  const p = readerPrefs();
  el(box, "h3", "阅读排版");
  function pick(label: string, values: number[], key: "size" | "line") {
    const line = row(box);
    el(line, "span", label);
    const s = el(line, "select");
    s.setAttribute("aria-label", label);
    for (const n of values) option(s, n + (key === "size" ? " px" : ""), String(n));
    s.value = String(p[key]);
    s.onchange = () => {
      p[key] = Number(s.value);
      apply();
    };
  }
  pick("正文字号", [12, 13, 14, 15, 16, 18, 20], "size");
  pick("行距", [1.45, 1.65, 1.85, 2], "line");
  const label = el(box, "label", "", "pl-toggle");
  const compact = el(label, "input");
  compact.type = "checkbox";
  compact.checked = p.compact;
  label.append("紧凑间距");
  compact.onchange = () => {
    p.compact = compact.checked;
    apply();
  };
  const preview = el(
    box,
    "p",
    "阅读示例 · 本研究对 240 名参与者进行了为期八周的跟踪研究，观察睡眠与工作记忆之间的关系。",
  );
  function apply(save = true) {
    if (save) savePrefs({ ...p, stars: readerPrefs().stars });
    preview.style.cssText =
      "background:var(--pl-subtle);border-radius:6px;font-size:" +
      p.size +
      "px;line-height:" +
      p.line +
      ";padding:" +
      (p.compact ? 6 : 14) +
      "px";
  }
  apply(false);
  el(box, "h3", "本机历史");
  el(
    box,
    "p",
    "默认在 Zotero 配置目录保存完整问答和选文。临时会话、图片、草稿和临时思考不写入历史。文件未加密，不随 WebDAV 同步。",
    "pl-meta",
  );
  const clear = button(box, "清理全部对话历史", async () => {
    if (
      !box.ownerDocument.defaultView?.confirm(
        "清除所有文献的本机对话、临时会话和草稿？已保存的 Zotero 笔记将保留。此操作无法撤销。",
      )
    )
      return;
    clear.disabled = true;
    try {
      await runtime.sessions.clearAll();
      msg.textContent = "历史已清除。";
    } catch (e) {
      msg.textContent = problem(e);
    } finally {
      clear.disabled = false;
    }
  });
  const msg = status(box);
}
export function commandSettings(box: HTMLElement, guard: () => void, after: () => void) {
  el(box, "h3", "快捷指令");
  el(box, "p", "内置指令一键发送。自定义指令先填入输入框。收藏会优先出现在阅读首页。", "pl-meta");
  const form = el(box, "fieldset");
  const name = input(form, "指令名称");
  name.maxLength = 256;
  const text = el(form, "textarea");
  text.rows = 4;
  text.placeholder = "例如：结合 {{title}} 解读选文中的技术术语。";
  text.setAttribute("aria-label", "指令内容");
  el(form, "p", "可用变量  {{selection}}  {{title}}  {{page}}  {{language}}", "pl-meta");
  const list = (settings().prompts ?? []).slice();
  let index = -1,
    dirty = false;
  const msg = status(form);
  const actions = row(form);
  const submit = button(
    actions,
    "新增指令",
    () => {
      const n = name.value.trim(),
        v = text.value.trim();
      if (
        !n ||
        !v ||
        v.length > 65536 ||
        list.some((it, i) => i !== index && it.name === n) ||
        builtins.some((it) => it.name === n)
      ) {
        msg.textContent = "请填写不重复的名称和正文，正文最多 65536 字。";
        return;
      }
      try {
        expandPrompt(v, { title: "标题", page: "1", selection: "选文", language: "中文" });
      } catch (e) {
        msg.textContent = problem(e);
        return;
      }
      change((next) => {
        next[index < 0 ? next.length : index] = { name: n, text: v };
      });
    },
    "pl-primary",
  );
  const reset = () => {
    index = -1;
    name.value = text.value = "";
    dirty = false;
    msg.textContent = "";
    submit.textContent = "新增指令";
  };
  button(actions, "取消编辑", reset);
  name.oninput = text.oninput = () => {
    dirty = true;
  };
  const search = input(form, "搜索指令");
  const rows = el(form, "div", "", "pl-command-items");
  function change(fn: (next: Prompt[]) => void) {
    try {
      guard();
      const next = list.slice();
      fn(next);
      if (next.length > 256 || new TextEncoder().encode(JSON.stringify(next)).length > 900000)
        throw new Notice("指令数量或总长度超过上限。");
      writeSettings({ ...settings(), prompts: next });
      dirty = false;
      after();
    } catch (e) {
      msg.textContent = problem(e);
    }
  }
  const ok = () => !dirty || box.ownerDocument.defaultView?.confirm("放弃尚未保存的指令编辑？");
  function draw() {
    rows.replaceChildren();
    for (const [i, it] of [...list, ...builtins].entries()) {
      if (!(it.name + it.text).toLowerCase().includes(search.value.toLowerCase())) continue;
      const preset = i >= list.length;
      const line = row(rows);
      const key = (preset ? "b:" : "u:") + it.name;
      const p = readerPrefs(),
        star = p.stars.includes(key);
      button(line, star ? "★" : "☆", () => {
        p.stars = star ? p.stars.filter((s) => s !== key) : [key, ...p.stars];
        savePrefs(p);
        draw();
      }).title = "收藏 · " + it.name;
      const main = el(line, "span", it.name);
      main.title = it.text;
      main.style.flex = "1";
      function edit(copy: boolean) {
        if (!ok()) return;
        index = copy ? -1 : i;
        name.value = it.name + (copy ? " · 副本" : "");
        text.value = it.text;
        dirty = true;
        submit.textContent = copy ? "新增指令" : "保存修改";
        name.focus();
      }
      if (!preset) button(line, "编辑", () => edit(false));
      button(line, "复制", () => edit(true)).title = "复制为自定义指令";
      if (!preset) {
        for (const d of [-1, 1])
          button(line, d < 0 ? "上移" : "下移", () => {
            if (ok())
              change((a) => {
                [a[i], a[i + d]] = [a[i + d], a[i]];
              });
          }).disabled = !list[i + d];
        button(line, "删除", () => {
          if (ok() && box.ownerDocument.defaultView?.confirm("删除指令「" + it.name + "」？"))
            change((a) => a.splice(i, 1));
        });
      }
    }
  }
  search.oninput = draw;
  draw();
  button(form, "恢复默认指令", () => {
    if (box.ownerDocument.defaultView?.confirm("删除所有自定义指令并重置收藏？")) {
      try {
        guard();
        savePrefs({ ...readerPrefs(), stars: [] });
        change((a) => a.splice(0));
      } catch (e) {
        msg.textContent = problem(e);
      }
    }
  });
  return { form, dirty: () => dirty };
}
