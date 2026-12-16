import { test } from "node:test";
import assert from "node:assert/strict";
import { chat, type Message } from "../../src/ai";
import { answer, call, delta, invoke, messages, mock, profile, sse, tool } from "./fixtures";

test("逐字节 UTF-8、CR/LF/CRLF、注释、多行 data、非正文和无尾换行 DONE", async t => {
  mock(t, sse("\uFEFF: ping\r\r" + 'data: {"choices":\n' + 'data: [{"delta":{"content":"苹果🍎"}}]}\n\n'
    + delta({ reasoning_content: "不可见" }) + delta({ content: "!" }) + "data: [DONE]"));
  const deltas: string[] = [];
  const { text } = await chat(profile, messages, { onText: part => deltas.push(part) });
  assert.equal(text, "苹果🍎!");
  assert.deepEqual(deltas, ["苹果🍎", "!"]);
});

test("非流式返回文本；视觉、推理和工具默认开启，只发送必要字段", async t => {
  const image = "data:image/png;base64,aGVsbG8=";
  const prompt: Message[] = [{ role: "user", content: "看图", images: [image] }];
  const sent = mock(t, answer(), answer(), answer());
  const texts: string[] = [];
  const result = await chat({ ...profile, effort: "high" }, prompt, { tools: [tool], stream: false, onText: d => texts.push(d) });
  assert.deepEqual(texts, [result.text]);
  const { body } = sent[0];
  assert.equal(body.stream, false);
  assert.ok(!("stream_options" in body));
  assert.equal(body.reasoning_effort, "high");
  assert.deepEqual(body.messages[0].content, [{ type: "text", text: "看图" }, { type: "image_url", image_url: { url: image } }]);
  assert.equal(body.tools[0].function.name, tool.name);
  assert.ok(!JSON.stringify(body).includes(profile.apiKey));
  await chat({ ...profile, effort: "default" }, messages);
  assert.ok(!("reasoning_effort" in sent[1].body));
  await chat({ ...profile, vision: false, tools: false, effort: "high", effortEnabled: false }, messages, { tools: [tool] });
  assert.deepEqual(sent[2].body, { model: "demo", messages, stream: true, stream_options: { include_usage: true } });
});

test("视觉关闭、远程图片、脚本图片均在请求前明确拒绝", async t => {
  const sent = mock(t);
  for (const [vision, url] of [[false, "data:image/png;base64,AA=="], [true, "https://example.com/secret"], [true, "data:image/svg+xml;base64,AA=="]] as const) {
    await assert.rejects(chat({ ...profile, vision }, [{ role: "user", content: "", images: [url] }]), /图片|视觉/);
  }
  assert.equal(sent.length, 0);
});

test("并行工具分片按 index 拼接，一批全部验证后才执行，回填正确 id", async t => {
  const sent = mock(t, sse(
    delta({ tool_calls: [
      { index: 0, id: "a", type: "function", function: { name: "pa", arguments: '{"pa' } },
      { index: 1, id: "b", type: "function", function: { name: "page", arguments: '{"page":' } },
    ] }) + delta({ tool_calls: [
      { index: 1, function: { arguments: "4}" } }, { index: 0, function: { name: "ge", arguments: 'ge":3}' } },
    ] }, "tool_calls") + "data: [DONE]\n\n"), sse(delta({ content: "比较完毕" }, "stop")));
  const result = await chat(profile, messages, { tools: [tool] });
  assert.equal(result.text, "比较完毕");
  assert.deepEqual(sent[1].body.messages.slice(1), [
    { role: "assistant", content: null, tool_calls: [call('{"page":3}', "page", "a"), call('{"page":4}', "page", "b")] },
    { role: "tool", tool_call_id: "a", content: "第3页" },
    { role: "tool", tool_call_id: "b", content: "第4页" },
  ]);
  assert.equal(messages.length, 1);
});

test("恶意工具与参数均拒绝，批次中排在前面的合法调用也不执行", async t => {
  const invalid = [
    call("{}", "fetch", "two"), call("{}", "toString", "two"), call(), call("[]"), call("null"), call("{}"),
    call('{"page":"2"}'), call('{"page":0}'), call('{"page":6}'), call('{"page":1.5}'), call('{"page":1,"url":"secret"}'),
    call('{"page":1,"__proto__":{}}'), call("broken"), call('{"page":2}', "page", ""),
  ];
  const sent = mock(t, ...invalid.flatMap((c, i) => [invoke(i < 3 ? [call(), c] : [c]), answer()]),
    invoke(), invoke(Array(9).fill(call())), invoke([call(" ".repeat(17000))]));
  let executions = 0;
  const options = { tools: [{ ...tool, run: async () => { executions++; return ""; } }] };
  for (const _ of invalid) {
    const result = await chat(profile, messages, options);
    assert.equal(result.text, "完成");
    const retry = sent.at(-1)!.body;
    assert.ok(!retry.tools);
    assert.match(retry.messages.at(-1).content, /未通过校验/);
    assert.ok(!JSON.stringify(retry).includes("secret"));
  }
  await assert.rejects(chat({ ...profile, tools: false }, messages, options), /工具/);
  await assert.rejects(chat(profile, messages, options), /格式/);
  await assert.rejects(chat(profile, messages, options), /格式/);
  assert.equal(sent.length, invalid.length * 2 + 3);
  assert.equal(executions, 0);
});

test("深层数组、枚举和未知 Schema 约束不会绕过白名单", async t => {
  const params = (schema: Record<string, unknown>) => ({
    type: "object", properties: { ids: { type: "array", maxItems: 2, items: schema } }, required: ["ids"],
  });
  const sent = mock(t, invoke([call('{"ids":["a","b"]}')]), answer(), invoke([call('{"ids":["a"]}')]), answer());
  let executions = 0;
  for (const item of [{ type: "string", enum: ["a"] }, { type: "string", pattern: "." }]) {
    await chat(profile, messages, { tools: [{ ...tool, parameters: params(item), run: async () => { executions++; return ""; } }] });
  }
  assert.equal(sent.length, 4);
  assert.equal(executions, 0);
});

