import { AIError, check, endpoint, getJSON } from "./transport";
import { object, validWindow, type Dict, type Price, type Profile, type Usage } from "./types";

function amount(value: unknown): number | undefined {
  if (typeof value === "string" && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) value = Number(value);
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function price(input: unknown, output: unknown, cached: unknown, source: string, updatedAt: number, factor = 1): Price | undefined {
  const a = amount(input), b = amount(output), c = amount(cached);
  if (a == null || b == null || !Number.isFinite((a + b + (c ?? 0)) * factor)) return;
  return {
    input: a * factor, output: b * factor, source, updatedAt,
    ...(c == null ? {} : { cached: c * factor }),
  };
}

type Model = {
  contextWindow?: number;
  id: string;
  price?: Price;
  name?: string;
  vision?: boolean;
  tools?: boolean;
  efforts?: string[];
};

function describeModel(id: string, item: Dict): Model {
  const model: Model = { id };
  for (const n of [item.context_length, item.context_window, item.max_context_length, item.max_model_len,
    object(item.top_provider) && item.top_provider.context_length]) {
    const value = typeof n === "string" && /^\d+$/.test(n) ? Number(n) : n;
    if (validWindow(value)) { model.contextWindow = value; break; }
  }
  const name = typeof item.display_name === "string" && item.display_name.trim();
  if (name) model.name = name;

  const inputs = object(item.modalities) && item.modalities.input;
  if (Array.isArray(inputs) && inputs.length && inputs.every(v => typeof v === "string" && v.trim())) {
    model.vision = inputs.some(v => v.trim().toLowerCase() === "image");
  }
  if (typeof item.tool_call === "boolean") model.tools = item.tool_call;
  else if (Array.isArray(item.supported_parameters) && item.supported_parameters.includes("tools")) {
    model.tools = true;
  }

  // A generic "reasoning" parameter doesn't tell us which effort values work.
  const efforts = new Set<string>();
  for (const levels of [item.reasoning_levels, item.supported_reasoning_levels]) {
    if (!Array.isArray(levels)) continue;
    for (const level of levels) {
      const value = object(level) ? level.effort : level;
      if (typeof value === "string" && /^[a-z0-9_-]{1,64}$/i.test(value.trim())) efforts.add(value.trim());
    }
  }
  if (efforts.size) model.efforts = [...efforts];
  return model;
}

export async function listModels(p: Profile, signal?: AbortSignal): Promise<Model[]> {
  const base = endpoint(p.baseURL);
  const body = await getJSON(base + "/models", p.apiKey, signal);
  if (!object(body) || !Array.isArray(body.data)) throw new AIError("未能读取模型列表，请手动填写模型名。");
  const models: Model[] = [];
  const now = Date.now();
  for (const item of body.data) {
    if (!object(item) || typeof item.id !== "string" || !item.id.trim()) continue;
    const m = describeModel(item.id, item);
    const rates = item.pricing;
    if (object(rates) && (rates.currency == null || rates.currency === "USD")) {
      const source = new URL(base).hostname + " /models · " + m.id;
      // OpenRouter's prompt/completion fields are USD/token. Do not infer
      // units for other naming conventions without an explicit unit.
      const quoted = rates.unit === "per_million"
        ? price(rates.input, rates.output, rates.cached ?? rates.cache_read, source, now)
        : rates.unit == null || rates.unit === "per_token"
          ? price(rates.prompt, rates.completion, rates.input_cache_read, source, now, 1e6)
          : undefined;
      if (quoted) m.price = quoted;
    }
    models.push(m);
  }
  return models;
}

// Match the whole API base, including path and port. Never infer a provider
// from model names or suffixes of a proxy's hostname.
const providers = new Map([
  ["https://api.openai.com/v1", "openai"],
  ["https://openrouter.ai/api/v1", "openrouter"],
  ["https://api.deepseek.com/v1", "deepseek"],
  ["https://api.deepseek.com", "deepseek"],
  ["https://api.mistral.ai/v1", "mistral"],
  ["https://api.x.ai/v1", "xai"],
  ["https://api.groq.com/openai/v1", "groq"],
  ["https://generativelanguage.googleapis.com/v1beta/openai", "google"],
  ["https://api.moonshot.cn/v1", "moonshotai-cn"],
  ["https://api.moonshot.ai/v1", "moonshotai"],
]);

let catalog: { at: number; data: Dict } | undefined;
async function publicPrice(provider: string, model: string, signal?: AbortSignal) {
  if (!catalog || Date.now() - catalog.at >= 6 * 3600_000) {
    const data = await getJSON("https://models.dev/api.json", "", signal);
    if (!object(data) || !object(data[provider])) return null;
    catalog = { at: Date.now(), data };
  }
  const service = catalog.data[provider];
  if (!object(service) || (service.id !== undefined && service.id !== provider) ||
      !object(service.models) || !Object.hasOwn(service.models, model)) return null;
  const entry = service.models[model];
  if (!object(entry) || (entry.id !== undefined && entry.id !== model) || !object(entry.cost)) return null;
  const cost = entry.cost;
  return price(cost.input, cost.output, cost.cache_read, "models.dev · " + provider + "/" + model, catalog.at) ?? null;
}

export async function lookupPrice(p: Profile, signal?: AbortSignal): Promise<Price | null> {
  check(signal);
  const provider = providers.get(endpoint(p.baseURL));
  const model = p.model.trim();
  if (!model) return null;
  try {
    const found = (await listModels(p, signal)).find(row => row.id === model);
    if (found?.price) return found.price;
  } catch {
    check(signal); // /models is optional for a Chat Completions gateway.
  }
  if (!provider) return null;
  try {
    return await publicPrice(provider, model, signal);
  } catch {
    check(signal);
    return null;
  }
}

function tokens(value: unknown) {
  const n = amount(value);
  return Number.isSafeInteger(n) ? n : undefined;
}

export function readUsage(raw: unknown, rates?: Price): Usage {
  const u = object(raw) ? raw : {};
  const prompt = tokens(u.prompt_tokens ?? u.input_tokens);
  const completion = tokens(u.completion_tokens ?? u.output_tokens);
  const input = prompt ?? 0, output = completion ?? 0;
  const inputDetails = u.prompt_tokens_details ?? u.input_tokens_details;
  const outputDetails = u.completion_tokens_details ?? u.output_tokens_details;
  const cached = Math.min(input, tokens((object(inputDetails) ? inputDetails.cached_tokens : null)
    ?? u.prompt_cache_hit_tokens ?? u.cached_tokens) ?? 0);
  const reasoning = Math.min(output, tokens((object(outputDetails) ? outputDetails.reasoning_tokens : null)
    ?? u.reasoning_tokens) ?? 0);
  const missing = prompt == null || completion == null;
  const actual = amount(u.cost) ?? amount(u.cost_usd);
  let estimateUSD: number | undefined;
  if (rates && !missing) {
    const a = amount(rates.input), b = amount(rates.output), c = amount(rates.cached ?? rates.input);
    if (a != null && b != null && c != null) {
      const sum = (input - cached) * a + cached * c + output * b;
      if (Number.isFinite(sum * 1000)) estimateUSD = Math.round(sum * 1000) / 1e9;
    }
  }
  return {
    input, output, cached, reasoning,
    costUSD: actual ?? estimateUSD ?? null,
    estimated: actual == null && estimateUSD != null,
    ...(actual != null && estimateUSD != null ? { estimateUSD } : {}),
    ...(missing ? { missing } : {}),
  };
}

export function addUsage(a: Usage, b: Usage): Usage {
  const localA = a.estimated ? a.estimateUSD ?? a.costUSD : a.estimateUSD;
  const localB = b.estimated ? b.estimateUSD ?? b.costUSD : b.estimateUSD;
  const sum = (x: number, y: number) => (Math.round(x * 1e9) + Math.round(y * 1e9)) / 1e9;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cached: a.cached + b.cached,
    reasoning: a.reasoning + b.reasoning,
    costUSD: a.costUSD == null || b.costUSD == null ? null : sum(a.costUSD, b.costUSD),
    ...(localA != null && localB != null && (a.estimateUSD != null || b.estimateUSD != null)
      ? { estimateUSD: sum(localA, localB) } : {}),
    estimated: a.estimated || b.estimated,
    ...(a.missing || b.missing ? { missing: true } : {}),
  };
}
