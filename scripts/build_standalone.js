/**
 * 构建自包含单文件 HTML。
 *
 * 为什么需要它：
 *   index.html 用了 ES modules 和 fetch，这两样在 file:// 协议下都被浏览器拦截。
 *   直接双击打开必然白屏。评委点开一个链接或下载一个文件时，不该还要先跑服务器。
 *
 * 做法：
 *   把 core 模块、领域包、卡片 JSON 全部内联进一个 HTML，
 *   去掉 import/export，fetch 换成读内联常量。
 *   产出的文件没有任何外部依赖，双击即用。
 *
 * 用法：node scripts/build_standalone.js
 * 产出：经验适配器.html
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** 去掉 ESM 语法，让模块能按顺序拼进同一个作用域 */
function stripModuleSyntax(src) {
  return src
    // import ... from '...';  （含多行）
    .replace(/^import\s[\s\S]*?from\s*['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^import\s*['"][^'"]+['"]\s*;?\s*$/gm, '')
    // export default X  →  const __default_X
    .replace(/^export\s+default\s+/gm, 'var __DEFAULT__ = ')
    // export const / function / class  →  去掉 export
    .replace(/^export\s+(const|let|var|function|class|async)\s/gm, '$1 ')
    // export { ... };
    .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, '')
    .trim();
}

/**
 * 领域包是 export default 对象，转成命名常量。
 * 注意：stripModuleSyntax 产出的 `var __DEFAULT__ =` 前面通常还有注释块，
 * 所以这里不能用 ^ 锚定开头。
 */
function packToConst(src, name) {
  const stripped = stripModuleSyntax(src);
  if (!stripped.includes('var __DEFAULT__ =')) {
    throw new Error(`${name}: 未找到 export default，无法转换`);
  }
  return stripped.replace('var __DEFAULT__ =', `const ${name} =`);
}

// ── 读取各部分 ────────────────────────────────────────────────
const types = stripModuleSyntax(read('src/core/types.js'));
const judge = stripModuleSyntax(read('src/core/judge.js'));

/**
 * render.js 用 `status as statusOf` 重命名导入。
 * 去掉 import 后这个别名就不存在了，必须显式补一行等价声明，
 * 否则运行时报 "statusOf is not defined"。
 */
const RENAMED_IMPORTS = [
  { alias: 'statusOf', original: 'status' },
];

function collectAliases(src) {
  const found = [];
  const re = /\b(\w+)\s+as\s+(\w+)\b/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    // 只收集 import 语句里的别名
    const head = src.slice(0, m.index);
    const lastImport = head.lastIndexOf('import');
    const lastSemicolon = head.lastIndexOf(';');
    if (lastImport > lastSemicolon) found.push({ original: m[1], alias: m[2] });
  }
  return found;
}

const renderRaw = read('src/core/render.js');
const aliases = collectAliases(renderRaw);
for (const a of aliases) {
  if (!RENAMED_IMPORTS.some((r) => r.alias === a.alias && r.original === a.original)) {
    console.error(`render.js 出现未登记的重命名导入：${a.original} as ${a.alias}`);
    console.error('请在 RENAMED_IMPORTS 中补充，否则单文件版本会在运行时报未定义。');
    process.exit(1);
  }
}
const aliasShims = RENAMED_IMPORTS
  .map((r) => `const ${r.alias} = ${r.original};  // 还原 import 别名`)
  .join('\n');

const render = `${aliasShims}\n\n${stripModuleSyntax(renderRaw)}`;
const studyPack = packToConst(read('src/packs/study.js'), 'STUDY_PACK');
const housingPack = packToConst(read('src/packs/housing.js'), 'HOUSING_PACK');

const studyData = read('data/packs/study.json');
const housingData = read('data/packs/housing.json');

/**
 * 生成包也必须内联。
 * 单文件在 file:// 下不能发请求，否则现场生成的场景一个都加载不到。
 */
const GEN_DIR = path.join(ROOT, 'data/generated');
const genPacks = {};
if (fs.existsSync(GEN_DIR)) {
  for (const f of fs.readdirSync(GEN_DIR)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(GEN_DIR, f), 'utf8'));
      if (d?.pack?.id && Array.isArray(d.cards)) genPacks[d.pack.id] = d;
    } catch (e) {
      console.error(`跳过无法解析的生成包 ${f}：${e.message}`);
    }
  }
}

const css = read('src/style.css');

