/**
 * 判定内核的验收断言（对应任务书 §7）
 *
 * 关键点：所有断言对**每个领域包**都跑一遍。
 * 这既验证判定逻辑，也验证"内核与领域无关"这个架构主张。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS, DISPLAY_ONLY } from '../src/core/types.js';
import {
  buildFieldIndex, status, diffProfile, classifyChanges, dependsOn,
  mustShowCounterexample, counterexampleIsUrgent, corpusBlindSpots, changedFields,
} from '../src/core/judge.js';
import { renderCard, buildCache } from '../src/core/render.js';

import studyPack from '../src/packs/study.js';
import housingPack from '../src/packs/housing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const load = (id) => JSON.parse(
  fs.readFileSync(path.join(__dirname, `../data/packs/${id}.json`), 'utf8')).cards;

/** 为一个包构造"全部作答"的画像：每个可判定字段取第一个选项 */
function fullProfile(pack) {
  const p = {};
  for (const f of pack.fields) {
    if (f.kind === DISPLAY_ONLY) continue;
    if (f.input === 'number') { p[f.key] = 12; continue; }
    p[f.key] = f.options[0].value;
  }
  return p;
}

/** 只答核心三问 */
function sparseProfile(pack) {
  const p = {};
  for (const k of pack.coreFields) {
    const f = pack.fields.find((x) => x.key === k);
    if (!f) continue;
    p[k] = f.input === 'number' ? 12 : f.options[0].value;
  }
  return p;
}

const SUITES = [
  { pack: studyPack, cards: load('study') },
  { pack: housingPack, cards: load('housing') },
];

