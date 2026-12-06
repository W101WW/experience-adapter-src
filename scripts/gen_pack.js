/**
 * 领域包生成器：任意题目 → 可用的领域包
 *
 * 用法：
 *   node scripts/gen_pack.js "要不要考公务员"
 *   node scripts/gen_pack.js "要不要考公务员" --id civil --count 8
 *
 * 流程（五步，第 2/3/4 步并发）：
 *   1. 三路检索（zhihu-cli）
 *   2. 逐条抽取前提      ← 可并发
 *   3. 聚类成条件字典
 *   4. 把每条前提映射到字典 ← 可并发
 *   5. 校验 + 落盘
 *
 * 关键设计：
 *   字段名不由模型自由命名。模型只给 kind + slug，
 *   脚本负责拼装、去重、校验取值域。这样判定层的
 *   dependsOn / changed ∩ dependsOn 在任意新包上都成立。
 *
 * 无模型 key 时自动走确定性回退，产物标 source=deterministic，
 * 不会假装是模型生成的。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { MODE, describeMode, chat, parseJSON, pool } from './generator/llm.js';
import {
  EXTRACT_SYSTEM, extractUser,
  CLUSTER_SYSTEM, clusterUser,
  MAP_SYSTEM, mapUser,
} from './generator/prompt.js';
import {
  deterministicExtract, deterministicCluster, deterministicMap,
} from './generator/deterministic.js';
import { KIND, DISPLAY_ONLY } from '../src/core/types.js';
import { status } from '../src/core/judge.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CLI = process.env.ZHIHU_CLI
  || (process.env.ZHIHU_CLI_HOME
    ? path.join(process.env.ZHIHU_CLI_HOME, 'current',
      process.platform === 'win32' ? 'zhihu-cli.exe' : 'zhihu-cli')
    : 'zhihu-cli');

const VALID_KINDS = new Set(Object.values(KIND));
const log = (...a) => console.error(...a);

// ── 参数 ──────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const question = argv.find((a) => !a.startsWith('--'));
if (!question) {
  console.error('用法：node scripts/gen_pack.js "你的问题" [--id 包名] [--count 条数]');
  process.exit(1);
}
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] ? argv[i + 1] : dflt;
};
const COUNT = Math.max(3, Math.min(12, Number(flag('count', 8))));
const PACK_ID = flag('id', `gen_${Date.now().toString(36)}`);

// ── 1. 检索 ───────────────────────────────────────────────────
/** 从题目派生三路短词：母问题、反面、机制 */
function buildQueries(q) {
  const core = q.replace(/[？?。！!,，]/g, '').trim();
  return [
    { tag: 'core', q: core },
    { tag: 'regret', q: `${core} 后悔 踩坑` },
    { tag: 'mechanism', q: `${core} 成本 值不值` },
  ];
}

async function searchZhihu(q, n) {
  const { stdout } = await run(
    CLI, ['search', 'zhihu', '--query', q, '--count', String(n)],
    { maxBuffer: 20 * 1024 * 1024 },
  );
  const body = JSON.parse(stdout);
  if (body.Code !== 0) throw new Error(`检索失败：${body.Message}`);
  return body.Data?.Items || [];
}

async function retrieve(q) {
  const queries = buildQueries(q);
  const t0 = Date.now();
  const settled = await Promise.allSettled(
    queries.map(({ q: query }) => searchZhihu(query, 10)),
  );

  const seen = new Map();
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      log(`  [${queries[i].tag}] 失败：${r.reason?.message ?? r.reason}`);
      return;
    }
    log(`  [${queries[i].tag}] ${queries[i].q} → ${r.value.length} 条`);
    for (const it of r.value) {
      const key = it.ContentID || it.Url;
      if (!key || seen.has(key)) continue;
      seen.set(key, {
        id: key,
        title: (it.Title || '').replace(/ - 知乎$/, ''),
        author: it.AuthorSignature || '',
        url: it.Url || '',
        text: it.ContentText || '',
      });
    }
  });

  // 正文越长越可能含完整论证；取前 COUNT 条
  const docs = [...seen.values()]
    .filter((d) => d.url && d.text.length >= 120)
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, COUNT);

  log(`  去重后 ${seen.size} 条，取正文最长的 ${docs.length} 条（${Date.now() - t0}ms）`);
  return docs;
}

