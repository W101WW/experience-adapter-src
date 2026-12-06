/**
 * 现场生成流水线测试。
 *
 * 为什么必须有：
 *   这段逻辑只在真正发请求时才会执行，而凭据随时可能失效。
 *   注入 mock 语料让整条流水线在离线、无凭据的情况下也能被验证 ——
 *   否则"现场生成"这个核心卖点等于从未被测过。
 *
 * 覆盖：抽取 / 聚类 / 映射 / 切换项有效性 / 判定可用性 / 降级路径
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const gen = require(path.join(ROOT, 'dist-deploy/generator.js'));

const {
  DIMENSIONS, detExtract, detCluster, detMap, simpleStatus, pickCore, generate,
} = gen;

// ── mock 语料 ────────────────────────────────────────────────
// 刻意覆盖多个维度、含反例句、含失败样本和营销样本，
// 让流水线各分支都被走到。
const CORPUS = JSON.parse(
  readFileSync(path.join(ROOT, 'scripts/fixtures/corpus.json'), 'utf8'),
);

const mockSearch = async () => CORPUS;
const silent = () => {};

function collect() {
  const events = [];
  return { sse: (e, d) => events.push({ e, d }), events };
}

// ── 抽取 ─────────────────────────────────────────────────────
test('抽取：每篇语料都能得到主张', () => {
  for (const doc of CORPUS) {
    const r = detExtract(doc);
    assert.ok(r.claim && r.claim.length >= 8, `${doc.id} 主张过短：${r.claim}`);
  }
});

test('抽取：前提来自预定义维度，不是句子切片', () => {
  const keys = new Set(DIMENSIONS.map((d) => d.key));
  for (const doc of CORPUS) {
    for (const p of detExtract(doc).preconditions) {
      assert.ok(keys.has(p.slug), `${doc.id} 出现了不在词表里的字段：${p.slug}`);
    }
  }
});

test('抽取：样本类型能区分失败与营销', () => {
  const kinds = CORPUS.map((d) => detExtract(d).sampleKind);
  assert.ok(kinds.includes('marketing'), '营销样本未被识别');
  assert.ok(kinds.includes('failure') || kinds.includes('success'), '经历类样本未被识别');
});

// ── 聚类 ─────────────────────────────────────────────────────
test('聚类：得到足够的判定字段', () => {
  const fields = detCluster(CORPUS.map(detExtract));
  assert.ok(fields.length >= 3, `字段太少：${fields.length}`);
  for (const f of fields) {
    assert.ok(f.question && f.options?.length >= 2, `${f.key} 缺少可答选项`);
  }
});

test('聚类：字段覆盖多类前提，不只问一类', () => {
  const fields = detCluster(CORPUS.map(detExtract));
  const kinds = new Set(fields.map((f) => f.kind));
  assert.ok(kinds.size >= 2, `只覆盖了 ${[...kinds]} 一类前提`);
});

// ── 映射 ─────────────────────────────────────────────────────
test('映射：前提能落到字段上，不大面积失配', () => {
  const extracted = CORPUS.map(detExtract);
  const fields = detCluster(extracted);
  let mappedTotal = 0; let unmappedTotal = 0;
  for (const src of extracted) {
    const m = detMap(fields, src.preconditions);
    mappedTotal += m.preconditions.length;
    unmappedTotal += m.unmapped.length;
  }
  assert.ok(mappedTotal > 0, '没有任何前提映射成功');
  assert.ok(mappedTotal >= unmappedTotal, `失配偏多：成功 ${mappedTotal} / 失配 ${unmappedTotal}`);
});

test('映射：硬前提只落在 resource / fact 上', () => {
  const extracted = CORPUS.map(detExtract);
  const fields = detCluster(extracted);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  for (const src of extracted) {
    for (const p of detMap(fields, src.preconditions).preconditions) {
      if (p.necessity !== 'hard') continue;
      const kind = byKey.get(p.field).kind;
      assert.ok(['resource', 'fact'].includes(kind), `${p.field} 是 ${kind}，不该是硬前提`);
    }
  }
});

// ── 完整流水线 ───────────────────────────────────────────────
test('流水线：产出结构完整的 pack 和 cards', async () => {
  const { sse, events } = collect();
  const out = await generate('要不要考公务员', sse, mockSearch);
  assert.ok(out, '流水线返回空');
  const { pack, cards } = out;

  assert.ok(pack.id.startsWith('live_'), 'pack id 应标明现场生成');
  assert.equal(pack.source, 'deterministic', '必须标注抽取方式，不能冒充模型');
  assert.ok(pack.fields.length >= 3);
  assert.equal(pack.coreFields.length, 3);
  assert.ok(pack.nextTasks.length >= 1);
  assert.ok(pack.caveat.includes('规则抽取'), '必须向用户说明前提是规则抽取的');
  assert.equal(cards.length, CORPUS.length);

  const done = events.filter((x) => x.e === 'done');
  assert.equal(done.length, 1, '应恰好推送一次 done');
  assert.ok(events.filter((x) => x.e === 'step').length >= 4, '进度事件太少');
});

test('流水线：每张卡片可溯源', async () => {
  const { cards } = await generate('要不要考公务员', silent, mockSearch);
  for (const c of cards) {
    assert.ok(c.source.url.startsWith('https://'), `${c.id} 缺少原文链接`);
    assert.ok(c.evidence[0]?.text?.length >= 20, `${c.id} 证据过短`);
    assert.ok(c.claim.length >= 8, `${c.id} 主张过短`);
  }
});

test('流水线：多数卡片可判定，不是一片证据不足', async () => {
  const { cards } = await generate('要不要考公务员', silent, mockSearch);
  const judgeable = cards.filter((c) => c.preconditions.length > 0);
  assert.ok(
    judgeable.length >= Math.ceil(cards.length / 2),
    `可判定卡片仅 ${judgeable.length}/${cards.length}`,
  );
});

test('流水线：每个切换项都能真正改变某张卡片的状态', async () => {
  const { pack, cards } = await generate('要不要考公务员', silent, mockSearch);
  assert.ok(pack.switches.length >= 1, '一个有效切换项都没生成');

  const base = {};
  for (const f of pack.fields) base[f.key] = f.options[0].value;

  for (const s of pack.switches) {
    const next = { ...base, ...s.patch };
    const flipped = cards.filter((c) => simpleStatus(c, base) !== simpleStatus(c, next));
    assert.ok(flipped.length > 0, `切换项「${s.label}」不产生任何变化，是摆设`);
  }
});

test('流水线：改无关字段不改判', async () => {
  const { pack, cards } = await generate('要不要考公务员', silent, mockSearch);
  const used = new Set(cards.flatMap((c) => c.preconditions.map((p) => p.field)));
  const unused = pack.fields.find((f) => !used.has(f.key));
  if (!unused) return;   // 全部字段都被依赖时此断言不适用

  const base = {};
  for (const f of pack.fields) base[f.key] = f.options[0].value;
  const alt = unused.options.find((o) => o.value !== base[unused.key]);
  if (!alt) return;

  const next = { ...base, [unused.key]: alt.value };
  for (const c of cards) {
    assert.equal(
      simpleStatus(c, base), simpleStatus(c, next),
      `${c.id} 因无关字段 ${unused.key} 改判了`,
    );
  }
});

test('核心字段：覆盖不同前提类别', async () => {
  const { pack } = await generate('要不要考公务员', silent, mockSearch);
  const kinds = pack.coreFields.map((k) => pack.fields.find((f) => f.key === k).kind);
  assert.ok(new Set(kinds).size >= 2, `核心问题只问了 ${[...new Set(kinds)]} 一类`);
});

// ── 降级路径 ─────────────────────────────────────────────────
test('降级：检索失败时推 error 而不是崩溃', async () => {
  const { sse, events } = collect();
  const out = await generate('x', sse, async () => { throw new Error('Authorization failed'); });
  assert.equal(out, null);
  const err = events.find((x) => x.e === 'error');
  assert.ok(err, '未推送 error 事件');
  assert.ok(err.d.message.includes('Authorization failed'), '错误原因应透传给前端');
});

test('降级：语料不足时明确拒绝，不硬造', async () => {
  const { sse, events } = collect();
  const out = await generate('x', sse, async () => [CORPUS[0]]);
  assert.equal(out, null);
  assert.ok(events.find((x) => x.e === 'error')?.d.message.includes('不足'));
});

test('降级：短文本被过滤后仍不足则拒绝', async () => {
  const { sse, events } = collect();
  const out = await generate('x', sse, async () => []);
  assert.equal(out, null);
  assert.ok(events.find((x) => x.e === 'error'));
});

// ── 目录穿越防护 ─────────────────────────────────────────────
test('静态服务：拒绝目录穿越的各种变体', () => {
  const { resolveSafe } = require(path.join(ROOT, 'dist-deploy/server.js'));
  const attacks = [
    '/../package.json',
    '/../../package.json',
    '/%2e%2e/package.json',
    '/..%2fpackage.json',
    '/./../server.js',
    '/generator.js',
    '/server.js',
  ];
  for (const a of attacks) {
    assert.equal(resolveSafe(a), null, `${a} 未被拦住`);
  }
  assert.ok(resolveSafe('/'), '根路径应能访问');
  assert.ok(resolveSafe('/index.html'), 'index.html 应能访问');
});
