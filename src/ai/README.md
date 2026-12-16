# 纸镜模型层接入

从 `src/ai/index.ts` 导入。运行时只使用 ES2022 和 Web API。宿主需提供 `fetch`、`URL`、`AbortController`、`TextDecoder` 和定时器。SSE 要求响应体支持 `getReader()`。在没有可读流的环境中传 `stream: false`。

```ts
import { chat, listModels, lookupPrice, type Profile, type Usage } from "./ai/index";

// 编辑配置时按需拉取。列表失败时仍允许用户手填模型名。
const choices = await listModels(profile, signal).catch(error => {
  if (error.name === "AbortError") throw error;
  return [];
});
const price = profile.price ?? choices.find(row => row.id === profile.model)?.price
  ?? await lookupPrice(profile, signal) ?? undefined;

const result = await chat({ ...profile, price }, messages, {
  signal,
  tools: [itemTool(currentItem)],
  onText: delta => appendText(delta),
  onTool: name => showToolName(name),
  onUsage: (round: Usage) => ledger.add(profile.id, requestID, round),
});
showTotal(result.usage);
```

- 密钥由宿主在请求前按已确认的服务地址注入。更换地址时重新确认密钥，更换地址或模型时清除旧单价。裸域名通常补 `/v1`，自定义网关请填完整前缀。支持以 `/models` 或 `/chat/completions` 结尾的地址。模型服务仅在本机回环、RFC 1918 私有 IPv4 和 `100.64.0.0/10` 共享地址段可用 HTTP。HTTP 会明文传输密钥和文献内容，只应在可信网络使用。禁止地址含凭据、查询、片段或路径跳转，禁止重定向。WebDAV 地址规则独立，允许明确填写 HTTP，会以明文传输密码与配置。
- `listModels` 返回数组。每项包含模型 `id`，可选 `name`、`price`、`vision`、`tools`、`contextWindow` 和 `efforts`。缺失的能力字段表示服务未明确说明。只有 `reasoning` 参数时不会推断具体档位。
- 三项能力默认开启。关闭视觉时，含图片的请求会直接失败。仅接受用户消息中的本地 PNG、JPEG、WebP 和 GIF base64 data URL。由宿主限制图像尺寸、数量和总请求大小。空值或 `default` 省略 `reasoning_effort`。服务不支持时用户可手动关闭后重试。
- `translationEffort` 仅由翻译任务传入，`deepseek` 与 `none` 分别选择两种明确关闭协议。`onThinking` 只传递正文前可展示的服务端思考片段，供临时视图使用。勿将其拼接到正文、历史或用量。
- `onText` 只追加正文片段。流式中断、取消、长度截断时不可把片段作为完整译文保存。取消返回 `AbortError`。工具需由宿主绑定当前已授权材料，只提供只读闭包，不能暴露任意路径、网络或命令。已开始的本地工具若需中止，闭包自身也要检查 `signal`。
- 工具名和 JSON 参数按整批校验，每轮最多 8 个，最多执行 3 轮，随后允许最后一次回答。每个参数串最多 16,384 个 UTF-16 码元，嵌套深度最多 12 层。参数根须为 `type: "object"`，所有层拒绝未声明字段。支持 `properties`、`required`、基本类型、数组 `items`、数值范围、字符串和数组长度、基本值 `enum` 和 `const`。不支持的约束拒绝执行。未授权名称或参数校验失败时，整批不执行，允许一次无工具的纯文本回答。工具关闭时若仍收到调用则报错。
- HTTP 408、429、502、503、504 最多重试一次，等待超过 5 秒的 Retry-After 交给调用方。HTTP 400/422 明确拒绝 `tools` 或 `stream_options` 时移除对应字段重试，明确拒绝流式时可退回 `stream: false`。收到正文后不再降级重发。不会自动移除推理参数。聊天每次尝试最多 180 秒，列表或价目表最多 15 秒。超时、网络断开和接收中断不重放。

## 价格与账本

`chat` 使用传入的 `profile.price`，不会在每段翻译时联网取价。手动价优先。自动取价调用 `lookupPrice`，先查询服务商列表，缺价时仅对内置的完整 API 地址查 [models.dev](https://github.com/anomalyco/models.dev) 的供应商和模型 ID。公共目录只请求固定地址，内存缓存 6 小时，不附带密钥、模型名、正文或图片。找不到返回 `null`。宿主可保存单价的 `source` 和毫秒时间戳 `updatedAt`，根据需要刷新。

[OpenRouter 的模型列表](https://openrouter.ai/docs/guides/overview/models) 中 `pricing.prompt`、`completion`、`input_cache_read` 按美元每 token 转成美元每百万 token。也支持明确标注 `unit: "per_million"` 的 `input`、`output`、`cached`。估算扣除缓存命中后分别计费，未列缓存折扣时沿用输入价。推理已计入输出。分层定价、独立图像费、请求费等不在三项单价中。

[服务端实收](https://openrouter.ai/docs/cookbook/administration/usage-accounting) 包括明确的零费用，优先于本地估算。两者都有时 `costUSD` 为实收，`estimateUSD` 供对照。仅估算时 `estimated` 为真。缺价且无实收时 `costUSD === null`。缺输入或输出计数时 `missing` 为真，不推算费用，仍保留明确实收。合计中任一轮未知则总价未知，任一轮有估算则标注估算。额外工具请求也可能产生费用。

仅在 `onUsage` 写账，每次成功获得完整响应调用一次，工具执行前即入账，后续失败仍保留这些记录。返回的 `usage` 是本次合计，不再入账。一次工具往返通常有一次 `onTool` 和两次 `onUsage`。测试入口为 `npm test`，模型层测试均使用模拟 fetch。
