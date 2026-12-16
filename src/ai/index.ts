import { validEffort } from "../translation";
import { addUsage, readUsage } from "./pricing";
import { completion } from "./protocol";
import { MAX_TOOL_ROUNDS, validateBatch, whitelist } from "./tools";
import { AIError, cancellable, check, endpoint, request } from "./transport";
import type { Dict, Message, Options, Profile, Usage } from "./types";

export type { Message, Options, Price, Profile, Tool, Usage } from "./types";
export { listModels, lookupPrice } from "./pricing";

function encode(message: Message, vision: boolean): Dict {
  const { role, content, images } = message;
  if (!images?.length) return { role, content };
  if (!vision) throw new AIError("此配置已关闭视觉输入，请切换模型或移除图片。");
  if (role !== "user") throw new AIError("只有用户消息可以附带图片。");
  const parts: Dict[] = content ? [{ type: "text", text: content }] : [];
  for (const url of images) {
    if (!/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(url)) {
      throw new AIError("仅允许本地 PNG、JPEG、WebP 或 GIF 图片数据。");
    }
    parts.push({ type: "image_url", image_url: { url } });
  }
  return { role, content: parts };
}

/** Callbacks report deltas and individual rounds. Do not book the returned total a second time. */
export async function chat(p: Profile, messages: Message[], options: Options = {}): Promise<{ text: string; usage: Usage }> {
  const { signal, onText, onUsage, onTool, stream = true } = options;
  check(signal);
  const url = endpoint(p.baseURL) + "/chat/completions";
  const model = p.model.trim();
  if (!model || !messages.length) throw new AIError("请填写模型名并提供消息。");
  const history = messages.map(message => encode(message, p.vision !== false));
  const allowed = whitelist(p.tools === false ? [] : options.tools ?? []);
  const payload: Dict = { model, messages: history, stream };
  if (stream) payload.stream_options = { include_usage: true };
  // Task overrides are per call. Never mutate a model shared by chat or explanation.
  const policy = options.translationEffort ?? "follow";
  if (!validEffort(policy)) throw new AIError("请在任务分配中检查翻译推理设置。");
  if (policy === "follow") {
    const effort = p.effort?.trim();
    if (p.effortEnabled !== false && effort && effort !== "default") payload.reasoning_effort = effort;
  } else if (policy === "deepseek") payload.thinking = { type: "disabled" };
  else if (policy !== "omit") payload.reasoning_effort = policy.startsWith("custom:") ? policy.slice(7) : policy;
  if (allowed.size) {
    payload.tools = Array.from(allowed.values(), ({ name, description, parameters }) => ({
      type: "function", function: { name, description, parameters },
    }));
  }
  const key = p.apiKey;
  const rates = p.price && { ...p.price };
  let text = "", total: Usage | undefined;
  let round = 0, received = false;
  const answer = (delta: string) => {
    received = true;
    onText?.(delta);
  };
  const thinking = options.onThinking && ((delta: string) => {
    received = true;
    options.onThinking?.(delta);
  });
  while (true) {
    check(signal);
    let result;
    try {
      result = await request(url, key, JSON.stringify(payload), signal,
        (response, current) => completion(response, current, payload.stream === true, answer, thinking));
    } catch (error) {
      // Only a rejected request can drop an explicitly identified optional
      // parameter. Never replay a started completion or strip reasoning_effort.
      if (received || !(error instanceof AIError) || !error.unsupported || !payload[error.unsupported]) throw error;
      if (error.unsupported === "stream") {
        payload.stream = false;
        delete payload.stream_options;
        continue;
      }
      if (error.unsupported === "tools") allowed.clear();
      delete payload[error.unsupported];
      continue;
    }
    const usage = readUsage(result.usage, rates);
    total = total ? addUsage(total, usage) : { ...usage };
    onUsage?.(usage);
    check(signal);
    text += result.text;
    if (result.finish === "length") throw new AIError("回答达到模型长度限制，请缩短请求后重试。");
    if (result.finish === "content_filter") throw new AIError("模型服务过滤了回答。");
    if (result.finish && !["stop", "tool_calls"].includes(result.finish)) throw new AIError("模型响应未正常结束。");
    if (!result.calls.length) {
      if (!result.text.trim() || result.finish === "tool_calls") throw new AIError("模型未返回有效回答。");
      return { text, usage: total };
    }
    if (round++ >= MAX_TOOL_ROUNDS) throw new AIError("已达到工具调用轮次上限。");
    let jobs;
    try {
      jobs = validateBatch(result.calls, allowed);
    } catch (error) {
      if (!allowed.size || !(error instanceof AIError)) throw error;
      // Give the model one text-only turn. Do not echo untrusted tool names,
      // arguments or IDs, or manufacture a result for an unexecuted call.
      allowed.clear();
      delete payload.tools;
      history.push({ role: "system", content: "上一轮工具请求未通过校验，未执行任何工具。请仅根据已有材料作答，材料不足时请明确说明。" });
      continue;
    }
    history.push({ role: "assistant", content: result.text || null, tool_calls: result.calls });
    for (const { tool, call, args } of jobs) {
      check(signal);
      onTool?.(tool.name);
      check(signal);
      let content: string;
      try {
        content = await cancellable(tool.run(args), signal);
        if (typeof content !== "string") throw new AIError();
      } catch {
        check(signal);
        throw new AIError("读取工具执行失败，请检查授权范围。");
      }
      history.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
}
