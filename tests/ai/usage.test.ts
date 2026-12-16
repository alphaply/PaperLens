import { test } from "node:test";
import assert from "node:assert/strict";
import { chat, type Usage } from "../../src/ai";
import { answer, call, delta, invoke, messages, mock, profile, sse, tool } from "./fixtures";

const rates = { input: 0.15, output: 0.6, cached: 0.075, source: "fixture", updatedAt: 1 };
const p = { ...profile, price: rates };
function counts(input: number, output: number, cached = 0, reasoning = 0) {
  return {
    prompt_tokens: input, completion_tokens: output, prompt_tokens_details: { cached_tokens: cached },
    completion_tokens_details: { reasoning_tokens: reasoning },
  };
}

for (const [name, input, output, cached, reasoning, costUSD] of [
  ["S1", 10000, 2000, 0, 0, 0.0027],
  ["S2", 10000, 2000, 6000, 0, 0.00225],
  ["S3", 2000, 3000, 0, 2500, 0.0021],
] as const) {
  test(name + " · 按百万 token 分价，缓存和推理只计一次", async t => {
    mock(t, answer(counts(input, output, cached, reasoning)));
    const { usage } = await chat(p, messages);
    assert.deepEqual(usage, { input, output, cached, reasoning, costUSD, estimated: true });
  });
}

test("S4 · 一次工具往返，两笔请求，汇总不再回调", async t => {
  const sent = mock(t, invoke([call()], counts(5000, 500, 0, 200)), answer(counts(7000, 800, 3000, 300)));
  const rounds: Usage[] = [], tools: string[] = [];
  const { usage } = await chat(p, messages, {
    tools: [tool], onUsage: u => rounds.push(u), onTool: name => tools.push(name),
  });
  assert.equal(sent.length, 2);
  assert.deepEqual(tools, ["page"]);
  assert.deepEqual(rounds.map(r => r.costUSD), [0.00105, 0.001305]);
  assert.deepEqual(usage, { input: 12000, output: 1300, cached: 3000, reasoning: 500, costUSD: 0.002355, estimated: true });
});

test("S5 · 缺单价和部分轮次未知均不显示免费", async t => {
  mock(t, answer(counts(2000, 1000)), invoke([call()], { ...counts(2, 3), cost: 0.05 }), answer(counts(5, 7)));
  const first = await chat(profile, messages);
  assert.equal(first.usage.costUSD, null);
  assert.ok(!first.usage.missing);
  const second = await chat(profile, messages, { tools: [tool] });
  assert.equal(second.usage.input, 7);
  assert.equal(second.usage.costUSD, null);
});

test("S6 · 明确零价与缺失用量", async t => {
  mock(t, answer(counts(3, 4)), answer(), answer({ prompt_tokens: 5 }));
  const free = { ...p, price: { ...rates, input: 0, output: 0, cached: 0 } };
  const { usage } = await chat(free, messages);
  assert.equal(usage.costUSD, 0);
  assert.equal(usage.estimated, true);
  for (const model of [free, p]) {
    const partial = await chat(model, messages);
    assert.equal(partial.usage.costUSD, null);
    assert.equal(partial.usage.missing, true);
  }
});

test("S7 · 实收优先，保留本地对照，含明确实收零及缺用量", async t => {
  mock(t, answer({ ...counts(10000, 2000), cost: "0.001" }), answer({ ...counts(1, 2), cost: 0 }), answer({ cost: 0 }));
  const { usage } = await chat(p, messages);
  assert.equal(usage.costUSD, 0.001);
  assert.equal(usage.estimateUSD, 0.0027);
  assert.equal(usage.estimated, false);
  for (const missing of [false, true]) {
    const zero = await chat(p, messages);
    assert.equal(zero.usage.costUSD, 0);
    assert.equal(zero.usage.estimated, false);
    assert.equal(Boolean(zero.usage.missing), missing);
  }
});

test("SSE 只记末次 usage，忽略中途快照和空 usage", async t => {
  const last = counts(10000, 2000);
  mock(t, sse('data: {"choices":[],"usage":{"cost":5}}\n\n' + delta({ content: "答" }, "stop")
    + 'data: {"choices":[],"usage":' + JSON.stringify(last) + '}\n\ndata: [DONE]'));
  const rounds: Usage[] = [];
  const result = await chat(p, messages, { onUsage: u => rounds.push(u) });
  assert.deepEqual(rounds, [result.usage]);
  assert.equal(result.usage.costUSD, 0.0027);
});

test("混合实际与估价，缓存明细不能产生负输入", async t => {
  mock(t, invoke([call()], { ...counts(1, 1), cost: 0.1 }), answer({ ...counts(100, 0, 150), cost: -4 }));
  const { usage } = await chat(p, messages, { tools: [tool] });
  assert.equal(usage.costUSD, 0.1000075);
  assert.equal(usage.cached, 100);
  assert.equal(usage.estimated, true);
});

test("流式只有中途计数时，不能把快照记作终态用量", async t => {
  mock(t, sse('data: {"choices":[{"delta":{"content":"答案"}}],"usage":{"cost":1}}\n\n'
    + delta({}, "stop") + "data: [DONE]\n\n"));
  const result = await chat(p, messages);
  assert.equal(result.usage.missing, true);
  assert.equal(result.usage.costUSD, null);
});
