import { test } from "node:test";
import assert from "node:assert/strict";
import { chat, listModels } from "../../src/ai";
import { answer, delta, invoke, messages, mock, profile, tool } from "./fixtures";

test("非法内网地址在 GET 和 POST 前拦截，同源路径重定向也不接受", async t => {
  const baseURL = "http://192.168.30.42:8181/v1";
  const redirected = Response.json({ data: [] });
  Object.defineProperty(redirected, "url", { value: baseURL + "/other" });
  const sent = mock(t, redirected);
  for (const baseURL of ["http://100.63.255.255", "http://172.32.0.0", "http://10.0.1", "http://100.64.0.1@localhost",
    "http://192.168.1.1/?key=secret-fixture", "http://10.0.0.1/%2e%2e/v1"]) {
    const p = { ...profile, baseURL };
    await assert.rejects(listModels(p), /地址/);
    await assert.rejects(chat(p, messages), /地址/);
  }
  assert.equal(sent.length, 0);
  await assert.rejects(listModels({ ...profile, baseURL }), /重定向/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].options.redirect, "error");
});

test("基础地址去尾斜杠和完整路径，支持回环开发，不带空 Key", async t => {
  const bases = [
    ["https://api.openai.com", "https://api.openai.com/v1"],
    ["https://example.net/custom/v1/chat/completions/", "https://example.net/custom/v1"],
    ["https://example.net/v1/models", "https://example.net/v1"],
    ["http://localhost:11434/v1///", "http://localhost:11434/v1"],
    ["http://127.0.0.1:1234", "http://127.0.0.1:1234/v1"],
    ["http://[::1]:1234/chat/completions", "http://[::1]:1234"],
  ];
  const sent = mock(t, ...bases.map(() => answer()));
  for (const [baseURL, base] of bases) {
    await chat({ ...profile, baseURL, apiKey: "" }, messages);
    const entry = sent.at(-1)!;
    assert.equal(entry.url, base + "/chat/completions");
    assert.equal(new Headers(entry.options.headers).get("authorization"), null);
    assert.equal(entry.options.redirect, "error");
    assert.equal(entry.options.credentials, "omit");
  }
});

test("拒绝含凭据、查询、片段、远程 HTTP 和伪回环的配置，拒绝重定向", async t => {
  const redirected = answer();
  Object.defineProperty(redirected, "url", { value: "https://elsewhere.example/v1/chat/completions" });
  const sent = mock(t, redirected, new Response(null, { status: 307, headers: { location: "https://elsewhere.example" } }));
  for (const baseURL of ["not a url", "https://k:p@remote", "https://remote/#k", "https://remote/?token=k", "http://remote",
    "http://localhost.example", "http://127.0.0.1.example", "file:///etc", "https://bad\\host", "https://example.net/v1/responses"]) {
    await assert.rejects(chat({ ...profile, baseURL }, messages), /地址/);
  }
  assert.equal(sent.length, 0);
  await assert.rejects(chat(profile, messages), /重定向/);
  await assert.rejects(listModels(profile), /307/);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(r => r.options.redirect === "error"));
});

const busy = (status = 429, delay = "0") => new Response("secret-fixture", { status, headers: { "retry-after": delay } });

test("限流后只重试一次，重试不重复计费；过长 Retry-After 直接上报", async t => {
  const sent = mock(t, busy(), answer(), busy(503), busy(503), busy(429, "20"));
  let count = 0;
  await chat(profile, messages, { onUsage: () => count++ });
  assert.equal(count, 1);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].body, sent[1].body);
  await assert.rejects(chat(profile, messages), /503/);
  await assert.rejects(chat(profile, messages), /429/);
  assert.equal(sent.length, 5);
});

test("只降级被明确拒绝的可选参数，再次拒绝不会循环", async t => {
  const unsupported = (param: string) => Response.json({ error: { param } }, { status: 400 });
  const sent = mock(t, unsupported("stream_options"), unsupported("tools"), answer(), unsupported("tools"), unsupported("tools"));
  const result = await chat({ ...profile, effort: "medium" }, messages, { tools: [tool] });
  assert.equal(result.text, "完成");
  assert.ok(!sent[1].body.stream_options && sent[1].body.tools);
  assert.ok(!sent[2].body.tools && sent[2].body.stream);
  assert.equal(sent[2].body.reasoning_effort, "medium");
  await assert.rejects(chat(profile, messages, { tools: [tool] }), /工具/);
  assert.equal(sent.length, 5);
});

test("超时终止无响应请求，不重试可能已处理的 POST", async t => {
  const sent = mock(t, () => new Promise<Response>(() => {}));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = chat(profile, messages);
  t.mock.timers.tick(180_001);
  await assert.rejects(pending, /超时/);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].options.signal?.aborted);
});