// main.js：去掉 import，把 fetch 换成内联数据
let main = stripModuleSyntax(read('src/main.js'));
main = main
  .replace(
    /const BUILTIN_PACKS = \{ study: studyPack, housing: housingPack \};/,
    'const BUILTIN_PACKS = { study: STUDY_PACK, housing: HOUSING_PACK };',
  )
  .replace(
    /const res = await fetch\(`\.\/data\/packs\/\$\{id\}\.json`\);\s*\n\s*if \(!res\.ok\) throw new Error\(`领域包 \$\{id\} 加载失败`\);\s*\n\s*cards = \(await res\.json\(\)\)\.cards;/,
    'cards = INLINE_DATA[id].cards;',
  );

/**
 * 生成包的加载函数整体换成读内联常量。
 * 用花括号配平来定位函数体，不用正则 —— 跨行正则在这里很容易写错，
 * 而且函数体内部本身含有大括号。
 */
{
  const head = 'async function loadGeneratedIndex()';
  const at = main.indexOf(head);
  if (at > -1) {
    const open = main.indexOf('{', at);
    let depth = 0;
    let close = -1;
    for (let i = open; i < main.length; i += 1) {
      if (main[i] === '{') depth += 1;
      else if (main[i] === '}') {
        depth -= 1;
        if (depth === 0) { close = i + 1; break; }
      }
    }
    if (close > -1) {
      const replacement = [
        'async function loadGeneratedIndex() {',
        '  for (const [id, d] of Object.entries(INLINE_GENERATED)) {',
        '    GENERATED_PACKS[id] = { ...d.pack, _cards: d.cards, _meta: d.meta };',
        '  }',
        '}',
      ].join('\n');
      main = main.slice(0, at) + replacement + main.slice(close);
    }
  }
}

// /api/ 的 fetch 是现场生成路由，仅在有后端时生效；
// 单文件模式下 startLiveGenerate 的 catch 分支会回退到预置场景，不影响 file:// 使用。
const badFetch = main.split('\n').filter((l) => l.includes('fetch(') && !l.includes('/api/'));
if (badFetch.length) {
  console.error('单文件版本仍存在非 /api/ 的 fetch 调用，file:// 下会失败：');
  console.error(badFetch.join('\n'));
  process.exit(1);
}
if (/^\s*(import|export)\s/m.test(`${types}\n${judge}\n${render}\n${main}`)) {
  console.error('仍残留 ESM 语法，拼接后会语法错误');
  process.exit(1);
}

// index.html：取出 body 内容，去掉外链
const html = read('index.html');
const bodyMatch = html.match(/<body>([\s\S]*?)<script type="module"/);
if (!bodyMatch) { console.error('无法从 index.html 提取 body'); process.exit(1); }
const bodyInner = bodyMatch[1].trim();

const title = '这条回答适合你吗 · 建议前提检查';

const out = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<!--
  自包含单文件版本：代码与数据全部内联，无外部依赖。
  双击即可打开，不需要本地服务器。
  由 scripts/build_standalone.js 从 src/ 生成，不要直接编辑此文件。
  构建时间：${new Date().toISOString()}
-->
<style>
${css}
</style>
</head>
<body>
${bodyInner}

<script>
"use strict";
(function () {

// ══ 内联数据（构建期固化，运行时不发任何请求） ══════════════
const INLINE_DATA = {
  study: ${studyData.trim()},
  housing: ${housingData.trim()}
};

// 现场生成的领域包（构建时固化，运行时零请求）
const INLINE_GENERATED = ${JSON.stringify(genPacks)};

// ══ src/core/types.js ═══════════════════════════════════════
${types}

// ══ src/core/judge.js ═══════════════════════════════════════
${judge}

// ══ src/core/render.js ══════════════════════════════════════
${render}

// ══ src/packs/study.js ══════════════════════════════════════
${studyPack}

// ══ src/packs/housing.js ════════════════════════════════════
${housingPack}

// ══ src/main.js ═════════════════════════════════════════════
${main}

})();
</script>
</body>
</html>
`;

// 同时写中文名和纯 ASCII 名两份：
// 中文文件名在部分系统/浏览器双击打开时会出现路径解析问题，
// ASCII 名是不依赖任何编码假设的兜底入口。
const targets = [
  path.join(ROOT, 'demo.html'),
  path.join(ROOT, '经验适配器.html'),
];
for (const t of targets) fs.writeFileSync(t, out, 'utf8');

const bytes = Buffer.byteLength(out, 'utf8');
console.log(JSON.stringify({
  ok: true,
  files: targets.map((t) => path.basename(t)),
  sizeKB: Math.round(bytes / 1024),
  inlinedPacks: ['study', 'housing'],
  cards: {
    study: JSON.parse(studyData).cards.length,
    housing: JSON.parse(housingData).cards.length,
  },
  externalRequests: 0,
}, null, 2));
