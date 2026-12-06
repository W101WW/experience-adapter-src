/**
 * 全栈服务：静态页面 + 现场生成 API
 *
 * GET  /                     → index.html
 * GET  /index.html           → index.html
 * GET  /api/health           → 依赖自检（CLI 是否存在、凭据是否有效）
 * GET  /api/generate?q=题目  → SSE，实时推进度，最后 push pack + cards
 *
 * 生成流水线在 generator.js，可独立测试（见 tests/generator.test.js）。
 * AI Works 要求：前端 + Node，无数据库写入。生成是纯计算，不写状态。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { generate, searchZhihu, CLI } = require('./generator');

const PORT = process.env.PORT || 3000;
const ROOT = path.resolve(__dirname);

// ── 安全静态文件 ───────────────────────────────────────────────
// 白名单 + 拒绝 .. ：path.join 会先规范化 ../，
// 单靠 startsWith 判断会被 /../../package.json 穿过去。
const ALLOWED = new Set(['/index.html', '/favicon.ico']);
const MIME = { '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon' };

function resolveSafe(urlPath) {
  let rel;
  try { rel = decodeURIComponent(new URL(urlPath, 'http://x').pathname); } catch { return null; }
  if (rel === '' || rel === '/') rel = '/index.html';
  const norm = path.posix.normalize(rel);
  if (norm.includes('..')) return null;
  if (!ALLOWED.has(norm)) return null;
  const abs = path.resolve(ROOT, `.${norm}`);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return null;
  return abs;
}

// ── 路由 ─────────────────────────────────────────────────────
function handleHealth(res) {
  const cliExists = fs.existsSync(CLI);
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({
    ok: true,
    cliPath: CLI,
    cliExists,
    hasSecret: Boolean(process.env.ZHIHU_ACCESS_SECRET),
    note: cliExists
      ? '现场生成需要有效的 ZHIHU_ACCESS_SECRET；凭据失效时前端会回退到预置场景。'
      : '未找到 zhihu-cli，请设置 ZHIHU_CLI 或 ZHIHU_CLI_HOME。',
  }, null, 2));
}

function handleGenerate(req, res, url) {
  let question = (url.searchParams.get('q') || '').trim();
  const qurl = (url.searchParams.get('url') || '').trim();
  if (!question && qurl) {
    const m = qurl.match(/\/question\/(\d+)/);
    question = m ? `知乎问题 ${m[1]}` : '';
  }
  if (!question) {
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '缺少 q 参数' }));
    return;
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });

  let closed = false;
  req.on('close', () => { closed = true; });
  const sse = (event, data) => {
    if (closed) return;
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { closed = true; }
  };

  generate(question, sse, searchZhihu)
    .catch((e) => sse('error', { message: e.message }))
    .finally(() => { try { res.end(); } catch { /* 已断开 */ } });
}

// ── HTTP 服务 ─────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/api/health') {
    if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }).end(); return; }
    handleHealth(res);
    return;
  }

  if (url.pathname === '/api/generate') {
    if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }).end(); return; }
    handleGenerate(req, res, url);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }

  const target = resolveSafe(req.url);
  if (!target) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  fs.readFile(target, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'public, max-age=60',
      'x-content-type-options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`listening on ${PORT}`));
}

module.exports = { server, resolveSafe };
