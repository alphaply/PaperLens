const messages = {
  address: "请使用 HTTPS 地址，本机测试可用 HTTP。地址不能含凭据、查询、片段或路径跳转。",
  credentials: "请检查 WebDAV 用户名和密码。",
  auth: "WebDAV 身份验证失败或没有访问权限。",
  directory: "请确认 WebDAV 父目录存在。若服务不支持创建目录，请手动在其中创建 PaperLens 子目录。",
  network: "WebDAV 连接失败或传输中断，请检查网络和地址。禁止重定向。",
  http: "WebDAV 请求失败，请检查服务和目录权限。",
  timeout: "WebDAV 请求超时，请重新预览后再操作。",
  cancelled: "已取消同步。",
  size: "配置超过 1 MiB 上限。",
  format: "配置为空、已损坏或含无效字段。",
  version: "不支持此配置版本，请检查两台设备的插件版本。",
  readonly: "无法确认 WebDAV 支持可靠的条件写入，已限制为只读。",
  preview: "请使用当前连接重新预览后再上传。",
  verify: "未能确认写入结果，请重新预览远端文件。",
} as const;

export class SyncError extends Error {
  constructor(readonly code: keyof typeof messages, readonly status?: number) {
    super(messages[code]);
    this.name = code === "cancelled" ? "AbortError" : "SyncError";
  }
}

export function safeAddress(raw: string): string {
  const bad = new SyncError("address");
  if (typeof raw !== "string" || !/^https?:\/\/[^/]/i.test(raw) ||
      /[\s\\?#\x00-\x1f\x7f]/.test(raw) || /^https?:\/\/[^/]*@/i.test(raw) ||
      /%(?:0[0-9a-f]|1[0-9a-f]|23|25|2f|3f|40|5c|7f)|\/(?:\.|%2e){1,2}(?:\/|$)/i.test(raw)) throw bad;
  let url: URL;
  try { url = new URL(raw); } catch { throw bad; }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !local)) throw bad;
  return url.href.replace(/\/+$/, "");
}
