/* Serves web/out-web the way GitHub Pages does, for tests and for looking at it: node site/serve.mjs [port] [backend] */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as ask } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../out-web");
const BASE = process.env.DROP_SITE_BASE ?? "/drop";
const [port = "8130", backend] = process.argv.slice(2);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (backend && path.startsWith("/api/")) { // a hosted server behind the same address, for the test of the hybrid build
    const forward = ask(`${backend}${request.url}`, { method: request.method, headers: request.headers }, (answer) => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response); });
    response.on("close", () => forward.destroy()); // or the server would keep the live progress of closed pages running
    forward.on("error", () => response.writeHead(502).end());
    return void request.pipe(forward);
  }
  const send = (file, status = 200) => {
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    const zip = /text|javascript|json|xml|svg|wasm/.test(type) && /gzip/.test(request.headers["accept-encoding"] ?? "");
    response.writeHead(status, { "Content-Type": type, "Cache-Control": "max-age=600", ...(zip ? { "Content-Encoding": "gzip" } : { "Content-Length": statSync(file).size }) });
    zip ? createReadStream(file).pipe(createGzip({ level: 6 })).pipe(response) : createReadStream(file).pipe(response);
  };
  const missing = () => send(join(OUT, "404.html"), 404);
  if (!path.startsWith(`${BASE}/`)) return missing();
  const file = normalize(join(OUT, path.slice(BASE.length)));
  if (!file.startsWith(normalize(OUT))) return missing();
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!path.endsWith("/")) return void response.writeHead(301, { Location: `${path}/` }).end();
    return existsSync(join(file, "index.html")) ? send(join(file, "index.html")) : missing();
  }
  existsSync(file) ? send(file) : missing();
}).listen(Number(port), () => console.log(`http://localhost:${port}${BASE}/`));
