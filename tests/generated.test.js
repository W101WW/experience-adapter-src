/**
 * 生成包的可用性断言。
 *
 * 这是生成器存在意义的验证：如果自动生成的领域包不能被判定内核
 * 原样吃下，并且不能通过 case A/B/C/D，那"可插拔领域包"这个
 * 架构主张就是空的。
 *
 * 本测试直接加载 data/generated/ 下的产物，和手写包用同一套断言。
 * 没有产物时跳过（不是失败）——生成器依赖检索，不能强制每次都跑。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS, KIND, DISPLAY_ONLY } from '../src/core/types.js';
import {
  buildFieldIndex, status, diffProfile, dependsOn,
  mustShowCounterexample, corpusBlindSpots, classifyChanges,
} from '../src/core/judge.js';
import { renderCard, buildCache } from '../src/core/render.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GEN_DIR = path.join(__dirname, '../data/generated');

// index.json 是给前端用的清单，不含 pack/cards，要排除
const files = fs.existsSync(GEN_DIR)
  ? fs.readdirSync(GEN_DIR).filter((f) => f.endsWith('.json') && f !== 'index.json')
  : [];

if (files.length === 0) {
  test('生成包测试：无产物，跳过', { skip: '先运行 node scripts/gen_pack.js "题目"' }, () => {});
}

for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(GEN_DIR, file), 'utf8'));
  const pack = data.pack;
  const cards = data.cards;
  const tag = `[生成:${pack.id}]`;

  // 生成包的 fields 用 key，和手写包一致
  const fi = buildFieldIndex(pack);

  /** 全部作答 */
  const fullProfile = () => {
    const p = {};
    for (const f of pack.fields) {
      if (f.kind === DISPLAY_ONLY) continue;
      p[f.key] = f.input === 'number' ? 12 : f.options[0].value;
    }
    return p;
  };
  const P = fullProfile();

  test(`${tag} 产物结构完整`, () => {
    assert.ok(pack.id && pack.question, '缺少 id 或 question');
    assert.ok(['llm', 'deterministic'].includes(pack.source),
      `source 必须明示来源，实际 ${pack.source}`);
    assert.ok(Array.isArray(pack.fields) && pack.fields.length >= 2,
      '字段数不足 2，无法判定');
    assert.ok(cards.length >= 3, '卡片数不足 3');
    assert.ok(pack.mockPage?.questionTitle, '缺少问题页标题');
    assert.ok(pack.caveat, '缺少边界声明');
  });

  test(`${tag} 字段表合法且可提问`, () => {
    const legal = new Set([...Object.values(KIND), DISPLAY_ONLY]);
    const keys = new Set();
    for (const f of pack.fields) {
      assert.ok(legal.has(f.kind), `${f.key}: 非法 kind ${f.kind}`);
      assert.ok(/^[a-z0-9_]+$/.test(f.key), `${f.key}: key 含非法字符`);
      assert.ok(!keys.has(f.key), `${f.key}: 重复`);
      keys.add(f.key);

      // 标签和问法必须是人能读的，不能是截断的原文片段
      assert.ok(f.label.length >= 2 && f.label.length <= 16, `${f.key}: label 长度异常`);
      assert.ok(!f.label.includes('…'), `${f.key}: label 是截断文本「${f.label}」，无法作为条件名`);
      assert.ok(f.question.length >= 4, `${f.key}: 问法过短`);
      assert.ok(!f.question.includes('…'), `${f.key}: 问法含截断文本`);

      if (f.input === 'number') {
        assert.ok(!f.options, `${f.key}: 数值字段不应有 options`);
      } else {
        assert.ok(f.options.length >= 2, `${f.key}: 选项不足 2 个`);
        const vals = f.options.map((o) => o.value);
        assert.equal(new Set(vals).size, vals.length, `${f.key}: 选项取值重复`);
        for (const o of f.options) {
          assert.ok(o.label && !o.label.includes('…'), `${f.key}: 选项含截断文本`);
        }
      }
    }
  });

  test(`${tag} 核心问题可用且覆盖多类前提`, () => {
    assert.ok(pack.coreFields.length >= 2 && pack.coreFields.length <= 4,
      `核心问题 ${pack.coreFields.length} 个，应为 2–4`);
    const kinds = new Set();
    for (const k of pack.coreFields) {
      const f = fi[k];
      assert.ok(f, `核心问题引用了不存在的字段 ${k}`);
      assert.notEqual(f.kind, DISPLAY_ONLY, `核心问题 ${k} 是仅展示字段`);
      kinds.add(f.kind);
    }
    assert.ok(kinds.size >= 2, `核心问题只覆盖 ${kinds.size} 类前提`);
  });

  test(`${tag} 所有前提都能映射到字段表`, () => {
    for (const c of cards) {
      for (const p of c.preconditions) {
        assert.ok(fi[p.field], `${c.id}: 前提字段 ${p.field} 不在字段表中`);
        assert.ok(['eq', 'neq', 'in', 'gte', 'lte'].includes(p.op), `${c.id}: 非法 op`);
        assert.ok(['hard', 'soft'].includes(p.necessity), `${c.id}: 非法 necessity`);
        const meta = fi[p.field];
        if (meta.options) {
          const pool = new Set(meta.options.map((o) => o.value));
          for (const v of (Array.isArray(p.value) ? p.value : [p.value])) {
            assert.ok(pool.has(v), `${c.id}: ${p.field} 取值 ${v} 不在域内`);
          }
        }
      }
    }
  });

  test(`${tag} 至少一半卡片可判定`, () => {
    const judgeable = cards.filter((c) => c.preconditions.length > 0).length;
    assert.ok(judgeable >= Math.ceil(cards.length / 2),
      `只有 ${judgeable}/${cards.length} 张卡可判定，字段表覆盖不足`);
  });

  test(`${tag} 未映射前提的卡片一律降级`, () => {
    for (const c of cards) {
      if (!c.unmappedPreconditions.length) continue;
      assert.equal(c.preconditions.length, 0,
        `${c.id}: 既有未映射前提又有可判定前提`);
      assert.equal(status(c, P), STATUS.INSUFFICIENT,
        `${c.id}: 有未映射前提却没降级`);
    }
  });

  // ── 四个 case：和手写包同一套标准 ──────────────────
  test(`${tag} case A：改相关条件只影响依赖它的卡片`, () => {
    assert.ok(pack.switches.length > 0, '没有切换项');
    const sw = pack.switches[0];
    const next = { ...P, ...sw.patch };
    const diffs = diffProfile(cards, P, next, fi, null);
    const touched = diffs.filter((d) => d.touched);

    assert.ok(touched.length > 0, `切换项「${sw.label}」点了没反应`);
    const keys = Object.keys(sw.patch);
    for (const d of touched) {
      const deps = dependsOn(d.card, fi);
      assert.ok(keys.some((k) => deps.has(k)),
        `${d.card.id} 被重算但不依赖 ${keys.join('/')}`);
    }
  });

  test(`${tag} case B：无关信息逐字节不改判`, () => {
    const cache = buildCache(cards, P, fi);
    const next = { ...P, __irrelevant_x: 'whatever', __irrelevant_y: '123' };
    const diffs = diffProfile(cards, P, next, fi, cache);

    assert.equal(diffs.filter((d) => d.touched).length, 0, '无关信息触发了重算');
    for (let i = 0; i < cards.length; i++) {
      assert.equal(
        JSON.stringify(diffs[i].render),
        JSON.stringify(renderCard(cards[i], P, fi)),
        `${cards[i].id} 渲染结果出现差异`,
      );
    }
  });

  test(`${tag} case C：每个切换项都能产生可见变化`, () => {
    for (const sw of pack.switches) {
      const base = { ...P };
      for (const [k, v] of Object.entries(sw.patch)) {
        const f = fi[k];
        const other = (f.options || []).map((o) => o.value).find((x) => x !== v);
        if (other !== undefined) base[k] = other;
      }
      const next = { ...base, ...sw.patch };
      const touched = diffProfile(cards, base, next, fi, null).filter((d) => d.touched);
      assert.ok(touched.length > 0, `切换项「${sw.label}」无效`);
    }
  });

  test(`${tag} case D：空画像不产生冲突`, () => {
    const r = cards.map((c) => status(c, {}));
    assert.equal(r.filter((s) => s === STATUS.CONFLICT).length, 0,
      '空画像下不应判定为冲突（未知不等于冲突）');
  });

  test(`${tag} D12：反例在非冲突状态下必须可见`, () => {
    const withCe = cards.filter((c) => c.counterexample);
    for (const c of withCe) {
      if (status(c, P) === STATUS.CONFLICT) continue;
      assert.equal(mustShowCounterexample(c, P), true, `${c.id} 反例被折叠`);
    }
  });

  test(`${tag} 四类变化可算出`, () => {
    const next = { ...P, ...pack.switches[0].patch };
    const cls = classifyChanges(cards, P, next, fi);
    assert.ok(Array.isArray(cls.lostBasis));
    assert.ok(Array.isArray(cls.stillUncertain));
  });

  test(`${tag} 盲区提示能算出`, () => {
    const spots = corpusBlindSpots(cards);
    assert.ok(Array.isArray(spots));
    const marketing = cards.filter((c) => c.sampleKind === 'marketing').length;
    if (marketing > 0) {
      assert.ok(spots.some((s) => s.kind === 'has_marketing'),
        '含推广内容却未提示');
    }
  });

  test(`${tag} 每张卡都能溯源`, () => {
    for (const c of cards) {
      assert.ok(c.source.url?.startsWith('https://'), `${c.id} 出处链接无效`);
      assert.ok(c.evidence.length > 0 && c.evidence[0].text, `${c.id} 缺少原文`);
      assert.ok(c.claim.length > 0, `${c.id} 主张为空`);
    }
  });

  test(`${tag} 任意画像都有下一步任务`, () => {
    for (const p of [{}, P]) {
      const task = pack.nextTasks.find(
        (t) => t.matchField === null || p[t.matchField] !== undefined,
      ) || pack.nextTasks[pack.nextTasks.length - 1];
      assert.ok(task, '没有命中任何下一步任务');
      assert.ok(task.steps.length >= 3, '任务步骤不足 3 条');
    }
  });

  test(`${tag} 来源标注不得含糊`, () => {
    assert.ok(data.meta.note, '缺少 note 说明抽取方式');
    if (pack.source === 'deterministic') {
      assert.match(data.meta.note, /规则|确定性/,
        'deterministic 包必须明示是规则抽取，不能暗示模型生成');
    }
  });
}
