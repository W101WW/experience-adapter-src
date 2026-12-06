/**
 * 可点击性静态守卫。
 *
 * 真实鼠标点击的问题（元素被遮挡、按钮在视口外）只有浏览器能完整验证，
 * 但其中最致命的一类可以用静态检查拦住：
 *
 *   HTML 的 hidden 属性等价于 display:none，优先级最低。
 *   任何给同一元素声明 display 的类规则都会压掉它，
 *   导致"隐藏"元素仍在布局中拦截全页点击 —— 整个页面点不动。
 *
 * 这个 bug 我已经犯过一次，用 element.click() 测试完全发现不了。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const css = read('src/style.css');
const html = read('index.html');

test('[hidden] 必须有高优先级兜底规则', () => {
  assert.match(css, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/,
    'CSS 缺少 [hidden] { display: none !important }。'
    + '没有它，任何声明了 display 的类都会让 hidden 失效，隐藏元素仍会拦截点击。');
});

test('用 hidden 控制显隐的元素，其类规则若声明 display 必须被兜底覆盖', () => {
  // 收集 HTML 中用 hidden 控制的元素 id
  const hiddenIds = [...html.matchAll(/id="([\w-]+)"[^>]*\shidden/g)].map((m) => m[1]);
  assert.ok(hiddenIds.length > 0, '未找到任何 hidden 元素，检查失效');

  // 兜底规则存在即可保证它们都被覆盖；这里额外确认兜底出现在文件靠前位置，
  // 避免被后面同优先级规则影响（!important 已足够，但顺序能减少误解）
  const idx = css.indexOf('[hidden]');
  assert.ok(idx > -1 && idx < css.length * 0.3,
    '[hidden] 兜底规则应放在样式表靠前位置');
});

test('抽屉与遮罩都由 hidden 控制，不能只靠 class', () => {
  assert.match(html, /id="drawer"[^>]*\shidden/, '抽屉必须带 hidden 初始属性');
  assert.match(html, /id="drawerMask"[^>]*\shidden/, '遮罩必须带 hidden 初始属性');
});

test('第一屏不得把长列表直接铺开（会把行动按钮挤出视口）', () => {
  // 全部建议列表必须包在 details 里默认收起
  const overview = html.match(/<section class="stage" id="stage-overview">([\s\S]*?)<\/section>/);
  assert.ok(overview, '未找到概览屏');
  const body = overview[1];

  const pathListIdx = body.indexOf('id="pathList"');
  const detailsIdx = body.indexOf('<details');
  assert.ok(pathListIdx > -1, '未找到建议列表');
  assert.ok(detailsIdx > -1 && detailsIdx < pathListIdx,
    '建议列表必须包在 <details> 中默认收起，否则十几条内容会把下一步按钮推到视口外');
  assert.ok(!/<details[^>]*\sopen/.test(body),
    '折叠块不能默认展开');
});

test('行动按钮必须在折叠块之前（保证首屏可见）', () => {
  const overview = html.match(/<section class="stage" id="stage-overview">([\s\S]*?)<\/section>/)[1];
  const btnIdx = overview.indexOf('id="toProbe"');
  const detailsIdx = overview.indexOf('<details');
  assert.ok(btnIdx > -1 && detailsIdx > -1);
  assert.ok(btnIdx < detailsIdx,
    '下一步按钮应排在折叠块之前，否则展开列表时按钮会被推走');
});

test('不使用 sticky 定位按钮条（会遮挡内容最后一个可点元素）', () => {
  const m = css.match(/\.stage-actions\s*\{[^}]*\}/);
  assert.ok(m, '未找到 .stage-actions 规则');
  assert.ok(!/position:\s*sticky/.test(m[0]),
    '.stage-actions 不应用 sticky：它会盖住紧邻其上方的选项，真实鼠标点不到');
});
