import { button, el, input } from "./ui";

const tabs = [
  ["models", "模型连接"],
  ["tasks", "任务分配"],
  ["reading", "阅读与历史"],
  ["commands", "快捷指令"],
  ["search", "联网搜索"],
  ["usage", "用量与价格"],
  ["dav", "WebDAV"],
] as const;
export type Pane = (typeof tabs)[number][0];

export function navigation(parent: HTMLElement, onSelect: (page: Pane) => void) {
  const bar = el(parent, "div", "", "pl-tabs");
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "纸镜设置");
  const panels = {} as Record<Pane, HTMLDivElement>;
  const select = el(parent, "select", "", "pl-nav-picker");
  select.setAttribute("aria-label", "设置分类");
  for (const [key, title] of tabs) el(select, "option", title).value = key;
  select.onchange = () => show(select.value as Pane);
  const buttons = tabs.map(([key, title], index) => {
    const tab = button(bar, title, () => show(key));
    tab.id = "pl-tab-" + key;
    tab.setAttribute("role", "tab");
    const panel = (panels[key] = el(parent, "div", "", "pl-panel"));
    panel.id = "pl-panel-" + key;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    tab.setAttribute("aria-controls", panel.id);
    tab.onkeydown = (event) => {
      const target = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowUp: (index + tabs.length - 1) % tabs.length,
        ArrowDown: (index + 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      show(tabs[target][0]);
      buttons[target].focus();
    };
    return tab;
  });
  function show(page: Pane) {
    tabs.forEach(([key], i) => {
      const current = key === page;
      panels[key].hidden = !current;
      buttons[i].tabIndex = current ? 0 : -1;
      buttons[i].setAttribute("aria-selected", String(current));
    });
    select.value = page;
    onSelect(page);
  }
  return { panels, show };
}

export function field(parent: HTMLElement, title: string, id: string) {
  const label = el(parent, "label", title);
  label.htmlFor = id;
  return el(parent, "div");
}

export function toggle(parent: HTMLElement, label: string, enabled = true) {
  const wrapper = el(parent, "label", "", "pl-toggle");
  const control = input(wrapper, label, "", "checkbox");
  control.checked = enabled;
  wrapper.append(label);
  return control;
}

export function password(parent: HTMLElement) {
  const field = input(parent, "只保存在本机凭据存储", "", "password");
  field.id = "pl-api-key";
  field.setAttribute("aria-label", "API Key");
  field.autocomplete = "off";
  field.spellcheck = false;
  return field;
}