// ── 2. 抽取 ───────────────────────────────────────────────────
async function extractOne(doc) {
  if (MODE !== 'llm') return deterministicExtract(doc);
  const raw = await chat(
    EXTRACT_SYSTEM,
    extractUser(doc.title, doc.author, doc.text),
    { json: true, maxTokens: 900, temperature: 0.15 },
  );
  const o = parseJSON(raw);
  return {
    claim: String(o.claim || '').slice(0, 80),
    preconditions: (o.preconditions || [])
      .filter((p) => VALID_KINDS.has(p.kind) && p.slug)
      .slice(0, 4)
      .map((p) => ({
        kind: p.kind,
        slug: String(p.slug).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40),
        label: String(p.label || '').slice(0, 16),
        hold: String(p.hold || '').slice(0, 60),
        expect: String(p.expect || '').slice(0, 20),
      })),
    costs: (o.costs || []).slice(0, 2).map((c) => String(c).slice(0, 30)),
    tradeoffAxis: o.tradeoffAxis && o.tradeoffAxis !== 'null' ? o.tradeoffAxis : null,
    sampleKind: ['success', 'failure', 'mechanism', 'marketing'].includes(o.sampleKind)
      ? o.sampleKind : 'mechanism',
    counterexample: o.counterexample && o.counterexample !== 'null'
      ? String(o.counterexample).slice(0, 200) : null,
    authorSelfStated: o.authorSelfStated && o.authorSelfStated !== 'null'
      ? String(o.authorSelfStated).slice(0, 80) : null,
  };
}

// ── 3. 聚类 ───────────────────────────────────────────────────
async function cluster(extracted) {
  if (MODE !== 'llm') return deterministicCluster(extracted);
  const raw = await chat(CLUSTER_SYSTEM, clusterUser(extracted),
    { json: true, maxTokens: 1800, temperature: 0.1 });
  const o = parseJSON(raw);
  return { fields: o.fields || [] };
}