test("网关忽略 stream 并把 JSON 标为 text/plain 时仍可读取", async t => {
  mock(t, new Response(JSON.stringify({ choices: [{ message: { content: "结果" } }] })));
  assert.equal((await chat(profile, messages)).text, "结果");
});

test("工具轮次有界，最后被拒绝的请求仍记账", async t => {
  const sent = mock(t, ...Array.from({ length: 4 }, () => invoke()));
  let tools = 0, rounds = 0;
  await assert.rejects(chat(profile, messages, { tools: [tool], onTool: () => tools++, onUsage: () => rounds++ }), /轮次上限/);
  assert.equal(sent.length, 4);
  assert.equal(tools, 3);
  assert.equal(rounds, 4);
});

test("断流、非法 JSON、服务错误、截断的工具请求均不重放，不返回部分成功", async t => {
  const sent = mock(t, sse(delta({ content: "部分" })), sse('data: {"secret-fixture"\n\n'),
    sse('data: {"error":{"message":"secret-fixture"}}\n\n'), sse("event: error\ndata: secret-fixture\n\n"),
    sse(delta({ tool_calls: [call()] }, "length")), answer(undefined, ""));
  let calls = 0, rounds = 0;
  for (let i = 0; i < 6; i++) {
    await assert.rejects(chat(profile, messages, { tools: [tool], onTool: () => calls++, onUsage: () => rounds++ }),
      (error: Error) => !error.message.includes("secret-fixture"));
  }
  assert.equal(calls, 0);
  assert.equal(sent.length, 6);
  assert.equal(rounds, 2);
});

test("inline reasoning markers split across frames cannot appear in previews or completed JSON", async t=>{
  const sent = mock(t,
    sse([" <thi","nk>","hidden", " details</th","ink>\n", "译文", " <think> literal"].map(content=>delta({content})).join("")+"data: [DONE]\n\n"),
    answer(undefined,"<reasoning>hidden</reasoning>正文"),
    sse(delta({content:"<thinking>unfinished"})+"data: [DONE]\n\n"));
  const parts:string[]=[];
  const options={onText:(part:string)=>parts.push(part)};
  assert.equal((await chat(profile,messages,options)).text,"\n译文 <think> literal");
  assert.equal((await chat(profile,messages,options)).text,"正文");
  await assert.rejects(chat(profile,messages,options),/有效回答/);
  assert.equal(parts.join(""),"\n译文 <think> literal正文");
  assert.equal(sent.length,3);
});

test("translation overrides are per request, never modify the shared profile or request more output",async t=>{
  const shared = {...profile,model:"group/deepseek",effort:"high"};
  const modes = [undefined,"follow","omit","deepseek","none","low","medium","high","custom:fast_v2"] as const;
  const sent = mock(t,...modes.map(()=>answer()),answer(),answer(),answer());
  for(const [index,mode] of modes.entries()){
    await chat(shared,messages,{translationEffort:mode,onThinking:()=>assert.fail("unexpected thinking")});
    const expected = (mode===undefined || mode==="follow") ? {reasoning_effort:"high"}
      : mode==="omit"?{}:mode==="deepseek"?{thinking:{type:"disabled"}}:{reasoning_effort:mode?.replace("custom:","")};
    assert.deepEqual(sent[index].body,{model:shared.model,messages,stream:true,stream_options:{include_usage:true},...expected});
  }
  const disabled={...shared,effortEnabled:false};
  await chat(disabled,messages,{translationEffort:"low"});
  await chat(disabled,messages);
  await chat(shared,messages);
  assert.equal(sent.at(-3)!.body.reasoning_effort,"low");
  assert.ok(!("reasoning_effort" in sent.at(-2)!.body));
  assert.equal(sent.at(-1)!.body.reasoning_effort,"high");
  assert.equal(shared.effort,"high");
  assert.ok(!("thinking" in shared));
});

test("only explicit public delta text before the answer may enter the temporary view",async t=>{
  const chunks = [
    {reasoning_content:"片段甲",reasoning:"duplicate"},
    {reasoning:"片段乙"},
    {reasoning:{summary:[{type:"summary_text",text:"片段丙"},{type:"hidden",text:"secret"}]}},
    {reasoning_summary:"片段丁"},
    {summary:"片段戊"},
    {reasoning_details:[{type:"reasoning.encrypted",data:"secret"}],encrypted_content:"secret"},
    {reasoning:{type:"encrypted",summary:"secret"}},
    {reasoning:{type:"reasoning.redacted",summary:"secret"}},
    {reasoning_content:"secret",type:"reasoning.encrypted"},
    {reasoning_summary:[{type:"summary_text",encrypted:true,text:"secret"}]},
    {reasoning_content:{private:"secret"},signature:"secret"},
    {content:"<think>secret"},
    {content:"</think>answer"},
    {reasoning_content:"secret"},
  ];
  const sent=mock(t,sse(chunks.map(c=>delta(c)).join("")+"data: [DONE]\n\n"));
  const preview:string[]=[],final:string[]=[];
  const result=await chat(profile,messages,{onThinking:v=>preview.push(v),onText:v=>final.push(v)});
  assert.deepEqual(preview,["片段甲","片段乙","片段丙","片段丁","片段戊"]);
  assert.deepEqual(final,["answer"]);
  assert.equal(result.text,"answer");
  assert.doesNotMatch(JSON.stringify([result,sent[0].body]),/secret|片段/);
});
