/**
 * 起一个注入 mock 检索的同构服务，供浏览器手动/自动验证。
 * 真实凭据失效时用它验证现场生成链路。
 * 用法：node scripts/serve_mock.mjs [port]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { generate } = require(path.join(ROOT, 'dist-deploy/generator.js'));
const CORPUS = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/corpus.json'), 'utf8'));
const INDEX = fs.readFileSync(path.join(ROOT, 'dist-deploy/index.html'));
const PORT = Number(process.argv[2]) || 3100;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/generate') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) { res.writeHead(400, {'content-type':'application/json'}); res.end('{"error":"缺少 q"}'); return; }
    res.writeHead(200, {'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'});
    const sse = (e, d) => { try { res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`); } catch {} };
    generate(q, sse, async () => CORPUS)
      .catch((e) => sse('error', { message: e.message }))
      .finally(() => { try { res.end(); } catch {} });
    return;
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'}); res.end(INDEX); return;
  }
  res.writeHead(404).end('Not found');
}).listen(PORT, '127.0.0.1', () => console.log(`mock server on http://127.0.0.1:${PORT}`));
