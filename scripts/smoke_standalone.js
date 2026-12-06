/**
 * 单文件版本的冒烟测试。
 *
 * 为什么需要它：
 *   把 ES modules 拼成一个作用域时，import 别名、执行顺序、遗漏的 export
 *   都可能导致运行时 ReferenceError。这类错误静态语法检查发现不了
 *   （语法是合法的），只有真正执行才会暴露。
 *
 *   上一次就栽在这里：`status as statusOf` 的别名丢了，
 *   语法检查通过、页面能打开，点到第三屏才崩。
 *
 * 做法：
 *   用最小 DOM stub 在 Node 里实际执行内联脚本，
 *   走完五步流程，任何 ReferenceError / TypeError 直接失败退出。
 *
 * 用法：node scripts/smoke_standalone.js
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANDIDATES = ['demo.html', '经验适配器.html'];
const FILE = CANDIDATES.map((f) => path.join(ROOT, f)).find((f) => fs.existsSync(f))
  || path.join(ROOT, 'demo.html');

if (!fs.existsSync(FILE)) {
  console.error('未找到单文件产物，请先运行 node scripts/build_standalone.js');
  process.exit(1);
}

const html = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
const m = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
if (!m) { console.error('无法提取内联脚本'); process.exit(1); }
const code = m[1];

// ── 最小 DOM stub ─────────────────────────────────────────────
// 只实现脚本实际用到的那些 API，不追求完整。
const ids = [
  'packSwitch', 'qTitle', 'qMeta', 'qBody', 'answerList',
  'drawerMask', 'drawer', 'drawerTitle', 'closeDrawer', 'closeDrawer2',
  'steps', 'introTitle', 'conflictPair', 'cardCount', 'pathList', 'blindspot',
  'probeForm', 'legend', 'cardList', 'switchButtons', 'irrelevantInput',
  'irrelevantBtn', 'ignoredNote', 'changeSummary', 'diffCards',
  'nextTask', 'caveat', 'restartBtn', 'restartBtn2',
  'stage-overview', 'stage-probe', 'stage-cards', 'stage-switch', 'stage-next',
  'toProbe', 'toCards', 'toSwitch', 'toNext',
  'genBanner', 'liveGen', 'liveGenBar', 'liveGenText',
];

const handlers = new Map();   // id -> { event -> fn }
let htmlWrites = 0;

function makeEl(id) {
  const el = {
    id,
    hidden: false,
    value: '',
    textContent: '',
    _html: '',
    dataset: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    style: {},
    children: [],
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); htmlWrites += 1; },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    focus() {}, scrollTo() {}, reset() {},
    addEventListener(ev, fn) {
      if (!handlers.has(id)) handlers.set(id, {});
      handlers.get(id)[ev] = fn;
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; },
    get offsetWidth() { return 0; },
    isConnected: true,
  };
  return el;
}

const elements = Object.fromEntries(ids.map((i) => [i, makeEl(i)]));

const document = {
  title: '',
  body: { style: {} },
  activeElement: null,
  getElementById: (id) => elements[id] ?? makeEl(id),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (ev, fn) => { handlers.set('document', { ...(handlers.get('document') || {}), [ev]: fn }); },
  createElement: () => makeEl('tmp'),
  styleSheets: [],
};

const sandbox = {
  document,
  window: { innerWidth: 1280, matchMedia: () => ({ matches: false }), scrollTo() {} },
  location: { search: '' },   // 无 ?q=，走预置场景分支
  console,
  setTimeout, clearTimeout,
  URLSearchParams,
  KeyboardEvent: class { constructor(t, o) { Object.assign(this, o, { type: t }); } },
  // /api/ 的 fetch 被 startLiveGenerate 的 catch 分支兜住，不会抛出
  fetch: (url) => {
    if (typeof url === 'string' && url.startsWith('/api/'))
      return Promise.reject(new Error('no server in smoke test'));
    throw new Error(`单文件版本不应发起非 /api/ 的 fetch：${url}`);
  },
  Promise, JSON, Object, Array, String, Number, Boolean, Set, Map, Math, Date, RegExp, Error,
};
sandbox.globalThis = sandbox;

// ── 执行 ──────────────────────────────────────────────────────
const errors = [];

// boot() 是 async 函数：必须等它 settle 再触发点击，
// 否则 pack 还是 null，报出的是测试时序错误，不是产品缺陷。
// 做法是把末尾的 boot(); 替换成挂到全局，然后 await 它。
// 源码末尾形如 "}\r\n\r\nboot();\n\n})();" —— 不能用 $ 锚定行尾
const patched = code.replace(/\bboot\(\)\s*;/, 'globalThis.__boot = boot();');
if (patched === code) {
  errors.push('未能定位末尾的 boot() 调用，冒烟测试无法等待初始化完成');
}
try {
  vm.runInNewContext(patched, sandbox, { timeout: 15000, filename: 'standalone-inline.js' });
  if (sandbox.__boot) await sandbox.__boot;
} catch (e) {
  errors.push(`脚本加载失败：${e.name}: ${e.message}`);
}

// 触发五步流程，暴露各屏渲染路径上的引用错误
const steps = ['toProbe', 'toCards', 'toSwitch', 'toNext'];
for (const sid of steps) {
  const h = handlers.get(sid);
  if (!h || !h.click) { errors.push(`${sid} 没有绑定 click，流程走不下去`); continue; }
  try {
    h.click({ target: { closest: () => null } });
  } catch (e) {
    errors.push(`${sid} 执行失败：${e.name}: ${e.message}`);
  }
}

// 条件切换的自由输入分支（上次出问题的也是这类后置路径）
const ib = handlers.get('irrelevantBtn');
if (ib && ib.click) {
  elements.irrelevantInput.value = '冒烟测试输入';
  try { ib.click({ target: { closest: () => null } }); }
  catch (e) { errors.push(`自由输入执行失败：${e.name}: ${e.message}`); }
}

// 重来按钮
const rb = handlers.get('restartBtn');
if (rb && rb.click) {
  try { rb.click({ target: { closest: () => null } }); }
  catch (e) { errors.push(`重来执行失败：${e.name}: ${e.message}`); }
}

if (errors.length) {
  console.error('单文件冒烟测试失败：');
  errors.forEach((e) => console.error('  -', e));
  process.exit(1);
}

if (htmlWrites < 8) {
  console.error(`渲染次数异常偏少（${htmlWrites}），各屏可能没有真正执行`);
  process.exit(1);
}

console.log(JSON.stringify({
  ok: true,
  executed: 'standalone inline script',
  stepsTriggered: steps.length + 2,
  renderCalls: htmlWrites,
  referenceErrors: 0,
}, null, 2));