test("认证错误、推理参数不支持、网络与工具异常都不回显密钥或正文", async t => {
  const secret = "secret-fixture 私密摘要";
  const sent = mock(t, new Response(secret, { status: 401, statusText: "secret-fixture" }),
    Response.json({ error: { param: "reasoning_effort", message: secret } }, { status: 400 }),
    async () => { throw new Error(secret); }, invoke());
  for (const pattern of [/401/, /reasoning_effort/, /连接失败/, /读取工具/]) {
    await assert.rejects(chat({ ...profile, effort: "high" }, messages, {
      tools: [{ ...tool, run: async () => { throw new Error(secret); } }],
    }), (error: Error) => pattern.test(error.message) && !/secret-fixture|私密摘要/.test(error.message));
  }
  assert.equal(sent.length, 4);
});

test("请求前、等待 fetch、等待重试、工具执行期间均可撤销，不触发下一轮", async t => {
  const sent = mock(t, () => new Promise<Response>(() => {}), busy(429, "4"), invoke());
  const abort = { name: "AbortError" };
  await assert.rejects(chat(profile, messages, { signal: AbortSignal.abort("secret") }), abort);
  for (let i = 0; i < 3; i++) {
    const c = new AbortController();
    const waiting = chat(profile, messages, { signal: c.signal, tools: [{ ...tool, run: () => new Promise<string>(() => {}) }] });
    setTimeout(() => c.abort("secret"), 10);
    await assert.rejects(waiting, abort);
  }
  assert.equal(sent.length, 3);
  assert.ok(sent[0].options.signal?.aborted);
});

test("SSE 用户中途取消会释放 reader，不产生后续文本或用量", async t => {
  let released = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(delta({ content: "A" }) + delta({ content: "B" }))); },
    cancel() { released = true; },
  });
  mock(t, new Response(stream, { headers: { "content-type": "text/event-stream" } }));
  const c = new AbortController(), parts: string[] = [];
  let rounds = 0;
  await assert.rejects(chat(profile, messages, {
    signal: c.signal, onText: d => { parts.push(d); c.abort(); }, onUsage: () => rounds++,
  }), { name: "AbortError" });
  assert.deepEqual(parts, ["A"]);
  assert.equal(rounds, 0);
  assert.ok(released);
});

test("only explicit stream rejection before output can fall back to JSON, without changing Effort", async t=>{
  const refusal=()=>Response.json({error:{message:"This model does not support streaming"}},{status:422});
  const sent=mock(t,refusal(),answer(),refusal(),refusal(),Response.json({error:{message:"invalid stream timeout"}},{status:400}),
    new Response(delta({content:"partial"})+'data: {"error":{"param":"stream"}}\n\n',{headers:{"content-type":"text/event-stream"}}));
  const pieces:string[]=[];
  const options={stream:true,onText:(piece:string)=>pieces.push(piece)};
  const result=await chat({...profile,effort:"high"},messages,options);
  assert.equal(result.text,"完成");
  assert.deepEqual(pieces,["完成"]);
  assert.equal(sent[0].body.stream,true);
  assert.equal(sent[1].body.stream,false);
  assert.ok(!("stream_options" in sent[1].body));
  assert.equal(sent[1].body.reasoning_effort,"high");
  await assert.rejects(chat(profile,messages,options),/流式/);
  assert.equal(sent.length,4);
  await assert.rejects(chat(profile,messages,options),/400/);
  assert.equal(sent.length,5);
  await assert.rejects(chat(profile,messages,options),/错误/);
  assert.deepEqual(pieces,["完成","partial"]);
  assert.equal(sent.length,6);
});

test("unsupported thinking controls fail once with a local diagnostic and persist through stream-only fallback",async t=>{
  const refusal=(param:string)=>Response.json({error:{param,message:"private model detail"}},{status:422});
  const sent=mock(t,refusal("thinking.type"),refusal("reasoning_effort"),Response.json({error:{param:"stream"}},{status:400}),answer());
  for(const translationEffort of ["deepseek","none"] as const) {
    await assert.rejects(chat(profile,messages,{translationEffort}),(e:Error)=>/任务分配.*翻译推理/.test(e.message)&&!/private/.test(e.message));
  }
  assert.equal(sent.length,2);
  await chat(profile,messages,{translationEffort:"deepseek"});
  assert.equal(sent.length,4);
  assert.deepEqual(sent[3].body.thinking,{type:"disabled"});
  assert.equal(sent[3].body.stream,false);
  assert.ok(!("reasoning_effort" in sent[3].body));
});
