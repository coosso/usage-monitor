// A WebDAV server in memory, with what the sync uses: MKCOL, PROPFIND, GET, PUT.
import { createServer } from "node:http";

export async function startWebdav({ username = "demo", password = "secret" } = {}) {
  const files = new Map();
  const dirs = new Set(["/"]);
  const requests = [];
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const path = url.replace(/\/+$/, "") || "/";
    requests.push(`${req.method} ${path}`);
    const end = (status, body) => { res.statusCode = status; res.end(body); };
    if (req.headers.authorization !== expected) return end(401);
    if (req.method === "MKCOL") {
      if (dirs.has(path)) return end(405);
      dirs.add(path);
      return end(201);
    }
    if (req.method === "PUT") {
      files.set(path, Buffer.concat(chunks));
      return end(201);
    }
    if (req.method === "GET") return files.has(path) ? end(200, files.get(path)) : end(404);
    if (req.method === "PROPFIND") {
      if (!dirs.has(path)) return end(404);
      const parent = path === "/" ? "/" : `${path}/`;
      const inside = (p) => p !== path && p.startsWith(parent) && !p.slice(parent.length).includes("/");
      const entry = (href, dir) => `<d:response><d:href>${encodeURI(href)}</d:href><d:propstat><d:prop><d:resourcetype>${dir ? "<d:collection/>" : ""}</d:resourcetype></d:prop></d:propstat></d:response>`;
      return end(207, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[
        entry(parent, true),
        ...[...dirs].filter(inside).map((p) => entry(`${p}/`, true)),
        ...[...files.keys()].filter(inside).map((p) => entry(p, false)),
      ].join("")}</d:multistatus>`);
    }
    return end(405);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/usage`,
    files, requests, username, password,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
