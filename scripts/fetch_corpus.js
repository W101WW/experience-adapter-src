/**
 * 语料获取（构建期运行，不在运行时调用）
 *
 * 使用官方 zhihu-cli 的「知乎搜索」能力，三路短词检索：
 *   ① 母问题与核心对比
 *   ② 反面切面（后悔/踩坑/劝退）
 *   ③ 机制切面（含金量/认可度/成本）
 *
 * 用法：
 *   node scripts/fetch_corpus.js                     # 用默认三路 query
 *   ZHIHU_CLI=<绝对路径> node scripts/fetch_corpus.js
 *
 * 产出：data/corpus_raw.json
 *
 * 注意：
 * - 额度查询（quota）有分钟级聚合延迟，不能作为调用前的守门器。
 *   这里改为本地计数 + 失败即停，不做轮询探测。
 * - 检索结果只做去重和落盘，不在此处做任何判断或改写。
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CLI = process.env.ZHIHU_CLI
  || (process.env.ZHIHU_CLI_HOME
    ? path.join(process.env.ZHIHU_CLI_HOME, 'current', process.platform === 'win32' ? 'zhihu-cli.exe' : 'zhihu-cli')
    : 'zhihu-cli');

const QUERIES = [
  { tag: 'core', q: '工作几年后辞职读研值得吗' },
  { tag: 'regret', q: '辞职读研 后悔 经验' },
  { tag: 'mechanism', q: '在职研究生 含金量 认可度' },
];

const COUNT = 10;

// 本地计数：不依赖 quota 的实时性
let calls = 0;
const MAX_CALLS = QUERIES.length;

async function searchZhihu(query) {
  if (calls >= MAX_CALLS) throw new Error('本地调用预算已用尽，停止检索');
  calls += 1;
  const { stdout } = await run(CLI, ['search', 'zhihu', '--query', query, '--count', String(COUNT)], {
    maxBuffer: 20 * 1024 * 1024,
  });
  const body = JSON.parse(stdout);
  if (body.Code !== 0) throw new Error(`检索失败：${body.Message}`);
  return body.Data.Items || [];
}

async function main() {
  const seen = new Map();

  for (const { tag, q } of QUERIES) {
    let items;
    try {
      items = await searchZhihu(q);
    } catch (err) {
      console.error(`[${tag}] 检索失败：${err.message}`);
      console.error('已有结果仍会落盘；前端在真实检索不可用时回退到既有语料。');
      break;
    }
    console.error(`[${tag}] ${q} → ${items.length} 条`);

    for (const it of items) {
      const key = it.ContentID || it.Url;
      if (!key) continue;
      if (seen.has(key)) {
        seen.get(key).queries.push(tag);
        continue;
      }
      seen.set(key, {
        id: key,
        content_type: it.ContentType,
        title: it.Title || '',
        author: it.AuthorSignature || '',
        url: it.Url || '',
        text: it.ContentText || '',
        vote: it.VoteUpCount,
        queries: [tag],
      });
    }
  }

  const docs = [...seen.values()];
  if (docs.length === 0) {
    console.error('没有取到任何语料，保留原有 data/corpus_raw.json 不变。');
    process.exit(1);
  }

  const out = path.join(ROOT, 'data/corpus_raw.json');
  fs.writeFileSync(out, JSON.stringify(docs, null, 1), 'utf8');

  // coverage 判定依据：ContentText 长度决定前端是否标注"基于摘要分析"
  const summaryOnly = docs.filter((d) => d.text.length < 200).length;
  console.log(JSON.stringify({
    ok: true,
    calls,
    unique: docs.length,
    summaryOnly,
    out: 'data/corpus_raw.json',
  }));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
