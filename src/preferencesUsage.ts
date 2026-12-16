import type { Price, Profile } from "./ai/index";
import { Notice, type Saved } from "./config";
import type { Runtime } from "./runtime";
import { button, el, input, row, status } from "./ui";
import { describe } from "./usage";

// Bound the wait even when a host fetch implementation ignores cancellation.
// The preference write owns the parent signal and must survive a price timeout.
export async function automaticPrice(runtime: Runtime, profile: Profile, signal: AbortSignal) {
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 1200);
  try {
    const expired = new Promise<undefined>((resolve) =>
      request.signal.addEventListener("abort", () => resolve(undefined), { once: true }),
    );
    return (await Promise.race([runtime.price(profile, request.signal), expired])) ?? undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

export function pricing(parent: HTMLElement, saved: Price | undefined, refresh: () => void) {
  const head = row(parent);
  el(head, "strong", "单价 · 美元 / 百万 Token");
  button(head, "刷新自动单价", refresh);
  const grid = el(parent, "div", "", "pl-prices");
  const rates = ["输入", "输出", "缓存"].map((key) => {
    const label = el(grid, "label", key);
    const field = input(label, key === "缓存" ? "沿用输入价" : "未知");
    field.inputMode = "decimal";
    field.setAttribute("aria-label", key + "单价");
    return field;
  });
  const source = status(parent);
  el(parent, "div", "阶梯价、请求费和单列图片费以服务端账单为准。", "pl-meta");
  let current: Price | undefined;
  // Filtering temporarily changes the ID. Keep partial manual edits for the
  // original model until the user leaves this service or saves the profile.
  const edits = new Map<string, string[]>();
  const manualHint = "手动覆盖 · 缓存留空按输入价";
  function display(price?: Price) {
    current = price;
    const amounts = [price?.input, price?.output, price?.cached];
    rates.forEach((field, i) => {
      field.value = amounts[i]?.toString() ?? "";
    });
    source.textContent = price
      ? price.source + (price.updatedAt ? " · " + new Date(price.updatedAt).toLocaleString() : "")
      : "保存时自动查询单价，也可手填。未知价格不会计为免费。";
  }
  display(saved);
  rates.forEach((field) => {
    field.oninput = () => {
      current = undefined;
      source.textContent = manualHint;
    };
  });
  return {
    display,
    changeModel(previous: string, next: string, price?: Price) {
      if (!current && rates.some((field) => field.value.trim())) {
        edits.set(
          previous,
          rates.map((field) => field.value),
        );
      } else edits.delete(previous);
      const draft = edits.get(next);
      if (!draft) return display(price);
      current = undefined;
      rates.forEach((field, i) => {
        field.value = draft[i];
      });
      source.textContent = manualHint;
    },
    reset() {
      edits.clear();
      display();
    },
    empty: () => !rates.some((field) => field.value.trim()),
    manual: () => (current ? current.source === "手动" : rates.some((field) => field.value.trim())),
    read(): Price | undefined {
      if (current || !rates.some((field) => field.value.trim())) return current;
      const [a, b, c] = rates.map((field) => field.value.trim());
      if (!a || !b || [a, b, c].some((v) => v && (!Number.isFinite(Number(v)) || Number(v) < 0)))
        throw new Notice("请在「用量与价格」填写非负的输入、输出单价，缓存可留空。");
      return {
        input: Number(a),
        output: Number(b),
        cached: c ? Number(c) : undefined,
        source: "手动",
        updatedAt: Date.now(),
      };
    },
  };
}

export function usage(parent: HTMLElement, runtime: Runtime, profiles: Saved[]) {
  const section = el(parent, "div", "", "pl-section");
  const head = row(section);
  el(head, "strong", "本机累计用量");
  button(head, "刷新", stats);
  const total = status(section);
  total.classList.add("pl-total");
  el(section, "strong", "最近 100 轮");
  const list = el(section, "div", "", "pl-rounds");
  list.tabIndex = 0;
  function stats() {
    total.textContent = runtime.ledger.summary();
    list.replaceChildren();
    for (const round of runtime.ledger.rows.slice(-100).reverse()) {
      const label = profiles.find((p) => p.id === round.profile)?.name ?? "测试或已删除配置";
      const entry = el(list, "div");
      el(
        entry,
        "div",
        label + " · " + new Date(round.at).toLocaleString() + " · " + round.request.slice(0, 6),
        "pl-meta",
      );
      el(entry, "div", describe(round));
    }
    if (!list.childElementCount) el(list, "div", "暂无请求记录", "pl-meta");
  }
  return stats;
}
