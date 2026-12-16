import { button, el, input } from "./ui";

const tabs = [
  ["models", "模型连接"],
  ["tasks", "任务分配"],
  ["usage", "用量与价格"],
  ["dav", "WebDAV"],
] as const;
export type Pane = (typeof tabs)[number][0];

export function navigation(parent: HTMLElement, onSelect: (page: Pane) => void) {
  const bar = el(parent, "div", "", "pl-tabs");
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "纸镜设置");
  const panels = {} as Record<Pane, HTMLDivElement>;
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
  const eye = button(parent, "", () => reveal(field.type === "password"), "pl-eye");
  const svg = "http://www.w3.org/2000/svg";
  const icon = parent.ownerDocument.createElementNS(svg, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "18");
  icon.setAttribute("height", "18");
  icon.setAttribute("aria-hidden", "true");
  const path = parent.ownerDocument.createElementNS(svg, "path");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.7");
  path.setAttribute("fill", "none");
  icon.append(path);
  eye.append(icon);
  function reveal(show: boolean) {
    field.type = show ? "text" : "password";
    eye.title = show ? "隐藏 API Key" : "显示 API Key";
    eye.setAttribute("aria-label", eye.title);
    path.setAttribute(
      "d",
      "M2 12Q12 -3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" + (show ? " M3 3L21 21" : ""),
    );
  }
  reveal(false);
  return { field, conceal: () => reveal(false) };
}
