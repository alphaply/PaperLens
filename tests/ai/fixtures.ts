import { type TestContext } from "node:test";
import type { Message, Profile, Tool } from "../../src/ai";

export const profile: Profile = {
  id: "local", name: "测试", baseURL: "https://gateway.example/v1", apiKey: "secret-fixture", model: "demo",
};
export const messages: Message[] = [{ role: "user", content: "翻译摘要" }];
export const tool: Tool = {
  name: "page", description: "读取选定页", parameters: {
    type: "object", properties: { page: { type: "integer", minimum: 1, maximum: 5 } },
    required: ["page"], additionalProperties: false,
  },
  run: async args => "第" + args.page + "页",
};
export const call = (args = '{"page":2}', name = "page", id = "one") =>
  ({ id, type: "function", function: { name, arguments: args } });

export function answer(usage?: unknown, content = "完成") {
  return Response.json({ choices: [{ message: { content }, finish_reason: "stop" }], usage });
}
export function invoke(calls = [call()], usage?: unknown) {
  return Response.json({ choices: [{ message: { content: null, tool_calls: calls }, finish_reason: "tool_calls" }], usage });
}

type Sent = { url: string; options: RequestInit; body: Record<string, any> };
export function mock(t: TestContext, ...replies: (Response | (() => Promise<Response>))[]) {
  const sent: Sent[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    sent.push({ url, options, body: options.body ? JSON.parse(String(options.body)) : {} });
    const next = replies.shift();
    if (!next) throw new Error("unexpected fetch");
    return typeof next === "function" ? next() : next;
  });
  return sent;
}

export function sse(text: string) {
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (i === bytes.length) controller.close();
      else controller.enqueue(bytes.slice(i, ++i));
    },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

export function delta(data: unknown, finish_reason: string | null = null) {
  return "data: " + JSON.stringify({ choices: [{ index: 0, delta: data, finish_reason }] }) + "\r\n\r\n";
}
