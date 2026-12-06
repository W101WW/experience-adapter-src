/**
 * 真实鼠标点击冒烟测试。
 *
 * 为什么必须有这个：
 *   之前的测试用 element.click() 直接调 DOM 方法，绕过了浏览器的命中测试。
 *   结果两类致命问题全部漏过：
 *     1. hidden 属性被 CSS 的 display 声明压掉，"隐藏"的抽屉仍在拦截全页点击
 *     2. 行动按钮被 5000px 长列表推到视口外，用户根本看不见
 *   这两种情况下 .click() 都能"成功"，但真人点不动。
 *
 *   本脚本用 Playwright 的 locator.click()，它会强制检查：
 *   元素可见、可用、稳定、未被遮挡、滚动到视口内。任何一项不满足就失败。
 *
 * 用法：node scripts/click_through.mjs <url>
 */

const URL_ARG = process.argv[2];
if (!URL_ARG) {
  console.error('用法：node scripts/click_through.mjs http://127.0.0.1:PORT/经验适配器.html');
  process.exit(1);
}

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('未安装 playwright，跳过真实点击测试。');
  console.error('这不代表通过——提交前必须在真实浏览器里手动点一遍。');
  process.exit(2);
}

const CLICK_TIMEOUT = 4000;
const results = [];
const fail = (name, err) => results.push({ name, ok: false, err: String(err).split('\n')[0] });
const pass = (name) => results.push({ name, ok: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

async function click(name, selector) {
  try {
    await page.locator(selector).first().click({ timeout: CLICK_TIMEOUT });
    pass(name);
    return true;
  } catch (e) { fail(name, e); return false; }
}

/** 检查元素是否真的落在滚动容器的可视区域内 */
async function assertInViewport(name, selector, containerSel) {
  try {
    const ok = await page.evaluate(([sel, csel]) => {
      const el = document.querySelector(sel);
      const box = document.querySelector(csel);
      if (!el || !box) return false;
      const r = el.getBoundingClientRect(), c = box.getBoundingClientRect();
      return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
    }, [selector, containerSel]);
    ok ? pass(name) : fail(name, '元素不在可视区域内，用户需要滚动才能看到');
  } catch (e) { fail(name, e); }
}

await page.goto(URL_ARG, { waitUntil: 'load' });

// ── 页面首屏：入口条必须可点 ──────────────────────────────
await click('页面：点第一条答案的入口条', '.zh-answer:first-child .adapt-entry');
await click('页面：点第二条答案的入口条（先关抽屉）', '#closeDrawer');
await click('页面：第二条入口条', '.zh-answer:nth-child(2) .adapt-entry');
await click('页面：切换到买房场景（先关抽屉）', '#closeDrawer');
await click('页面：买房场景按钮', '.pack-btn[data-pack="housing"]');
await click('页面：切回读研场景', '.pack-btn[data-pack="study"]');

// ── 抽屉五步流程 ─────────────────────────────────────────
await click('① 打开抽屉', '.zh-answer:first-child .adapt-entry');
await page.waitForTimeout(400);
await click('① 展开「全部建议」折叠块', '.all-paths > summary');
await click('① 收起折叠块', '.all-paths > summary');
await click('① 下一步按钮', '#toProbe');

await click('② 第一题选项', '.opt[data-field="target_role_requires_degree"][data-value="yes"]');
await click('② 第二题选项', '.opt[data-field="income_interruptible"][data-value="yes"]');
await click('② 第三题选项', '.opt[data-field="goal_type"][data-value="credential"]');
await click('② 展开补充条件', '.more-probe > summary');
await click('② 下一步按钮', '#toCards');

await click('③ 下一步按钮', '#toSwitch');

await click('④ 预置切换项', '.switch-btn[data-idx="0"]');
try {
  await page.locator('#irrelevantInput').fill('我比较喜欢南方城市', { timeout: CLICK_TIMEOUT });
  pass('④ 自由输入框可输入');
} catch (e) { fail('④ 自由输入框可输入', e); }
await click('④ 提交无关信息', '#irrelevantBtn');
await click('④ 下一步按钮', '#toNext');

// ── 步骤条回跳 ───────────────────────────────────────────
await click('步骤条：回到③', '.step[data-step="cards"]');
await click('步骤条：回到①', '.step[data-step="overview"]');

// ── 按钮可见性（真实用户能否看到）────────────────────────
await assertInViewport('① 下一步按钮在可视区内', '#toProbe', '.drawer-body');

// ── 收尾按钮 ─────────────────────────────────────────────
await click('重来按钮', '#restartBtn');
await click('关闭抽屉', '#closeDrawer');

// 关闭后页面必须重新可点（验证 hidden 真的生效）
await click('关闭后页面仍可点', '.pack-btn[data-pack="housing"]');

// ── 移动端宽度复测 ───────────────────────────────────────
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(URL_ARG, { waitUntil: 'load' });
await click('移动端：入口条可点', '.zh-answer:first-child .adapt-entry');
await page.waitForTimeout(400);
await click('移动端：下一步按钮可点', '#toProbe');
await click('移动端：选项可点', '.opt[data-field="target_role_requires_degree"][data-value="yes"]');

await browser.close();

// ── 汇总 ─────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok);
console.log(`真实点击测试：${results.length - failed.length}/${results.length} 通过`);
if (consoleErrors.length) {
  console.error(`\n控制台错误 ${consoleErrors.length} 条：`);
  consoleErrors.slice(0, 5).forEach((e) => console.error('  -', e));
}
if (failed.length) {
  console.error('\n失败项：');
  failed.forEach((r) => console.error(`  ✗ ${r.name}\n      ${r.err}`));
  process.exit(1);
}
if (consoleErrors.length) process.exit(1);
console.log('全部可点，无控制台错误。');
