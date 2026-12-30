// Minimal static server for local use: node tools/serve.mjs [port]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../site/', import.meta.url));
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', webmanifest: 'application/manifest+json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', md: 'text/plain', txt: 'text/plain' };

/** prefix and version mimic GitHub Pages: a sub-path, and a stamped service worker. */
export function serve(port = 8080, { prefix = '/', version = null } = {}) {
  const server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!p.startsWith(prefix)) { res.writeHead(404).end('Not found'); return; }
    p = p.slice(prefix.length - 1);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      let body = await fs.readFile(file);
      if (version && p === '/sw.js') body = String(body).replace("VERSION = 'dev'", `VERSION = '${version}'`);
      res.writeHead(200, { 'content-type': types[file.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || 8080;
  await serve(port);
  console.log(`http://localhost:${port}/`);
}
