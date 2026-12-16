import type { Runtime } from "./runtime";
import { button, el, imeGuard, input, row, status } from "./ui";

type Model = Awaited<ReturnType<Runtime["models"]>>[number];

function capabilities(item: Model) {
  const parts: string[] = [];
  if (item.vision !== undefined) parts.push(item.vision ? "图片" : "无图片");
  if (item.tools !== undefined) parts.push(item.tools ? "工具" : "无工具");
  if (item.efforts?.length) parts.push("Effort");
  if (item.contextWindow) parts.push(item.contextWindow + " tokens");
  return parts.join(" · ");
}

// Keep keyboard focus on the editable ID. HTML datalist popups are unreliable
// in the preferences XUL document, so the results live in the document itself.
export function modelPicker(
  parent: HTMLElement,
  initial: string,
  load: () => void,
  change: (item?: Model) => void,
) {
  const line = row(parent);
  const field = input(line, "输入模型 ID 或搜索名称", initial);
  field.id = "pl-model-id";
  field.setAttribute("aria-label", "模型 ID");
  field.setAttribute("role", "combobox");
  field.setAttribute("aria-autocomplete", "list");
  field.autocomplete = "off";
  field.spellcheck = false;
  button(line, "获取模型", load);
  const note = status(parent);
  note.id = "pl-model-status";
  field.setAttribute("aria-describedby", note.id);
  const results = el(parent, "div", "", "pl-results");
  results.id = "pl-model-options";
  field.setAttribute("aria-controls", results.id);
  results.setAttribute("role", "listbox");
  results.setAttribute("aria-label", "服务端模型列表");
  let items: Model[] = [];
  let matches: Model[] = [];
  let cursor = -1;

  function close() {
    cursor = -1;
    results.hidden = true;
    field.setAttribute("aria-expanded", "false");
    field.removeAttribute("aria-activedescendant");
  }
  function reset() {
    close();
    items = matches = [];
    results.replaceChildren();
    note.textContent = "";
    note.classList.remove("pl-error");
  }
  function select(item: Model) {
    field.value = item.id;
    close();
    change(item);
    note.textContent = "已选择 " + item.id + (capabilities(item) ? " · " + capabilities(item) : "");
    field.focus();
  }
  function render(query: string) {
    close();
    results.replaceChildren();
    if (!items.length) return;
    const term = query.trim().toLowerCase();
    matches = items.filter(
      (item) => item.id.toLowerCase().includes(term) || item.name?.toLowerCase().includes(term),
    );
    note.textContent =
      "已加载 " +
      items.length +
      " 个模型" +
      (!term
        ? " · 输入 ID 或名称筛选"
        : matches.length
          ? " · 匹配 " + matches.length + " 个"
          : " · 无匹配，可直接手填 ID");
    if (!matches.length) return;
    matches.forEach((item, index) => {
      const choice = button(results, "", () => select(item), "pl-choice");
      choice.id = results.id + "-" + index;
      choice.setAttribute("role", "option");
      choice.setAttribute("aria-selected", "false");
      choice.tabIndex = -1;
      const title = item.name && item.name !== item.id ? item.id + " · " + item.name : item.id;
      choice.title = title;
      el(choice, "span", title);
      const info = capabilities(item);
      if (info) el(choice, "span", info, "pl-meta");
    });
    results.hidden = false;
    results.scrollTop = 0;
    field.setAttribute("aria-expanded", "true");
  }

  field.oninput = () => {
    const id = field.value.trim();
    change(items.find((item) => item.id === id));
    render(id);
  };
  imeGuard(field, (event) => {
    if (event.key === "Escape" && !results.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && !results.hidden && cursor >= 0) {
      event.preventDefault();
      select(matches[cursor]);
    } else if (items.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      if (results.hidden) render("");
      results.children[cursor]?.setAttribute("aria-selected", "false");
      const step = event.key === "ArrowDown" ? 1 : -1;
      cursor = ((cursor < 0 && step < 0 ? 0 : cursor) + step + matches.length) % matches.length;
      const target = results.children[cursor] as HTMLElement;
      target.setAttribute("aria-selected", "true");
      field.setAttribute("aria-activedescendant", target.id);
      target.scrollIntoView?.({ block: "nearest" });
    }
  });
  reset();
  return {
    field,
    note,
    reset,
    populate(data: Model[]) {
      reset();
      items = data;
      if (!items.length) {
        note.textContent = "服务未返回模型，可直接手填 ID。";
        return;
      }
      const value = field.value.trim();
      const current = items.find((item) => item.id === value);
      render(current || value === initial ? "" : value);
      return current;
    },
  };
}
