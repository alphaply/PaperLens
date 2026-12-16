import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { once } from "node:events";
import type { TestContext } from "node:test";

export const folder = "/dav/user/PaperLens/";
export const path = folder + "settings.v1.json";

type Entry = { body: string; etag: string };
type Call = { method: string; url: string; headers: IncomingHttpHeaders; body: string };

export async function mockDAV(t: TestContext) {
  const calls: Call[] = [];
  const files = new Map<string, Entry>();
  const mode = {
    folder: true,
    ignore: "" as "" | "if-none-match" | "if-match",
    etags: "" as "" | "weak" | "missing" | "rotating" | "constant",
    handle: undefined as undefined | ((call: Call, res: ServerResponse) => boolean),
  };
  let sequence = 0;
  const tag = () => '"v' + (++sequence) + '"';
  const server = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    const { method = "", url = "", headers } = req;
    const call = { method, url, headers, body };
    calls.push(call);
    if (mode.handle?.(call, res)) return;
    if (method === "MKCOL" && url === folder) {
      const status = mode.folder ? 405 : 201;
      mode.folder = true;
      res.writeHead(status).end();
      return;
    }
    if (!mode.folder || !url.startsWith(folder)) {
      res.writeHead(method === "PUT" ? 409 : 404).end();
      return;
    }
    if (method === "PROPFIND" && url === folder && headers.depth === "0") {
      res.writeHead(207).end();
      return;
    }
    const existing = files.get(url);
    const match = headers["if-match"];
    if ((mode.ignore !== "if-none-match" && headers["if-none-match"] === "*" && existing) ||
        (mode.ignore !== "if-match" && match && (!existing || (match !== "*" && match !== existing.etag)))) {
      res.writeHead(412).end();
      return;
    }
    if (method === "PUT") {
      const etag = mode.etags === "constant" ? '"fixed"' : tag();
      files.set(url, { body, etag });
      res.writeHead(existing ? 204 : 201, { ETag: etag }).end();
    } else if (method === "DELETE") {
      res.writeHead(files.delete(url) ? 204 : 404).end();
    } else if (method === "GET" && existing) {
      if (mode.etags !== "missing") {
        const etag = mode.etags === "weak" ? "W/" + existing.etag :
          mode.etags === "rotating" ? tag() : existing.etag;
        res.setHeader("ETag", etag);
      }
      res.writeHead(200).end(existing.body);
    } else {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Loopback port missing");
  const options = {
    baseURL: "http://127.0.0.1:" + address.port + "/dav/user/",
    username: "用户", password: "密:碼🔑",
  };
  return { options, files, calls, mode, server };
}
