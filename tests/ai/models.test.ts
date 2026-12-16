import { test } from "node:test";
import assert from "node:assert/strict";
import { listModels, lookupPrice } from "../../src/ai";
import { mock, profile } from "./fixtures";

const openai = { ...profile, baseURL: "https://api.openai.com/v1/", model: "private-name" };
const pricing = { prompt: "0.00000015", completion: "6e-7", input_cache_read: "0.000000075" };
const models = (...data: unknown[]) => Response.json({ data });

test("OpenRouter 模型列表按 USD/token 转换，零价、缺价、非美元、非法负值分离", async t => {
  const sent = mock(t, models(
    { id: "normal", pricing }, { id: "free", pricing: { prompt: "0", completion: "0" } },
    { id: "missing", pricing: { prompt: "0.5" } }, { id: "invalid", pricing: { ...pricing, prompt: "-1" } },
    { id: "currency", pricing: { ...pricing, currency: "CNY" } }, { id: "bad", pricing: { ...pricing, completion: "" } },
    { id: null }, { id: " " },
  ));
  const rows = await listModels({ ...profile, baseURL: "https://openrouter.ai/" });
  assert.equal(sent[0].url, "https://openrouter.ai/api/v1/models");
  assert.equal(rows.length, 6);
  const rates = rows[0].price!;
  assert.equal(rates.input, 0.15);
  assert.equal(rates.output, 0.6);
  assert.equal(rates.cached, 0.075);
  assert.match(rates.source, /openrouter\.ai/);
  assert.ok(rates.updatedAt);
  assert.equal(rows[1].price?.input, 0);
  assert.ok(rows.slice(2).every(row => !row.price));
});

test("同名模型仅采用当前网关明确返回的单价，不套用公共价", async t => {
  const sent = mock(t, models({ id: openai.model, pricing }), models({ id: "PRIVATE-NAME", pricing }),
    models({ id: openai.model }), models({ id: openai.model }), models({ id: openai.model }));
  assert.equal((await lookupPrice(openai))?.output, 0.6);
  for (const baseURL of ["https://gateway.example", "https://api.openai.com.example", "https://api.openai.com/proxy", "https://api.openai.com:444/v1"]) {
    assert.equal(await lookupPrice({ ...openai, baseURL }), null);
  }
  assert.equal(sent.length, 5);
  assert.ok(sent.every(r => r.url.endsWith("/models")));
});

test("公开价目表只拉固定 URL，按供应商及完整 ID 查找并复用缓存", async t => {
  const sent = mock(t, new Response(null, { status: 404 }), Response.json({
    openai: { models: { "private-name": { cost: { input: 5, output: 10, cache_read: 0.5 } } } },
    deepseek: { models: { "private-name": { cost: { input: 2, output: 4 } } } },
  }), models(), models(), models(), models());
  const price = await lookupPrice(openai);
  assert.equal(price?.input, 5);
  assert.equal(price?.cached, 0.5);
  assert.match(price!.source, /models\.dev.*openai/);
  assert.equal((await lookupPrice({ ...openai, baseURL: "https://api.deepseek.com" }))?.input, 2);
  for (const model of ["PRIVATE-NAME", "private-name:free", "__proto__"]) {
    assert.equal(await lookupPrice({ ...openai, model }), null);
  }
  assert.equal(sent.length, 6);
  const { url, options } = sent[1];
  assert.equal(url, "https://models.dev/api.json");
  assert.equal(new Headers(options.headers).get("authorization"), null);
  assert.equal(options.body, undefined);
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(new Headers(sent[0].options.headers).get("authorization"), "Bearer " + profile.apiKey);
});

test("查价撤销不中途回退，模型列表失败仍可手动配置", async t => {
  const controller = new AbortController();
  const sent = mock(t, Response.json({ error: "private" }), new Response(null, { status: 401 }));
  await assert.rejects(listModels(profile), /手动填写/);
  assert.equal(await lookupPrice(profile), null);
  controller.abort("secret-fixture");
  await assert.rejects(lookupPrice(openai, controller.signal), { name: "AbortError" });
  assert.equal(sent.length, 2);
});