/** 规范化字段表：这是保证判定层可用的关键一步 */
function normalizeFields(fields) {
  const out = [];
  const used = new Set();

  for (const f of fields) {
    if (!VALID_KINDS.has(f.kind)) continue;
    let slug = String(f.slug || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
    if (!slug) continue;
    if (used.has(slug)) continue;      // 同名直接丢，不生成 slug_2 这种脆弱后缀
    used.add(slug);

    const isNumber = f.input === 'number';
    let options;
    if (!isNumber) {
      const seen = new Set();
      options = (f.options || [])
        .map((o) => ({
          value: String(o.value || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 24),
          label: String(o.label || '').slice(0, 14),
        }))
        .filter((o) => o.value && o.label && !seen.has(o.value) && seen.add(o.value))
        .slice(0, 4);
      if (options.length < 2) continue;  // 选项不足无法判定，丢掉
    }

    out.push({
      key: slug,
      kind: f.kind,
      label: String(f.label || slug).slice(0, 16),
      question: String(f.question || `${f.label}？`).slice(0, 40),
      ...(isNumber
        ? { input: 'number', unit: String(f.unit || '').slice(0, 6) }
        : { options }),
      // 被几篇回答依赖：界面上用来说明这个条件为什么被问
      ...(f._support ? { support: f._support } : {}),
    });
    if (out.length >= 12) break;
  }
  return out;
}

// ── 4. 映射 ───────────────────────────────────────────────────
async function mapOne(fieldDict, card) {
  if (MODE !== 'llm') {
    const dict = fieldDict.map((f) => ({ ...f, slug: f.key }));
    return deterministicMap(dict, card.preconditions);
  }
  const dict = fieldDict.map((f) => ({ ...f, slug: f.key }));
  const raw = await chat(MAP_SYSTEM, mapUser(dict, card.preconditions, card.claim),
    { json: true, maxTokens: 700, temperature: 0.1 });
  const o = parseJSON(raw);
  const byKey = new Map(fieldDict.map((f) => [f.key, f]));

  const pre = (o.preconditions || []).map((p) => {
    const meta = byKey.get(p.field);
    if (!meta) return null;
    if (!['eq', 'neq', 'in', 'gte', 'lte'].includes(p.op)) return null;

    let value = p.value;
    if (p.op === 'in') {
      if (!Array.isArray(value)) value = [value];
      value = value.map(String);
      if (meta.options) {
        const pool2 = new Set(meta.options.map((x) => x.value));
        value = value.filter((v) => pool2.has(v));
        if (!value.length) return null;
      }
    } else {
      value = String(value);
      if (meta.options && !meta.options.some((x) => x.value === value)) return null;
    }
    return {
      field: p.field, op: p.op, value,
      necessity: p.necessity === 'hard' ? 'hard' : 'soft',
    };
  }).filter(Boolean);

  return { preconditions: pre, unmapped: (o.unmapped || []).map(String).slice(0, 3) };
}

// ── 5. 组装 ───────────────────────────────────────────────────
function pickCoreFields(fields, cards) {
  // 核心三问：按"被依赖次数 × 覆盖不同 kind"挑，保证能呈现多类分歧
  const freq = new Map();
  for (const c of cards) {
    for (const p of c.preconditions) freq.set(p.field, (freq.get(p.field) || 0) + 1);
  }
  const sorted = [...fields].sort((a, b) => (freq.get(b.key) || 0) - (freq.get(a.key) || 0));
  const chosen = [];
  const kinds = new Set();
  for (const f of sorted) {
    if (chosen.length >= 3) break;
    if (!kinds.has(f.kind)) { chosen.push(f.key); kinds.add(f.kind); }
  }
  for (const f of sorted) {
    if (chosen.length >= 3) break;
    if (!chosen.includes(f.key)) chosen.push(f.key);
  }
  return chosen;
}

/**
 * 构造切换项。
 *
 * 要求比"字段被依赖"更严：必须真的能让某张卡的状态翻转。
 * 否则用户点了，四类变化全是 0，演示就废了。
 * 所以这里实际试算每个候选取值，只保留能产生状态变化的。
 */
function buildSwitches(fields, cards, judge) {
  const depended = new Set(cards.flatMap((c) => c.preconditions.map((p) => p.field)));
  const fi = Object.fromEntries(fields.map((f) => [f.key, f]));

  // 基线：每个字段取第一个选项
  const base = {};
  for (const f of fields) base[f.key] = f.input === 'number' ? 12 : f.options[0].value;

  const candidates = [];
  for (const f of fields) {
    if (!depended.has(f.key) || !f.options) continue;
    for (const opt of f.options) {
      if (opt.value === base[f.key]) continue;
      const next = { ...base, [f.key]: opt.value };
      // 统计有多少张卡的状态真的变了
      let flips = 0;
      for (const c of cards) {
        if (judge.status(c, base) !== judge.status(c, next)) flips += 1;
      }
      if (flips > 0) {
        candidates.push({
          flips,
          label: `如果「${f.label}」变成「${opt.label}」`,
          patch: { [f.key]: opt.value },
          field: f.key,
        });
      }
    }
  }

  // 按影响力排序，同一字段只保留最有效的一个
  candidates.sort((a, b) => b.flips - a.flips);
  const out = [];
  const usedFields = new Set();
  for (const c of candidates) {
    if (out.length >= 3) break;
    if (usedFields.has(c.field)) continue;
    usedFields.add(c.field);
    out.push({ label: c.label, patch: c.patch });
  }
  return out;
}

function buildNextTasks(questionText, fields) {
  const unver = fields.filter((f) => f.kind === KIND.FACT).slice(0, 2);
  const tasks = [];
  if (unver.length) {
    tasks.push({
      matchField: unver[0].key,
      title: `去核实「${unver[0].label}」的真实情况`,
      body: '这一项是可以查证的事实，它的真伪直接改变上面多条建议的适用性。',
      steps: [
        `找 2–3 个一手来源，确认「${unver[0].label}」当前的实际标准`,
        '把查到的结果和你现在的假设对一下，看差多少',
        '如果差距很大，上面标为"部分可借鉴"的建议需要重新核对',
      ],
    });
  }
  tasks.push({
    matchField: null,
    title: '把最影响判断的那个条件先查清楚',
    body: `与其继续翻"${questionText}"的各种说法，不如去确认一件能改变结论的事。`,
    steps: [
      '从上面标为"尚待核实"的条件里挑一个最关键的',
      '找可核查的一手资料或当事人确认它',
      '回来重新走一遍，看哪些建议的状态变了',
    ],
  });
  return tasks;
}

// ── 主流程 ────────────────────────────────────────────────────
async function main() {
  const T0 = Date.now();
  const modeInfo = describeMode();
  log(`\n题目：${question}`);
  log(`模式：${modeInfo.mode}${modeInfo.mode === 'llm' ? ` (${modeInfo.model})` : ''}`);
  if (modeInfo.mode === 'deterministic') log(`      ${modeInfo.reason}`);

  log('\n[1/5] 检索');
  const docs = await retrieve(question);
  if (docs.length < 3) {
    console.error(`\n只取到 ${docs.length} 条有效语料，不足以生成领域包（至少 3 条）。`);
    process.exit(1);
  }
  const tRetrieve = Date.now();

  log(`\n[2/5] 抽取前提（并发 ${Math.min(6, docs.length)}）`);
  const exRes = await pool(docs, 6, (d) => extractOne(d));
  const extracted = [];
  exRes.forEach((r, i) => {
    if (!r.ok) { log(`  ✗ 第${i + 1}条：${r.error}`); return; }
    extracted.push({ ...r.value, _doc: docs[i] });
  });
  log(`  成功 ${extracted.length}/${docs.length} 条`);
  if (extracted.length < 3) { console.error('\n抽取成功数不足 3 条，终止。'); process.exit(1); }
  const tExtract = Date.now();

  log('\n[3/5] 聚类成条件字典');
  const clustered = await cluster(extracted);
  const fields = normalizeFields(clustered.fields);
  log(`  得到 ${fields.length} 个字段：${fields.map((f) => `${f.key}[${f.kind}]`).join(', ')}`);
  if (fields.length < 2) { console.error('\n字段数不足 2，无法判定，终止。'); process.exit(1); }
  const tCluster = Date.now();

  log(`\n[4/5] 映射前提到字段（并发 ${Math.min(6, extracted.length)}）`);
  const mapRes = await pool(extracted, 6, (c) => mapOne(fields, c));
  const cards = [];
  mapRes.forEach((r, i) => {
    const src = extracted[i];
    const m = r.ok ? r.value : { preconditions: [], unmapped: ['映射失败'] };
    const hasUnmapped = m.unmapped.length > 0;
    cards.push({
      id: `${PACK_ID}-${String(cards.length + 1).padStart(2, '0')}`,
      claim: src.claim,
      source: {
        url: src._doc.url, title: src._doc.title,
        author: src._doc.author, corpusId: src._doc.id,
      },
      authorSelfStated: src.authorSelfStated,
      evidence: [{ text: src._doc.text.slice(0, 220) }],
      // 有未映射前提时不保留可判定前提：判断依据不完整就不参与判定
      preconditions: hasUnmapped ? [] : m.preconditions,
      unmappedPreconditions: m.unmapped,
      costs: src.costs,
      tradeoffAxis: src.tradeoffAxis,
      counterexample: src.counterexample
        ? { text: src.counterexample, corpusIndex: i } : null,
      factualClaims: [],
      coverage: src._doc.text.length >= 250 ? 'full_text' : 'summary_only',
      sampleKind: src.sampleKind,
      topic: '自动生成',
      sourceTextLength: src._doc.text.length,
    });
  });
  const tMap = Date.now();

  log('\n[5/5] 校验并落盘');
  const coreFields = pickCoreFields(fields, cards);
  const switches = buildSwitches(fields, cards, { status });
  const nextTasks = buildNextTasks(question, fields);

  const errors = [];
  const byKey = new Map(fields.map((f) => [f.key, f]));
  for (const c of cards) {
    for (const p of c.preconditions) {
      const meta = byKey.get(p.field);
      if (!meta) { errors.push(`${c.id}: 字段 ${p.field} 不在字典中`); continue; }
      if (meta.kind === DISPLAY_ONLY) errors.push(`${c.id}: 引用了仅展示字段`);
    }
    if (c.unmappedPreconditions.length && c.preconditions.length) {
      errors.push(`${c.id}: 既有未映射前提又有可判定前提`);
    }
  }
  if (!switches.length) errors.push('没有可用的切换项：没有字段被任何卡片依赖');
  if (errors.length) {
    console.error('\n校验失败：');
    errors.forEach((e) => console.error('  -', e));
    process.exit(1);
  }

  const pack = {
    id: PACK_ID,
    name: question.slice(0, 10),
    question,
    source: MODE === 'llm' ? 'llm' : 'deterministic',
    generatedAt: new Date().toISOString(),
    mockPage: {
      questionTitle: question.endsWith('？') ? question : `${question}？`,
      questionMeta: `${cards.length} 条材料 · 自动生成`,
      questionBody: `这是针对「${question}」现场检索并生成的检查器。`
        + `${MODE === 'llm' ? '前提由模型抽取' : '前提由规则抽取'}，共 ${fields.length} 个判定条件。`,
    },
    fields,
    coreFields,
    switches,
    nextTasks,
    caveat: `这个检查器是针对「${question}」自动生成的，字段表由检索到的 ${cards.length} 条回答反推而来。`
      + '它只做前提核对，不替你做决定。',
  };

  const outDir = path.join(ROOT, 'data/generated');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${PACK_ID}.json`);
  fs.writeFileSync(file, JSON.stringify({
    meta: {
      packId: PACK_ID, question, source: pack.source,
      generatedAt: pack.generatedAt,
      cardCount: cards.length, fieldCount: fields.length,
      timing: {
        retrieveMs: tRetrieve - T0,
        extractMs: tExtract - tRetrieve,
        clusterMs: tCluster - tExtract,
        mapMs: tMap - tCluster,
        totalMs: Date.now() - T0,
      },
      note: pack.source === 'llm'
        ? '前提由模型抽取，字段名经脚本规范化与校验。'
        : '前提由确定性规则抽取（未配置模型 key），不等同于模型理解。',
    },
    pack,
    cards,
  }, null, 2), 'utf8');

  const totalMs = Date.now() - T0;
  console.log(JSON.stringify({
    ok: true,
    packId: PACK_ID,
    source: pack.source,
    cards: cards.length,
    fields: fields.map((f) => `${f.key}[${f.kind}]`),
    coreFields,
    switches: switches.map((s) => s.label),
    timing: {
      检索: `${tRetrieve - T0}ms`,
      抽取: `${tExtract - tRetrieve}ms`,
      聚类: `${tCluster - tExtract}ms`,
      映射: `${tMap - tCluster}ms`,
      总计: `${totalMs}ms`,
    },
    file: `data/generated/${PACK_ID}.json`,
  }, null, 2));
}

main().catch((e) => {
  console.error('\n生成失败：', e.message);
  process.exit(1);
});
