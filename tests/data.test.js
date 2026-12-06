/**
 * 数据一致性断言：防止卡片、语料、字段表三者脱钩。
 * 对每个领域包都跑一遍。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { KIND, DISPLAY_ONLY, OPS, NECESSITY, SAMPLE } from '../src/core/types.js';
import studyPack from '../src/packs/study.js';
import housingPack from '../src/packs/housing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8'));

const SUITES = [
  { pack: studyPack, data: read('data/packs/study.json'), corpus: read('data/corpus_study_raw.json') },
  { pack: housingPack, data: read('data/packs/housing.json'), corpus: read('data/corpus_housing_raw.json') },
];

for (const { pack, data, corpus } of SUITES) {
  const cards = data.cards;
  const fi = Object.fromEntries(pack.fields.map((f) => [f.key, f]));
  const tag = `[${pack.id}]`;

  test(`${tag} 卡片 ID 唯一且带包前缀`, () => {
    const ids = cards.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, '存在重复 ID');
    assert.ok(ids.every((i) => i.startsWith(`${pack.id}-`)), 'ID 缺少包前缀');
  });

  test(`${tag} 每张卡片的出处都在语料中`, () => {
    const urls = new Set(corpus.map((d) => d.url));
    for (const c of cards) {
      assert.ok(urls.has(c.source.url), `${c.id} 的出处不在语料中`);
    }
  });

  test(`${tag} 前提字段合法，取值在域内`, () => {
    for (const c of cards) {
      for (const p of c.preconditions) {
        const meta = fi[p.field];
        assert.ok(meta, `${c.id}: 未知字段 ${p.field}`);
        assert.ok(OPS.has(p.op), `${c.id}: 非法运算符 ${p.op}`);
        assert.ok(NECESSITY.has(p.necessity), `${c.id}: 非法 necessity`);
        if (meta.options && meta.input !== 'number') {
   const pool = new Set(meta.options.map((o) => o.value));
          for (const v of (Array.isArray(p.value) ? p.value : [p.value])) {
            assert.ok(pool.has(v), `${c.id}: ${p.field} 取值 ${v} 不在域内`);
   }
        }
      }
    }
  });

  test(`${tag} 仅展示字段绝不出现在前提中`, () => {
    for (const c of cards) {
      for (const p of c.preconditions) {
        assert.notEqual(fi[p.field].kind, DISPLAY_ONLY,
   `${c.id}: 前提引用了仅展示字段 ${p.field}，依赖计算会漏算`);
      }
    }
  });

  test(`${tag} 字段表自洽`, () => {
    const keys = pack.fields.map((f) => f.key);
    assert.equal(new Set(keys).size, keys.length, 'key 重复');

    const legal = new Set([...Object.values(KIND), DISPLAY_ONLY]);
    for (const f of pack.fields) {
      assert.ok(legal.has(f.kind), `${f.key}: 非法 kind`);
      assert.ok(f.label?.length > 0, `${f.key}: 缺少 label`);
      assert.ok(f.question?.length > 0, `${f.key}: 缺少问法`);
      if (f.input === 'number') {
        assert.ok(!f.options, `${f.key}: 数值字段不应有 options`);
      } else {
        assert.ok(f.options?.length >= 2, `${f.key}: 枚举字段至少两个选项`);
 const vals = f.options.map((o) => o.value);
        assert.equal(new Set(vals).size, vals.length, `${f.key}: 选项重复`);
 assert.ok(!vals.includes(''), `${f.key}: 空值保留给"跳过"`);
      }
    }
  });

  test(`${tag} 切换项作用在真实被依赖的字段上`, () => {
    for (const sw of pack.switches) {
      for (const k of Object.keys(sw.patch)) {
        assert.ok(fi[k], `切换项引用了不存在的字段 ${k}`);
        assert.notEqual(fi[k].kind, DISPLAY_ONLY, `切换项作用在仅展示字段 ${k}`);
        assert.ok(cards.some((c) => c.preconditions.some((p) => p.field === k)),
          `切换项字段 ${k} 没有任何卡片依赖它`);
        const pool = new Set((fi[k].options || []).map((o) => o.value));
 if (pool.size) assert.ok(pool.has(sw.patch[k]), `切换项取值 ${sw.patch[k]} 不在域内`);
      }
    }
  });

  test(`${tag} nextTasks 有兜底分支`, () => {
    assert.ok(pack.nextTasks.some((t) => t.match({}) === true),
      '缺少兜底分支，空画像下会没有下一步');
  });

  test(`${tag} 三类样本都有覆盖`, () => {
    const kinds = cards.map((c) => c.sampleKind);
    for (const k of [SAMPLE.SUCCESS, SAMPLE.FAILURE, SAMPLE.MECHANISM]) {
      assert.ok(kinds.includes(k), `缺少 ${k} 类样本`);
    }
  });

  test(`${tag} coverage 与原文长度不矛盾`, () => {
    const byUrl = Object.fromEntries(corpus.map((d) => [d.url, d]));
    for (const c of cards) {
      assert.ok(['full_text', 'summary_only'].includes(c.coverage), `${c.id}: 非法 coverage`);
      if (c.coverage === 'full_text') {
        assert.ok((byUrl[c.source.url].text || '').length >= 250,
   `${c.id} 标为 full_text 但原文过短`);
      }
    }
  });

  test(`${tag} 反例必须有来源`, () => {
    for (const c of cards) {
      if (!c.counterexample) continue;
      assert.equal(typeof c.counterexample.corpusIndex, 'number', `${c.id}: 反例缺少来源`);
      assert.ok(c.counterexample.text.length > 10, `${c.id}: 反例内容过短`);
    }
  });

  test(`${tag} 事实状态合法`, () => {
    for (const c of cards) {
      for (const f of c.factualClaims) {
        assert.ok(['valid', 'stale', 'unverified'].includes(f.status), `${c.id}: 非法事实状态`);
        assert.ok(f.text?.length > 0);
      }
    }
  });

  test(`${tag} 作者背景带明确来源前缀`, () => {
    for (const c of cards) {
      if (!c.authorSelfStated) continue;
      assert.match(c.authorSelfStated, /^(作者自述|转述案例)/,
        `${c.id}: 背景描述可能被误读为系统推断`);
    }
  });

  test(`${tag} 未映射前提的卡片不声明可判定前提`, () => {
    for (const c of cards) {
      if (c.unmappedPreconditions.length === 0) continue;
      assert.equal(c.preconditions.length, 0,
        `${c.id}: 判断依据不完整却仍试图判定`);
    }
  });

  test(`${tag} meta 与实际卡片一致`, () => {
    assert.equal(data.meta.cardCount, cards.length);
    assert.equal(data.meta.corpusCount, corpus.length);
    assert.equal(data.meta.packId, pack.id);
    for (const k of Object.values(SAMPLE)) {
      assert.equal(data.meta.sampleKinds[k],
 cards.filter((c) => c.sampleKind === k).length, `${k} 计数不符`);
    }
  });
}

test('领域包索引与实际包一致', () => {
  const idx = read('data/packs/index.json');
  const ids = idx.packs.map((p) => p.id).sort();
  assert.deepEqual(ids, ['housing', 'study']);
  for (const p of idx.packs) {
    assert.ok(p.name && p.question, `${p.id} 索引信息不全`);
  }
});
