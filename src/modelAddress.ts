export const modelAddressHint =
  "请填写 HTTPS 模型地址。本机、私有 IPv4 和 100.64.0.0/10 可用 HTTP。地址不能含凭据、查询、片段或路径跳转。";

function allowsHTTP(host: string): boolean {
  if (host === "localhost" || host === "[::1]") return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Model services only. WebDAV credentials use the stricter sync policy. */
export function modelAddress(raw: string): string {
  const bad = new Error(modelAddressHint);
  if (typeof raw !== "string" || /[\x00-\x1f\x7f]/.test(raw)) throw bad;
  const value = raw.trim();
  const authority = /^https?:\/\/(\[[\da-f:.]+\]|[^/:@%]+)(?::[1-9]\d{0,4})?(?:\/|$)/i.exec(value);
  if (!authority || /[\s\\?#]/.test(value)) throw bad;
  // Reject path traversal before URL silently resolves dot segments. Also
  // disallow encoded delimiters, control characters and double escaping.
  if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(value) ||
      /%(?![\da-f]{2})|%(?:0[\da-f]|1[\da-f]|23|25|2f|3f|40|5c|7f)/i.test(value)) {
    throw bad;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw bad;
  }
  if (url.username || url.password) throw bad;
  // URL validates octet bounds but also accepts short, octal, hexadecimal
  // and IDNA-mapped IPv4 spellings. Check the original host before trusting it.
  const original = authority[1];
  if (url.protocol === "http:" || /^[\d.]+$/.test(url.hostname)) {
    if (/[^\x21-\x7e]/.test(original) || original.toLowerCase() !== url.hostname) throw bad;
  }
  if (url.protocol === "http:" && !allowsHTTP(url.hostname)) throw bad;
  return url.href.replace(/\/+$/, "");
}
