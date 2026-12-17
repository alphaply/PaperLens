# PaperLens 手动 WebDAV 同步

从 `src/sync/index.ts` 导入。模块只处理数据与 WebDAV，不访问 Zotero、文库、凭据存储或本地磁盘。需要原生 fetch、Web Streams、TextEncoder / TextDecoder、btoa、AbortController 和 crypto.randomUUID。运行时缺少安全随机 UUID 时禁止上传。

```ts
import { createWebDAV, serializeSettings, restoreSnapshot, SyncError } from "./sync";

const dav = createWebDAV({ baseURL, username, password, timeoutMs: 15000 });
await dav.test(signal); // 独立的只读测试按钮。文件不存在且目录可访问时返回 null。
const review = await dav.preview(currentSettings, signal);
// 展示 review.local、review.remote?.settings、review.changes、review.needsCredentials。
// 确认后只执行一个分支，取消就丢弃 review。
if (action === "pull" && review.remote) {
  const plan = dav.pull(review, readCurrentSettings());
  // 先持久化 plan.backup，再由宿主原子保存 plan.settings 和 plan.baseline。
  // plan.needsCredentials 中的 ID 必须重新确认地址并独立提供密钥。
} else if (action === "upload" && !review.readOnly) {
  const result = await dav.upload(review, signal);
  // uploaded 时保存 result.baseline。conflict 时保留 result.local，
  // 展示 result.latest?.changes。若 latest 为 null，按 result.error 提示重新读取。
}
```

- `baseURL` 是现有 WebDAV **父目录**，如 `https://host.example/dav/alice/`。固定文件为 `PaperLens/settings.v1.json`。优先使用 HTTPS。允许手动填写公网或内网 HTTP 地址，密码和配置会明文传输。拒绝地址中的凭据、查询、片段及重定向。地址或账号变更时重新确认 WebDAV 凭据，重建客户端。
- 仅当用户点击「创建目录」时调用 `await dav.createDirectory(signal)`。它向父目录下的 `PaperLens/` 发一次空请求体的 `MKCOL`，201 表示创建成功。405 时用 `PROPFIND Depth: 0` 确认目录已存在，207 视为成功。父目录缺失或服务不支持时，按 `directory` 错误提示手动准备目录。不会递归建目录或创建空配置文件。取消或断网后可用只读测试核对结果。
- `test()` 和 `preview()` 始终只读，文件不存在时通过 `PROPFIND Depth: 0` 检查目录。不要在测试、预览或上传失败时自动调用 `createDirectory()`。
- 本机 `Settings` 可直接传入。模型可带 `contextWindow` 数值。可选的 `translationEffort` 和 `selectionThinking` 只保存翻译推理档位与选文展示偏好。搜索服务、思考片段与密钥不在同步范围中。0.5.0 会保存并同步 `prompts: {name,text}[]` 自定义指令，收藏和阅读偏好保留在本机。`targetLanguage`、`glossary: {source,target}[]` 仍为预留字段，宿主遇到时阻止有损覆盖。使用 `serializeSettings(currentSettings)` 可离线查看完整上传 JSON。限 1 MiB，模型 ID、名称、提示词和术语是明文，避免手填秘密。界面用纯文本展示所有远端值。
- 每份预览只能在同一客户端确认一次。上传使用预览时的本地副本，本机改动或合并后重新预览。已有文件必须两次读到一致的强 ETag。每次上传先在同目录用随机 `check-<uuid>.json`（仅含 0 或 1）探测两个条件头和 ETag 更新，需 PUT、GET、DELETE 权限。取消或断网可能留下该测试文件。探测只能验证服务当时的行为。正式文件首次使用 `If-None-Match: *`，更新使用 `If-Match`，412 只重读。写入中断时远端结果可能未知，请重新预览，不要自动重试。
- 本机按 WebDAV 账户和目标地址保存成功基线（格式版本、URL、ETag、配置）。它只供比较，不能替代新预览。用 `createSnapshot(settings)` 生成离线备份，`restoreSnapshot(raw)` 验证并恢复可同步字段。恢复前同样用 `diffSettings(current, restored)` 核对改址，保留本机专用字段，密钥只按本机 ID 和完整地址匹配。不要仅凭远端 ID 查找密钥。
- 错误只显示 `SyncError.message`，可按 `code` 和 `status` 分流。失败或冲突时保留本机原配置与基线，勿记录请求、正文或凭据。

在仓库根目录执行 `node --import tsx --test tests/sync/settings.test.ts tests/sync/webdav.test.ts`。测试只连接本机回环模拟服务。
