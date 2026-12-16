import { AIError, cancellable, check } from "./transport";
import { MAX_ARGUMENTS, MAX_CALLS, type Call } from "./tools";
import { object, type Dict } from "./types";

function invalid(): never {
  throw new AIError("模型响应格式不正确或不完整。");
}

function parse(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    invalid();
  }
}

// Preserve unfinished lines and UTF-8 code points independently. CRLF may
// straddle two chunks, including the blank line which dispatches an event.
async function* frames(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", skipLF = false, parts: string[] = [];
  let format: "json" | "sse" | undefined;
  try {
    while (true) {
      check(signal);
      const { value, done } = await cancellable(reader.read(), signal);
      const chunk = decoder.decode(value, { stream: !done });
      // Some compatible hosts ignore stream=true and label JSON text/plain.
      if (!format && chunk.trim()) format = chunk.trimStart().startsWith("{") ? "json" : "sse";
      if (format === "json") {
        pending += chunk;
        if (!done) continue;
        yield pending;
        yield "[DONE]";
        return;
      }
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const char = chunk[i];
        if (skipLF && char === "\n") {
          skipLF = false;
          start = i + 1;
          continue;
        }
        skipLF = char === "\r";
        if (!skipLF && char !== "\n") continue;
        const line = pending + chunk.slice(start, i);
        pending = "";
        start = i + 1;
        if (!line && parts.length) {
          yield parts.join("\n");
          parts = [];
        } else if (line.startsWith("data:")) {
          parts.push(line.slice(5).replace(/^ /, ""));
        } else if (/^event:\s*error\s*$/.test(line)) {
          throw new AIError("模型服务报告流式错误。");
        }
      }
      pending += chunk.slice(start);
      if (done) break;
    }
    if (pending.startsWith("data:")) parts.push(pending.slice(5).replace(/^ /, ""));
    if (parts.length) yield parts.join("\n");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function appendCalls(calls: Map<number, Call>, incoming: unknown, streaming: boolean) {
  if (!Array.isArray(incoming) || incoming.length > MAX_CALLS) invalid();
  for (const [i, item] of incoming.entries()) {
    if (!object(item) || (item.type != null && item.type !== "function")) invalid();
    const index = streaming ? item.index ?? i : i;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= MAX_CALLS) invalid();
    const call = calls.get(index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
    const fn = item.function ?? {};
    if (!object(fn)) invalid();
    if (item.id != null) {
      if (typeof item.id !== "string" || (call.id && item.id !== call.id) || item.id.length > 256) invalid();
      call.id = item.id;
    }
    if (fn.name != null) {
      if (typeof fn.name !== "string") invalid();
      call.function.name += fn.name;
    }
    if (fn.arguments != null) {
      if (typeof fn.arguments !== "string") invalid();
      call.function.arguments += fn.arguments;
    }
    if (call.function.arguments.length > MAX_ARGUMENTS || call.function.name.length > 64) invalid();
    calls.set(index, call);
  }
}

// Some compatible providers prefix content with an inline reasoning block.
// Hold only a possible delimiter, never the reasoning itself. Ordinary content
// (including tags quoted later in the answer) continues to stream unchanged.
function visibleContent(emit: (delta: string) => void) {
  const tags = ["<think>", "<thinking>", "<reasoning>"];
  let prefix = "", closing = "", started = false;
  return (delta: string, end = false) => {
    if (started) return emit(delta);
    let part = prefix + delta;
    prefix = "";
    while (true) {
      if (closing) {
        const index = part.toLowerCase().indexOf(closing);
        if (index < 0) {
          prefix = part.slice(1 - closing.length);
          return;
        }
        part = part.slice(index + closing.length);
        closing = "";
      }
      const trimmed = part.trimStart().toLowerCase();
      const tag = tags.find(t => trimmed.startsWith(t));
      if (tag) {
        part = part.trimStart().slice(tag.length);
        closing = "</" + tag.slice(1);
      } else if (!end && tags.some(t => t.startsWith(trimmed))) {
        prefix = part;
        return;
      } else {
        started = true;
        return emit(part);
      }
    }
  };
}

// Only explicit public text fields on streamed deltas are eligible. Do not
// serialize arbitrary reasoning objects, encrypted blocks or tool arguments.
function privateBlock(value: Dict): boolean {
  return "encrypted_content" in value || "encrypted" in value || "redacted" in value ||
    (typeof value.type === "string" && /encrypt|redact|private|hidden|opaque|signature/i.test(value.type));
}
function thinkingText(delta: Dict): string | undefined {
  if (privateBlock(delta)) return;
  for (const field of [delta.reasoning_content, delta.reasoning, delta.reasoning_summary, delta.summary]) {
    if (object(field) && privateBlock(field)) continue;
    const summary = object(field) ? field.summary : field;
    if (typeof summary === "string" && summary.trim()) return summary;
    if (!Array.isArray(summary)) continue;
    let text = "";
    for (const part of summary.slice(0, 16)) {
      if (!object(part) || part.type !== "summary_text" || privateBlock(part)) continue;
      if (typeof part.text === "string") text = (text + part.text.slice(-2048)).slice(-2048);
    }
    if (text.trim()) return text;
  }
}

export async function completion(response: Response, signal: AbortSignal, stream: boolean,
  onText?: (delta: string) => void, onThinking?: (delta: string) => void) {
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  // Some proxies label SSE as JSON. frames() sniffs the wire format and
  // accepts a complete JSON response too, without a second request.
  const streaming = type.includes("text/event-stream") || (stream && !!response.body?.getReader);
  const calls = new Map<number, Call>();
  let usage: unknown, text = "", finish = "", terminal = false;
  const visible = visibleContent(delta => {
    if (!delta) return;
    text += delta;
    onText?.(delta);
  });
  function accept(data: unknown) {
    check(signal);
    if (!object(data)) invalid();
    if (data.error) throw new AIError("模型服务返回错误，请检查模型配置。");
    if (!Array.isArray(data.choices)) {
      if (data.usage) {
        usage = data.usage;
        return;
      }
      invalid();
    }
    const first = data.choices.find(item => object(item) && (item.index == null || item.index === 0));
    // Ignore provisional counters on ordinary text deltas.
    if (data.usage != null && (!streaming || !data.choices.length || first?.finish_reason || first?.message)) {
      usage = data.usage;
    }
    if (!first) return;
    if (first.error) throw new AIError("模型服务返回错误，请检查模型配置。");
    const message: Dict = first.delta ?? first.message ?? {};
    if (!object(message)) invalid();
    if (message.content != null) {
      if (typeof message.content !== "string") invalid();
      if (message.content) visible(message.content);
    }
    if (!text && first.delta && onThinking) {
      const thought = thinkingText(message);
      if (thought) onThinking(thought);
    }
    if (message.tool_calls != null) appendCalls(calls, message.tool_calls, streaming);
    if (first.finish_reason != null) {
      if (typeof first.finish_reason !== "string") invalid();
      finish = first.finish_reason;
    }
  }
  if (streaming) {
    if (!response.body) invalid();
    for await (const data of frames(response.body, signal)) {
      if (!data.trim()) continue;
      if (data.trim() === "[DONE]") {
        terminal = true;
        break;
      }
      accept(parse(data));
    }
    if (!terminal && !finish) throw new AIError("模型响应流意外中断，请重试。");
  } else {
    accept(parse(await response.text()));
  }
  check(signal);
  visible("", true);
  return { text, usage, finish, calls: Array.from(calls.values()) };
}