for (const { pack, cards } of SUITES) {
  const fi = buildFieldIndex(pack);
  const P = fullProfile(pack);
  const tag = `[${pack.id}]`;

  test(`${tag} 每张卡片都能算出状态，状态值合法`, () => {
    const legal = new Set(Object.values(STATUS));
    for (const c of cards) assert.ok(legal.has(status(c, P)), `${c.id} 状态非法`);
  });

  test(`${tag} 空画像：不出现冲突，多数为证据不足`, () => {
    const r = cards.map((c) => status(c, {}));
    assert.equal(r.filter((s) => s === STATUS.CONFLICT).length, 0,
      '未知不等于冲突，空画像下不应判定为冲突');
    assert.ok(r.filter((s) => s === STATUS.INSUFFICIENT).length >= cards.length * 0.4,
      '空画像下证据不足应占相当比例');
  });

  // ── case A：改相关条件 → 有解释地变化 ──────────────────
  test(`${tag} case A：改相关条件，只有依赖它的卡片被重算`, () => {
    const sw = pack.switches[0];
    const next = { ...P, ...sw.patch };
    const diffs = diffProfile(cards, P, next, fi, null);
    const touched = diffs.filter((d) => d.touched);

    assert.ok(touched.length > 0, `切换项「${sw.label}」没有触发任何重算`);

    const keys = Object.keys(sw.patch);
    for (const d of touched) {
      const deps = dependsOn(d.card, fi);
      assert.ok(keys.some((k) => deps.has(k)),
        `${d.card.id} 被重算，但它不依赖 ${keys.join('/')}`);
      assert.ok(d.flipped.length > 0, `${d.card.id} 被重算但说不出哪条前提翻转`);
    }
  });

  // ── case B：改无关信息 → 逐字节不改判 ────────────────
  test(`${tag} case B：无关信息不触发任何重算，输出逐字节相同`, () => {
    const cache = buildCache(cards, P, fi);
    const next = { ...P, __unknown_a: 'south', __unknown_b: 'cat' };
    const diffs = diffProfile(cards, P, next, fi, cache);

    assert.equal(diffs.filter((d) => d.touched).length, 0, '无关信息触发了重算');

    for (let i = 0; i < cards.length; i++) {
      const d = diffs[i];
      assert.equal(d.statusNext, d.status, `${d.card.id} 状态变了`);
      assert.equal(
 JSON.stringify(d.render),
 JSON.stringify(renderCard(cards[i], P, fi)),
        `${d.card.id} 渲染结果出现字节级差异`,
      );
    }
  });

  // ── case C：仅展示字段绝不改判 ────────────────────────
  test(`${tag} case C：仅展示字段的变化不会影响任何判断`, () => {
    const display = pack.fields.filter((f) => f.kind === DISPLAY_ONLY);
    if (display.length === 0) return;

    const cache = buildCache(cards, P, fi);
    for (const f of display) {
      const next = { ...P, [f.key]: f.input === 'number' ? 99 : 'whatever' };
      const diffs = diffProfile(cards, P, next, fi, cache);
      assert.equal(diffs.filter((d) => d.touched).length, 0,
        `仅展示字段 ${f.key} 触发了重算`);
    }
  });

  // ── case D：未作答一律按未知，不猜 ───────────────────
  test(`${tag} case D：未作答的前提按未知处理，不猜测`, () => {
    for (const k of pack.coreFields) {
      // 基线必须是"该字段本来就满足"，否则删掉它之后的冲突
      // 可能来自别的字段，断言就失去了隔离性
      const affected = cards.filter(
        (c) => c.preconditions.some((p) => p.field === k)
   && status(c, P) !== STATUS.CONFLICT,
      );
      for (const c of affected) {
        const partial = { ...P };
        delete partial[k];
        assert.notEqual(status(c, partial), STATUS.CONFLICT,
          `${c.id} 在 ${k} 未作答时被判为冲突，属于猜测`);
      }
    }
  });

  test(`${tag} 未映射前提的卡片一律降级为证据不足`, () => {
    const unmapped = cards.filter((c) => c.unmappedPreconditions.length > 0);
    for (const c of unmapped) {
      assert.equal(status(c, P), STATUS.INSUFFICIENT,
        `${c.id} 有未映射前提却没有降级`);
    }
  });

  // ── D12 ────────────────────────────────────────────────
  test(`${tag} D12：部分可借鉴时强制展示反例并额外强调`, () => {
    const list = cards.filter((c) => status(c, P) === STATUS.PARTIAL && c.counterexample);
    for (const c of list) {
      assert.equal(mustShowCounterexample(c, P), true, `${c.id} 的反例被折叠`);
      assert.equal(counterexampleIsUrgent(c, P), true);
      assert.equal(renderCard(c, P, fi).counterexampleVisible, true);
    }
  });

  test(`${tag} D12：信息不足时反例同样要展示`, () => {
    const sparse = sparseProfile(pack);
    const list = cards.filter(
      (c) => status(c, sparse) === STATUS.INSUFFICIENT && c.counterexample);
    for (const c of list) {
      assert.equal(mustShowCounterexample(c, sparse), true,
 `${c.id} 在信息不足时藏起了反例，防茧房失效`);
      assert.equal(counterexampleIsUrgent(c, sparse), false, '不足时展示但不强调');
    }
    const visible = cards.filter((c) => renderCard(c, sparse, fi).counterexampleVisible);
    assert.ok(visible.length > 0, '稀疏画像下一条反例都看不到');
  });

  test(`${tag} D12：仅当前提已冲突时才允许收起反例`, () => {
    const list = cards.filter((c) => status(c, P) === STATUS.CONFLICT && c.counterexample);
    for (const c of list) {
      assert.equal(mustShowCounterexample(c, P), false,
        `${c.id} 前提已冲突，其反例不再构成挑战`);
    }
  });

  // ── D10 ────────────────────────────────────────────────
  test(`${tag} D10：抽掉失败样本后给出盲区提示`, () => {
    const spots = corpusBlindSpots(cards.filter((c) => c.sampleKind !== 'failure'));
    assert.ok(spots.some((s) => s.kind === 'missing_failure' || s.kind === 'few_failure'));
  });

  test(`${tag} D10：真实样本分布不误报缺少失败样本`, () => {
    const spots = corpusBlindSpots(cards);
    assert.ok(!spots.some((s) => s.kind === 'missing_failure'),
      '语料含失败样本，不应报 missing_failure');
  });

  test(`${tag} D10：营销内容混入时必须提示`, () => {
    const marketing = cards.filter((c) => c.sampleKind === 'marketing');
    const spots = corpusBlindSpots(cards);
    if (marketing.length > 0) {
      assert.ok(spots.some((s) => s.kind === 'has_marketing'),
        '语料含推广类内容却没有提示，用户无从得知来源的利益关系');
      // 营销卡片必须已被降级，不能参与判断
      for (const c of marketing) {
        assert.ok(c.unmappedPreconditions.length > 0,
   `${c.id} 是推广类内容，应记录无法核对的前提并降级`);
        assert.equal(status(c, P), STATUS.INSUFFICIENT,
   `${c.id} 是推广类内容却参与了判断`);
      }
    } else {
      assert.ok(!spots.some((s) => s.kind === 'has_marketing'));
    }
  });

  // ── 四类变化 ───────────────────────────────────────────
  test(`${tag} 四类变化能从数据算出`, () => {
    const next = { ...P, ...pack.switches[0].patch };
    const cls = classifyChanges(cards, P, next, fi);
    assert.ok(Array.isArray(cls.lostBasis));
    assert.ok(Array.isArray(cls.costRemains));
    assert.ok(Array.isArray(cls.stillUncertain));
    if (cls.tradeoffSharper.length > 0) {
      assert.ok(new Set(cls.tradeoffSharper.map((d) => d.card.tradeoffAxis)).size >= 2,
        '取舍成立必须覆盖两个相反的轴');
    }
  });

  test(`${tag} 每张卡片都能溯源，证据非空`, () => {
    for (const c of cards) {
      assert.ok(c.source.url?.startsWith('https://'), `${c.id} 出处链接无效`);
      assert.ok(c.evidence.length > 0, `${c.id} 缺少原文依据`);
      assert.ok(c.claim.length > 0);
    }
  });

  test(`${tag} 每个预置切换项都能产生可见变化`, () => {
    for (const sw of pack.switches) {
      // 基线必须与切换目标不同，否则"点了没反应"是测试构造的假象。
      // 为每个切换项单独构造一个"刻意不等于目标值"的基线。
      const base = { ...P };
      for (const [k, v] of Object.entries(sw.patch)) {
        const f = fi[k];
        const other = (f.options || []).map((o) => o.value).find((x) => x !== v);
 if (other !== undefined) base[k] = other;
      }
      const next = { ...base, ...sw.patch };
      const touched = diffProfile(cards, base, next, fi, null).filter((d) => d.touched);
      assert.ok(touched.length > 0, `切换项「${sw.label}」点了没反应`);
    }
  });

  test(`${tag} 任意画像都能得到下一步任务`, () => {
    for (const p of [{}, sparseProfile(pack), P]) {
      const task = pack.nextTasks.find((t) => t.match(p));
      assert.ok(task, '没有命中任何下一步任务');
      assert.ok(task.steps.length >= 3, '下一步任务应至少给出 3 个可执行项');
    }
  });
}

