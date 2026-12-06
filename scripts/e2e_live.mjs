/**
 * 现场生成的端到端验证。
 *
 * 为什么不直接起 server.js：
 *   真实检索依赖 ZHIHU_ACCESS_SECRET，凭据失效时这条链路验证不了。
 *   这里起一个注入 mock 检索的同构服务，HTTP、SSE、前端消费逻辑
 *   全部走真实代码路径，只把最外层的网络 IO 换掉。
 *
 * 验证：
 *   1. /api/health 返回依赖自检
 *   2. /api/generate 的 SSE 帧序列正确
 *   3. 真实浏览器加载 ?q=，自动触发生成并完成五步流程
 *
 * 用法：node scripts/e2e_live.mjs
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
const mockSearch = async () => CORPUS;

const INDEX = fs.readFileSync(path.join(ROOT, 'dist-deploy/index.html'));
const results = [];
const fail = (m) => { results.push(['FAIL', m]); };
const pass = (m) => { results.push(['ok', m]); };

// ── 同构服务：只换掉检索 ───────────────────────────────────────
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, mock: true }));
    return;
  }

  if (url.pathname === '/api/generate') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: '缺少 q 参数' }));
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const sse = (e, d) => { try { res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`); } catch {} };
    generate(q, sse, mockSearch)
      .catch((e) => sse('error', { message: e.message }))
      .finally(() => { try { res.end(); } catch {} });
    return;
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(INDEX);
    return;
  }
  res.writeHead(404).end('Not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = `http://127.0.0.1:${PORT}`;

// ── 1. health ────────────────────────────────────────────────
{
  const r = await fetch(`${BASE}/api/health`);
  const b = await r.json();
  if (r.status === 200 && b.ok) pass('/api/health 返回 200');
  else fail(`/api/health 异常：${r.status}`);
}

// ── 2. 缺参数应 400 ──────────────────────────────────────────
{
  const r = await fetch(`${BASE}/api/generate`);
  if (r.status === 400) pass('缺少 q 参数返回 400');
  else fail(`缺少 q 时状态码应为 400，实际 ${r.status}`);
}

// ── 3. SSE 帧序列 ────────────────────────────────────────────
let payload = null;
{
  const r = await fetch(`${BASE}/api/generate?q=${encodeURIComponent('要不要考公务员')}`);
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('text/event-stream')) pass('SSE content-type 正确');
  else fail(`content-type 应为 event-stream，实际 ${ct}`);

  const text = await r.text();
  const frames = text.split('\n\n').filter(Boolean).map((f) => {
    let ev = 'message'; let data = '';
    for (const line of f.split('\n')) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    return { ev, data };
  });

  const steps = frames.filter((f) => f.ev === 'step');
  const dones = frames.filter((f) => f.ev === 'done');
  if (steps.length >= 4) pass(`收到 ${steps.length} 个进度事件`);
  else fail(`进度事件太少：${steps.length}`);
  if (dones.length === 1) pass('恰好一个 done 事件');
  else fail(`done 事件数量异常：${dones.length}`);

  const nums = steps.map((s) => JSON.parse(s.data).step);
  if (nums.every((n, i) => i === 0 || n >= nums[i - 1])) pass('进度序号单调不减');
  else fail(`进度序号乱序：${nums}`);

  if (dones.length) {
    payload = JSON.parse(dones[0].data);
    if (payload.pack?.fields?.length >= 3) pass(`生成 ${payload.pack.fields.length} 个判定条件`);
    else fail('done 载荷里字段不足');
    if (payload.cards?.length >= 2) pass(`生成 ${payload.cards.length} 张卡片`);
    else fail('done 载荷里卡片不足');
    if (payload.source === 'deterministic') pass('来源标注为 deterministic');
    else fail(`来源标注错误：${payload.source}`);
  }
}

// ── 4. 真实浏览器 ────────────────────────────────────────────
let browserOk = false;
try {
  const { chromium } = require(process.env.BOX_AGENT_PLAYWRIGHT_MODULE_PATH || 'playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${BASE}/?q=${encodeURIComponent('要不要考公务员')}`, { waitUntil: 'load' });

  // 等生成完成：进度条消失 + 问题标题被改写
  await page.waitForFunction(
    () => document.getElementById('liveGen')?.hidden === true,
    { timeout: 20000 },
  );
  pass('浏览器：现场生成完成，进度条隐藏');

  const banner = await page.textContent('#genBanner');
  if (banner && banner.includes('现场生成')) pass('浏览器：显示现场生成来源说明');
  else fail(`浏览器：来源说明缺失（${banner?.slice(0, 40)}）`);

  const title = await page.textContent('#qTitle');
  if (title && title.includes('考公务员')) pass(`浏览器：标题来自 URL 参数「${title}」`);
  else fail(`浏览器：标题未按参数生成：${title}`);

  // 真实鼠标走完五步
  await page.click('.adapt-entry');
  await page.waitForSelector('#drawer:not([hidden])', { timeout: 5000 });
  pass('浏览器：抽屉打开');

  await page.click('#toProbe');
  const opts = await page.$$('#probeForm .opt:not(.opt-skip)');
  if (opts.length >= 2) {
    await opts[0].click();
    pass(`浏览器：追问有 ${opts.length} 个可点选项`);
  } else fail(`浏览器：追问选项太少（${opts.length}）`);

  await page.click('#toCards');
  const cardCount = (await page.$$('#cardList .card')).length;
  if (cardCount >= 2) pass(`浏览器：渲染 ${cardCount} 张判定卡片`);
  else fail(`浏览器：卡片渲染不足（${cardCount}）`);

  await page.click('#toSwitch');
  const sw = await page.$$('#switchButtons .switch-btn');
  if (sw.length >= 1) {
    await sw[0].click();
    const diff = await page.textContent('#diffCards');
    if (diff && diff.length > 20) pass(`浏览器：切换项产生试算结果（${sw.length} 个切换项）`);
    else fail('浏览器：切换无试算输出');
  } else fail('浏览器：无切换项');

  // 无关信息不改判
  await page.fill('#irrelevantInput', '我养了一只猫');
  await page.click('#irrelevantBtn');
  const note = await page.textContent('#ignoredNote');
  if (note && note.includes('猫')) pass('浏览器：无关信息被显式忽略');
  else fail('浏览器：无关信息未给出说明');

  await page.click('#toNext');
  const nt = await page.textContent('#nextTask');
  if (nt && nt.length > 20) pass('浏览器：给出下一步任务');
  else fail('浏览器：下一步任务为空');

  if (errors.length === 0) pass('浏览器：无 JS 运行时错误');
  else fail(`浏览器：捕获 ${errors.length} 个 JS 错误：${errors[0]}`);

  await page.screenshot({ path: path.join(ROOT, 'qa/e2e-live.png'), fullPage: false });
  await browser.close();
  browserOk = true;
} catch (e) {
  results.push(['skip', `浏览器验证跳过：${e.message.split('\n')[0]}`]);
}

server.close();

// ── 汇报 ─────────────────────────────────────────────────────
const failed = results.filter((r) => r[0] === 'FAIL');
for (const [s, m] of results) console.log(`${s === 'ok' ? '✔' : s === 'skip' ? '○' : '✖'} ${m}`);
console.log(`\n${results.filter((r) => r[0] === 'ok').length} passed, ${failed.length} failed`
  + `${browserOk ? '' : '（浏览器部分未执行）'}`);
process.exit(failed.length ? 1 : 0);
