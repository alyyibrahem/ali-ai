// Local dev server: runs the same Worker fetch handler on Node, so the app can
// be tried without installing wrangler or a Cloudflare account.
//   node dev/server.mjs        (reads .dev.vars for keys, listens on 8787)

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicDir = path.join(root, 'public');
const PORT = Number(process.env.PORT || 8787);

async function loadEnv() {
  const env = { ...process.env };
  const file = path.join(root, '.dev.vars');
  if (existsSync(file)) {
    const txt = await readFile(file, 'utf8');
    for (const line of txt.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const env = await loadEnv();
const worker = (await import(path.join(root, 'src/index.js'))).default;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyText,
    });
    try {
      const out = await worker.fetch(request, env, {});
      const text = await out.text();
      const headers = Object.fromEntries(out.headers);
      res.writeHead(out.status, headers);
      res.end(text);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(err && err.message) }));
    }
    return;
  }

  let filePath = path.join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403).end('no');
    return;
  }
  try {
    const s = await stat(filePath);
    if (s.isDirectory()) filePath = path.join(filePath, 'index.html');
    const buf = await readFile(filePath);
    res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(buf);
  } catch {
    const fallback = path.join(publicDir, 'index.html');
    try {
      const buf = await readFile(fallback);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buf);
    } catch {
      res.writeHead(404).end('not found');
    }
  }
});

server.listen(PORT, () => {
  console.log(`Ali AI dev server → http://localhost:${PORT}`);
  const have = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY'].filter((k) => env[k]);
  console.log(have.length ? `keys loaded: ${have.join(', ')}` : 'no model keys in .dev.vars — /api/chat will fail');
});
