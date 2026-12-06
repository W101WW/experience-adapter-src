// 看山适配器 · 本地授权服务
//
// 静态页面（GitHub Pages）不能读取任何人的知乎账号。要让「我的线索」真正来自
// 授权账号的一句话介绍和个人简介，就必须有一个后端：它在服务端保存 OAuth 令牌，
// 浏览器只拿到一个随机会话标识。
//
//   node server.mjs --dir dist                  # 只提供页面，不启用授权（等价静态站）
//   node server.mjs --dir dist --mock           # 用本地 Mock 走完整授权流程，不需要凭证
//   ZHIHU_OAUTH_APP_ID=... ZHIHU_OAUTH_APP_KEY=... \
//   ZHIHU_OAUTH_REDIRECT_URI=https://example.com/api/callback \
//   node server.mjs --dir dist                  # 对接知乎开放平台
//
// 凭证只从环境变量读取，不写进源码、URL、日志或响应。Mock 通过不代表线上联调通过。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const base = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i+1] : undefined; };

const ROOT = path.resolve(value('--dir') || path.join(base, 'dist'));
const PORT = Number(process.env.PORT || value('--port') || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const APP_ID = process.env.ZHIHU_OAUTH_APP_ID || '';
const APP_KEY = process.env.ZHIHU_OAUTH_APP_KEY || '';
let MOCK = flag('--mock') || process.env.KANSHAN_MOCK === '1';
let CONFIGURED = MOCK || Boolean(APP_ID && APP_KEY);
const TTL = 60 * 60 * 1000;          // 会话 1 小时，与 access_token 有效期一致
const PENDING_TTL = 10 * 60 * 1000;  // 待授权 10 分钟

// 常驻单进程的进程内存储。多实例部署时应换成共享会话存储。
const sessions = new Map();
const pending = new Map();

const now = () => Date.now();
const random = () => crypto.randomBytes(24).toString('hex');
const actualPort = () => { const a = server.address(); return a && typeof a === 'object' ? a.port : PORT; };
// Mock 与真实提供方使用同一套端点形状，只是把 origin 指向本机。
const origin = () => MOCK ? `http://${HOST}:${actualPort()}/mock` : (process.env.ZHIHU_OAUTH_ORIGIN || 'https://openapi.zhihu.com');
const redirectUri = () => process.env.ZHIHU_OAUTH_REDIRECT_URI || `http://${HOST}:${actualPort()}/api/callback`;

function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}
function cookieLine(name, val, maxAge) {
  const bits = [`${name}=${encodeURIComponent(val)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAge/1000)}`];
  if (redirectUri().startsWith('https://')) bits.push('Secure');
  return bits.join('; ');
}
function json(res, status, body) {
  res.writeHead(status, {'content-type':'application/json; charset=utf-8', 'cache-control':'no-store'});
  res.end(JSON.stringify(body));
}
function redirect(res, to, cookies = []) {
  const headers = {location: to, 'cache-control':'no-store'};
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}
function cleanExpired() {
  for (const [k, v] of sessions) if (v.expiresAt <= now()) sessions.delete(k);
  for (const [k, v] of pending) if (v.expiresAt <= now()) pending.delete(k);
}
// 只接受站内页面路径。页面名可能是中文，所以先解码再校验，回跳时重新编码。
function safePage(raw) {
  try {
    const p = decodeURIComponent(String(raw || '/'));
    return p.startsWith('/') && !p.startsWith('/api/') && !p.includes('..') && !p.includes('\\') && p.length <= 120 ? p : '/';
  } catch { return '/'; }
}
const backTo = (page, route) => encodeURI(page || '/') + '#' + String(route || '');

