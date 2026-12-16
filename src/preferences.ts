import { address, hydrate, Notice, problem, removeProfile, saveProfile, settings, type Task } from "./config";
import type { Price, Profile } from "./ai/index";
import type { Runtime } from "./runtime";
import { button, el, input, option, root, row, status } from "./ui";
import { describe } from "./usage";
import { davPanel } from "./davPanel";

function sample(doc: Document) {
  const canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas") as HTMLCanvasElement;
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "blue";
  ctx.fillRect(0, 0, 128, 128);
  return canvas.toDataURL();
}
export function preferences(host: HTMLElement, runtime: Runtime, selected?: string, result = "") {
  host.replaceChildren();
  const container = root(host);
  container.style.maxWidth = "680px";
  const { profiles, tasks } = settings();
  const saved = selected === undefined ? profiles[0] : profiles.find((p) => p.id === selected);
  const id = saved?.id ?? Zotero.Utilities.randomString(16);
  const form = el(container, "fieldset");
  form.style.cssText = "border:none;padding:0;min-width:0;margin:0";
  const refresh = (next?: string, note = "") => preferences(host, runtime, next, note);
  const signature = JSON.stringify({ profiles, tasks });
  const head = row(form);
  if (profiles.length) {
    const pick = el(head, "select");
    pick.setAttribute("aria-label", "模型配置");
    for (const p of profiles) option(pick, p.name, p.id);
    if (!saved) option(pick, "新配置", "");
    pick.value = saved?.id ?? "";
    pick.onchange = () => refresh(pick.value);
    button(head, "新增", () => refresh(""));
    if (saved) {
      const remove = button(head, "删除", () => {
        if (remove.textContent === "删除") {
          remove.textContent = "确认删除配置和密钥";
          return;
        }
        try {
          removeProfile(id);
          refresh();
        } catch (e) {
          note.textContent = problem(e);
        }
      });
    }
  }
  const basic = el(form, "div", "", "pl-form");
  el(basic, "span", "API 地址");
  const url = input(basic, "HTTPS 基础地址", saved?.baseURL ?? "https://api.openai.com/v1");
  el(basic, "span", "API Key");
  const keyRow = row(basic);
  const secret = input(keyRow, saved ? "留空沿用当前地址的本机凭据" : "只保存在本机凭据存储", "", "password");
  secret.autocomplete = "off";
  const eye = button(keyRow, "显示", () => {
    secret.type = secret.type === "password" ? "text" : "password";
    eye.textContent = secret.type === "password" ? "显示" : "隐藏";
  });
  el(basic, "span", "模型名");
  const modelRow = row(basic);
  const model = input(modelRow, "输入模型 ID 或获取列表", saved?.model);
  button(modelRow, "获取模型", () =>
    run(async (signal) => {
      const data = await runtime.models(read(true), signal);
      available.replaceChildren();
      option(available, "选择模型（" + data.length + "）", "");
      for (const item of data) option(available, item.id, item.id);
      available.hidden = false;
      available.onchange = () => {
        if (!available.value) return;
        model.value = available.value;
        displayPrice(data.find((item) => item.id === model.value)?.price);
      };
      return "也可直接填写模型 ID。";
    }),
  );
  const available = el(form, "select");
  available.hidden = true;
  available.setAttribute("aria-label", "服务端模型列表");
  const advanced = el(form, "details");
  el(advanced, "summary", "配置名称、能力、任务分工与单价");
  const fields = el(advanced, "div", "", "pl-form");
  el(fields, "span", "配置名称");
  const name = input(fields, "默认使用模型名", saved?.name);
  el(fields, "span", "能力");
  const switches = row(fields);
  function toggle(label: string, enabled = true) {
    const wrapper = el(switches, "label");
    const check = input(wrapper, label, "", "checkbox");
    check.checked = enabled;
    wrapper.append(label);
    return check;
  }
  const vision = toggle("图片", saved?.vision),
    tools = toggle("工具", saved?.tools);
  const effortEnabled = toggle("Effort", saved?.effortEnabled);
  const clear = toggle("清除旧密钥", false);
  el(fields, "span", "Effort");
  const effort = input(fields, "留空跟随模型，可手填已支持档位", saved?.effort);
  effort.disabled = !effortEnabled.checked;
  effortEnabled.onchange = () => {
    effort.disabled = !effortEnabled.checked;
  };
  const assignment: Partial<Record<Task, HTMLSelectElement>> = {};
  for (const [task, title] of [
    ["translate", "翻译"],
    ["chat", "问答"],
    ["image", "看图"],
  ] as const) {
    el(fields, "span", title);
    const select = el(fields, "select");
    select.setAttribute("aria-label", title);
    option(select, "主配置（列表首项）", "");
    for (const p of profiles) option(select, p.name, p.id);
    if (!saved) option(select, "当前新配置", id);
    select.value = tasks[task] ?? "";
    assignment[task] = select;
  }
  el(fields, "span", "USD / 百万 Token");
  const prices = row(fields);
  const rates = ["输入", "输出", "缓存"].map((key) => input(prices, key));
  const source = status(advanced);
  el(advanced, "div", "估算不含可能单列的图片费、分层价和请求费，以服务端账单为准。", "pl-meta");
  let current: Price | undefined;
  function displayPrice(price?: Price) {
    current = price;
    const nums = [price?.input, price?.output, price?.cached];
    rates.forEach((control, i) => {
      control.value = nums[i]?.toString() ?? "";
    });
    source.textContent = price
      ? price.source + (price.updatedAt ? " · " + new Date(price.updatedAt).toLocaleString() : "")
      : "暂无单价。保存时自动查询，也可以手动输入。";
  }
  displayPrice(saved?.price);
  rates.forEach((control) => {
    control.oninput = () => {
      current = undefined;
      source.textContent = "手动覆盖 · 缓存留空按输入价";
    };
  });
  url.oninput = () => {
    secret.value = "";
    available.replaceChildren();
    available.hidden = true;
    displayPrice();
    note.textContent = "地址变更，请重新输入 API Key。原凭据不会发送至新地址。";
  };
  model.oninput = () => displayPrice();
  const actions = row(form);
  button(advanced, "刷新自动单价", () =>
    run(async (signal) => {
      const p = read(true);
      if (!p.model) throw new Notice("请填写模型名。");
      const price = await runtime.price(p, signal);
      if (price) {
        displayPrice(price);
        markDirty();
      }
      return price ? "已获取自动单价，保存后生效。" : "未匹配到单价，已保留当前值。";
    }),
  );
  function read(skipRates = false): Profile {
    const baseURL = address(url.value);
    const apiKey =
      secret.value.trim() || (!clear.checked && saved?.baseURL === baseURL ? hydrate(saved).apiKey : "");
    let price = current;
    if (!skipRates && !price && rates.some((r) => r.value.trim())) {
      const [a, b, c] = rates.map((r) => r.value.trim());
      if (!a || !b || [a, b, c].some((v) => v && (!Number.isFinite(Number(v)) || Number(v) < 0)))
        throw new Notice("填写非负的输入、输出单价，缓存可留空。");
      price = {
        input: Number(a),
        output: Number(b),
        cached: c ? Number(c) : undefined,
        source: "手动",
        updatedAt: Date.now(),
      };
    }
    return {
      id,
      baseURL,
      apiKey,
      model: model.value.trim(),
      name: name.value.trim() || model.value.trim(),
      vision: vision.checked,
      tools: tools.checked,
      effort: effort.value.trim(),
      effortEnabled: effortEnabled.checked,
      price,
    };
  }
  function save(test: boolean) {
    run(async (signal) => {
      const p = read();
      if (!p.model) throw new Notice("请填写模型名。");
      if (!p.price) p.price = (await runtime.price(p, signal)) ?? undefined;
      let message = "已保存 · " + (p.price ? p.price.source : "单价未知");
      if (test) {
        const response = await runtime.ask(p, [{ role: "user", content: "Reply OK." }], signal);
        message += " · 流式文本测试完成 · " + describe(response.usage);
      }
      if (signal.aborted || !container.isConnected) throw new Notice("已取消。");
      if (signature !== JSON.stringify(settings()))
        throw new Notice("配置已发生变化，请重新打开设置后再保存。");
      await saveProfile(p, {
        translate: assignment.translate!.value || undefined,
        chat: assignment.chat!.value || undefined,
        image: assignment.image!.value || undefined,
      });
      refresh(id, message);
      return message;
    });
  }
  button(actions, "测试并保存", () => save(true), "pl-primary");
  button(actions, "仅保存", () => save(false));
  button(actions, "测试图片", () =>
    run(async (signal) => {
      const p = read();
      const answer = await runtime.ask(
        p,
        [{ role: "user", content: "这张图是什么颜色？", images: [sample(host.ownerDocument)] }],
        signal,
        { stream: false },
      );
      return "蓝色测试图 · " + answer.text.slice(0, 100) + " · " + describe(answer.usage);
    }),
  );
  el(
    form,
    "div",
    "测试会向当前服务发送内置短句或蓝色小图，可能计费。保存时缺价会查询模型列表及适用的公开价目表。API Key 仅存本机。",
    "pl-meta",
  );
  const note = status(container);
  note.textContent = result;
  let active: AbortController | undefined;
  const cancel = button(container, "取消", () => active?.abort());
  cancel.hidden = true;
  const discard = button(container, "放弃模型修改", () => refresh(saved?.id, "已放弃未保存的修改。"));
  discard.hidden = true;
  async function run(fn: (signal: AbortSignal) => Promise<string>) {
    if (active || syncControls.disabled) return;
    const c = (active = runtime.controller());
    interlock();
    cancel.hidden = false;
    note.textContent = "处理中…";
    const abort = () => c.abort();
    host.ownerDocument.defaultView?.addEventListener("unload", abort, { once: true });
    try {
      note.textContent = await fn(c.signal);
    } catch (e) {
      note.textContent = problem(e);
    } finally {
      host.ownerDocument.defaultView?.removeEventListener("unload", abort);
      runtime.release(c);
      cancel.hidden = true;
      active = undefined;
      interlock();
      stats();
    }
  }
  const usage = el(container, "details");
  el(usage, "summary", "本机用量 · 每轮统计");
  const total = status(usage);
  const list = el(usage, "div");
  list.style.cssText = "max-height:260px;overflow:auto";
  function stats() {
    total.textContent = runtime.ledger.summary();
    list.replaceChildren();
    for (const round of runtime.ledger.rows.slice(-100).reverse()) {
      const label = profiles.find((p) => p.id === round.profile)?.name ?? "测试或已删除配置";
      el(
        list,
        "div",
        new Date(round.at).toLocaleString() +
          " · " +
          label +
          " · " +
          round.request.slice(0, 6) +
          "\n" +
          describe(round),
        "pl-meta",
      );
    }
  }
  usage.ontoggle = stats;
  button(usage, "刷新最近 100 轮", stats);
  stats();
  const warning = status(container);
  davPanel(container, runtime, refresh);
  const sync = container.lastElementChild as HTMLDetailsElement;
  const syncControls = sync.querySelector("fieldset")!;
  let dirty = false;
  function interlock() {
    form.disabled = !!active || !!syncControls.disabled;
    discard.disabled = form.disabled;
    sync.inert = dirty || !!active;
    warning.textContent = dirty
      ? "请先保存或放弃模型修改，然后再同步。"
      : active
        ? "模型操作完成后可同步。"
        : syncControls.disabled
          ? "正在同步，模型设置暂时锁定。"
          : "";
  }
  function markDirty() {
    dirty = true;
    discard.hidden = false;
    interlock();
  }
  form.addEventListener("input", markDirty);
  form.addEventListener("change", markDirty);
  // The DAV panel's own fieldset tracks in-flight work, including the final
  // re-fetch before a pull. Its cancel button remains outside the fieldset.
  const view = host.ownerDocument.defaultView;
  if (view)
    new view.MutationObserver(interlock).observe(syncControls, {
      attributes: true,
      attributeFilter: ["disabled"],
    });
  sync.addEventListener(
    "click",
    (e) => {
      if (active || dirty) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  interlock();
}