// ══ 跨包：架构主张的验证 ═════════════════════════════════════

test('架构：两个领域包的字段完全不重合', () => {
  const a = new Set(studyPack.fields.map((f) => f.key));
  const b = new Set(housingPack.fields.map((f) => f.key));
  const overlap = [...a].filter((k) => b.has(k));
  assert.deepEqual(overlap, [],
    `字段重合说明场景选得太近，无法证明内核通用：${overlap.join('、')}`);
});

test('架构：同一套判定逻辑服务不同字段表，无需改代码', () => {
  // 两个包用各自的 fieldIndex 跑同一个 status()，都应得到合法结果
  for (const { pack, cards } of SUITES) {
    const fi = buildFieldIndex(pack);
    const P = fullProfile(pack);
    const legal = new Set(Object.values(STATUS));
    assert.ok(cards.every((c) => legal.has(status(c, P))));
    assert.ok(cards.every((c) => dependsOn(c, fi) instanceof Set));
  }
});

test('架构：核心问题覆盖多类前提，避免只问一类', () => {
  for (const pack of [studyPack, housingPack]) {
    const kinds = new Set(pack.coreFields.map(
      (k) => pack.fields.find((f) => f.key === k)?.kind));
    assert.ok(kinds.size >= 2,
      `${pack.id} 的核心问题只覆盖 ${kinds.size} 类前提`);
    assert.ok(pack.coreFields.length <= 4,
      `${pack.id} 核心问题过多，违反"3 个左右"的约束`);
  }
});

test('changedFields 只报告真正变化的键', () => {
  assert.deepEqual(changedFields({ a: 1, b: 'x' }, { a: 1, b: 'y' }), ['b']);
  assert.deepEqual(changedFields({ a: 1 }, {}), ['a']);
  assert.deepEqual(changedFields({}, {}), []);
});