// ── 账号接口 ────────────────────────────────────────────────
// 只返回展示所需的三个字段。令牌、uid、邮箱、手机号都不出服务端。
function currentSession(req) {
  cleanExpired();
  const sid = cookie(req, 'ks_sid');
  return sid && sessions.has(sid) ? {sid, ...sessions.get(sid)} : null;
}
function handleProfile(req, res) {
  const s = currentSession(req);
  if (!s) return json(res, 200, {authenticated:false, configured:CONFIGURED});
  json(res, 200, {
    authenticated:true,
    session:s.id,
    expiresAt:s.expiresAt,
    configured:true,
    profile:{fullname:s.profile.fullname, headline:s.profile.headline, description:s.profile.description}
  });
}
function handleStart(req, res, url) {
  if (!CONFIGURED) return redirect(res, '/?auth=unconfigured');
  const state = random();
  const edition = url.searchParams.get('edition') === 'mobile' ? 'mobile' : 'desktop';
  const route = String(url.searchParams.get('route') || '').replace(/[^\w\-/.]/g, '').slice(0, 120);
  // 授权后回到发起授权的那个页面（桌面版或手机版），而不是站内首页。
  pending.set(state, {expiresAt:now() + PENDING_TTL, edition, route, page:safePage(url.searchParams.get('page'))});
  const target = new URL(origin() + '/authorize');
  target.searchParams.set('redirect_uri', redirectUri());
  target.searchParams.set('app_id', MOCK ? 'mock-app' : APP_ID);
  target.searchParams.set('response_type', 'code');
  // 知乎 2077 的回调实测不返回 state；这里仍然发送，并在回调端按「有则校验」处理。
  target.searchParams.set('state', state);
  redirect(res, target.toString(), [cookieLine('ks_pending', state, PENDING_TTL)]);
}
async function handleCallback(req, res, url) {
  const code = url.searchParams.get('authorization_code') || url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || cookie(req, 'ks_pending');
  const entry = state ? pending.get(state) : null;
  const back = p => entry ? backTo(entry.page, p) : '/#' + String(p || '');
  if (!code) return redirect(res, back(''));
  if (!entry || entry.expiresAt <= now()) return redirect(res, '/?auth=expired');
  pending.delete(state);
  try {
    const form = new URLSearchParams({
      app_id: MOCK ? 'mock-app' : APP_ID,
      app_key: MOCK ? 'mock-key' : APP_KEY,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri(),
      code
    });
    const tokenRes = await fetch(origin() + '/access_token', {
      method:'POST',
      headers:{'content-type':'application/x-www-form-urlencoded'},
      body:form,
      signal:AbortSignal.timeout(12000)
    });
    if (!tokenRes.ok) throw new Error('token exchange failed');
    const token = JSON.parse(await tokenRes.text());
    if (typeof token.access_token !== 'string' || !token.access_token) throw new Error('no token');
    const profile = await fetchProfile(token.access_token);
    const sid = random();
    const life = Number(token.expires_in) > 0 ? Number(token.expires_in) * 1000 : TTL;
    sessions.set(sid, {id:random(), token:token.access_token, expiresAt:now() + life, profile});
    redirect(res, back(entry.route), [cookieLine('ks_sid', sid, life), cookieLine('ks_pending', '', 0)]);
  } catch {
    redirect(res, '/?auth=failed');
  }
}
// 读取授权用户基础信息。uid 可能超出 JS 安全整数范围，先在原始文本里取出再解析。
async function fetchProfile(accessToken) {
  const r = await fetch(origin() + '/user', {headers:{authorization:'Bearer ' + accessToken}, signal:AbortSignal.timeout(12000)});
  const text = await r.text();
  if (!r.ok) throw new Error('profile failed');
  const uid = /"uid"\s*:\s*"?(\d+)"?/.exec(text)?.[1];
  const data = JSON.parse(text);
  if (!uid) throw new Error('no uid');
  if (data && typeof data.code === 'number' && data.code !== 20000 && data.code !== 200) throw new Error('profile code ' + data.code);
  const str = v => typeof v === 'string' ? v : '';
  return {uid, fullname:str(data.fullname), headline:str(data.headline), description:str(data.description)};
}
function handleLogout(req, res) {
  const s = currentSession(req);
  if (s) sessions.delete(s.sid);
  json(res, 200, {authenticated:false, configured:CONFIGURED});
  // 会话已失效；浏览器端也不再持有资料。
}

