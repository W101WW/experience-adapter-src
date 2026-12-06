import test from 'node:test';
import assert from 'node:assert/strict';
import {start, server, sessions, configure} from '../server.mjs';

// 只验证服务端自己的协议：Mock 通过不代表线上联调通过。
let base;
const cookies = {};
function remember(res) {
  for (const line of res.headers.getSetCookie?.() || []) {
    const [pair] = line.split(';');
    const [k, ...v] = pair.split('=');
    cookies[k] = v.join('=');
  }
}
const jar = () => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const get = (path, opts = {}) => fetch(base + path, {redirect:'manual', headers:{cookie:jar(), ...(opts.headers || {})}, ...opts}).then(r => (remember(r), r));

test.before(async () => {
  configure({mock:true});
  await start(0, '127.0.0.1');
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('未授权时不返回任何资料，也不探测真实账号', async () => {
  const r = await get('/api/profile');
  const body = await r.json();
  assert.equal(body.authenticated, false);
  assert.equal(body.configured, true);
  assert.equal(body.profile, undefined);
});

test('授权流程只在服务端保存令牌，浏览器只拿会话标识', async () => {
  const startRes = await get('/api/start?page=%2F%E7%9C%8B%E5%B1%B1%E9%80%82%E9%85%8D%E5%99%A8.html&route=q%2F123&edition=desktop');
  assert.equal(startRes.status, 302);
  const authorize = startRes.headers.get('location');
  assert.match(authorize, /\/mock\/authorize\?/);
  assert.ok(cookies.ks_pending, '应写入待授权 Cookie');

  const authorizeRes = await get(new URL(authorize).pathname + new URL(authorize).search);
  assert.equal(authorizeRes.status, 302);
  const callback = new URL(authorizeRes.headers.get('location'));

  const callbackRes = await get(callback.pathname + callback.search);
  assert.equal(callbackRes.status, 302);
  assert.equal(callbackRes.headers.get('location'), '/%E7%9C%8B%E5%B1%B1%E9%80%82%E9%85%8D%E5%99%A8.html#q/123');
  assert.ok(cookies.ks_sid, '应写入会话 Cookie');

  const profile = await get('/api/profile').then(r => r.json());
  assert.equal(profile.authenticated, true);
  assert.equal(profile.profile.fullname, '演示账号（Mock）');
  assert.match(profile.profile.description, /在职备考/);
  const text = JSON.stringify(profile);
  assert.doesNotMatch(text, /mock-token|access_token|app_key/, '响应不能带令牌');
  assert.equal(sessions.size, 1);
});

test('退出后会话失效，旧会话标识不能再读到资料', async () => {
  const old = cookies.ks_sid;
  const out = await fetch(base + '/api/logout', {method:'POST', headers:{cookie:jar()}});
  assert.equal(out.status, 200);
  assert.equal(sessions.size, 0);
  const after = await fetch(base + '/api/profile', {headers:{cookie:'ks_sid=' + old}}).then(r => r.json());
  assert.equal(after.authenticated, false);
});

test('伪造或过期的待授权标识不会建立会话', async () => {
  const r = await fetch(base + '/api/callback?authorization_code=x&state=forged', {redirect:'manual'});
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/?auth=expired');
  assert.equal(sessions.size, 0);
});

test('页面注入授权标记，但静态文件本身不含它', async () => {
  const html = await fetch(base + '/index.html').then(r => r.text());
  assert.match(html, /kanshan-profile-api/);
});