// ── Mock 提供方 ─────────────────────────────────────────────
// 只用于本地验证流程，账号名明确标注 Mock，避免被当成真实授权。
function handleMock(req, res, url) {
  if (!MOCK) return false;
  if (url.pathname === '/mock/authorize') {
    const back = new URL(url.searchParams.get('redirect_uri') || redirectUri());
    back.searchParams.set('authorization_code', 'mock-code-' + random().slice(0, 8));
    if (url.searchParams.get('state')) back.searchParams.set('state', url.searchParams.get('state'));
    redirect(res, back.toString());
    return true;
  }
  if (url.pathname === '/mock/access_token') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const form = new URLSearchParams(body);
      if (form.get('grant_type') !== 'authorization_code' || !form.get('code')) return json(res, 400, {error:'bad_request'});
      json(res, 200, {access_token:'mock-token', token_type:'Bearer', expires_in:3600});
    });
    return true;
  }
  if (url.pathname === '/mock/user') {
    if (req.headers.authorization !== 'Bearer mock-token') { json(res, 401, {error:'unauthorized'}); return true; }
    // 故意用超出安全整数范围的 uid，验证服务端无损读取。
    res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
    res.end('{"uid":969570047710216200,"fullname":"演示账号（Mock）","headline":"做了三年运营，想转数据分析","description":"我是在职备考，平时只能下班后复习。目前租房住，和室友一起。","email":"","phone_no":""}');
    return true;
  }
  return false;
}

// ── 静态文件 ────────────────────────────────────────────────
const MIME = {'.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.webp':'image/webp', '.svg':'image/svg+xml', '.md':'text/markdown; charset=utf-8', '.cmd':'text/plain; charset=utf-8'};
const MARK = '<meta name="kanshan-profile-api" content="/api">';
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(ROOT, '.' + path.posix.normalize(rel));
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403); return res.end('forbidden'); }
  let stat;
  try { stat = fs.statSync(file); } catch { res.writeHead(404, {'content-type':'text/plain; charset=utf-8'}); return res.end('404'); }
  if (!stat.isFile()) { res.writeHead(404); return res.end('404'); }
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  res.writeHead(200, {'content-type':type, 'cache-control':'no-cache'});
  if (ext !== '.html') return fs.createReadStream(file).pipe(res);
  // 只有在授权服务真正运行时才注入标记；静态站上的同一份 HTML 不带它，也就不会去探测接口。
  const html = fs.readFileSync(file, 'utf8').replace('<head>', '<head>\n  ' + MARK);
  res.end(html);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);
  try {
    if (handleMock(req, res, url)) return;
    if (url.pathname === '/api/profile' && req.method === 'GET') return handleProfile(req, res);
    if (url.pathname === '/api/start' && req.method === 'GET') return handleStart(req, res, url);
    if (url.pathname === '/api/callback' && req.method === 'GET') return handleCallback(req, res, url);
    if (url.pathname === '/api/logout' && req.method === 'POST') return handleLogout(req, res);
    if (url.pathname.startsWith('/api/')) return json(res, 404, {error:'not_found'});
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('method not allowed'); }
    serveStatic(req, res, url);
  } catch {
    if (!res.headersSent) json(res, 500, {error:'server_error'});
  }
});

// 直接运行才监听端口；被测试 import 时由测试自己决定端口。
export function start(port = PORT, host = HOST) {
  return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}
// 测试用：把 Mock 打开，不改环境变量。
export function configure({mock} = {}) {
  if (mock !== undefined) { MOCK = mock; CONFIGURED = mock || Boolean(APP_ID && APP_KEY); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start().then(() => {
  const mode = MOCK ? '本地 Mock 授权（不是真实知乎账号）' : CONFIGURED ? '知乎 OAuth' : '未配置授权（仅提供静态页面）';
  console.log(`看山适配器 · ${mode}`);
  console.log(`  http://${HOST}:${actualPort()}/`);
  if (!CONFIGURED) console.log('  设置 ZHIHU_OAUTH_APP_ID / ZHIHU_OAUTH_APP_KEY 后重启，或加 --mock 验证流程。');
  if (CONFIGURED && !MOCK) console.log(`  回调地址：${redirectUri()}（必须与开放平台登记值完全一致）`);
});

export {server, sessions, pending};
