/**
 * 按领域包构建卡片。
 *
 * 用法：
 *   node scripts/build_cards.js            # 构建全部包
 *   node scripts/build_cards.js housing    # 只构建指定包
 *
 * 产出：data/packs/<id>.json
 *
 * 校验不通过不写文件 —— 构建期就把脏数据挡住，运行时才敢做确定性查表。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { KIND, DISPLAY_ONLY, OPS, NECESSITY, SAMPLE } from '../src/core/types.js';
import studyPack from '../src/packs/study.js';
import housingPack from '../src/packs/housing.js';
import studySpecs from './specs/study.js';
import housingSpecs from './specs/housing.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REGISTRY = [
  { pack: studyPack, specs: studySpecs, corpus: 'data/corpus_study_raw.json' },
  { pack: housingPack, specs: housingSpecs, corpus: 'data/corpus_housing_raw.json' },
];

function buildOne({ pack, specs, corpus: corpusPath }) {
  const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, corpusPath), 'utf8'));
  const fieldIndex = Object.fromEntries(pack.fields.map((f) => [f.key, f]));
  const errors = [];

  const cards = specs.map((spec, i) => {
    const src = corpus[spec.corpusIndex];
    if (!src) {
      errors.push(`#${i}: corpusIndex ${spec.corpusIndex} 越界（语料共 ${corpus.length} 条）`);
      return null;
    }
    return {
      id: `${pack.id}-${String(i + 1).padStart(2, '0')}`,
      claim: spec.claim,
      source: {
        url: src.url,
        title: (src.title || '').replace(/ - 知乎$/, ''),
        author: src.author,
        corpusId: src.id,
      },
      authorSelfStated: spec.authorSelfStated ?? null,
      evidence: spec.evidence,
      preconditions: spec.preconditions,
      unmappedPreconditions: spec.unmappedPreconditions,
      costs: spec.costs,
      tradeoffAxis: spec.tradeoffAxis ?? null,
      counterexample: spec.counterexample
        ? { text: spec.counterexample.text, corpusIndex: spec.counterexample.corpusIndex }
        : null,
      factualClaims: spec.factualClaims,
      coverage: spec.coverage,
      sampleKind: spec.sampleKind,
      topic: spec.topic,
      sourceTextLength: (src.text || '').length,
    };
  }).filter(Boolean);

  // ── 字段表自检 ────────────────────────────────────────────
  const keys = pack.fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) errors.push(`${pack.id}: 字段 key 重复`);

  const legalKinds = new Set([...Object.values(KIND), DISPLAY_ONLY]);
  for (const f of pack.fields) {
    if (!legalKinds.has(f.kind)) errors.push(`${pack.id}.${f.key}: 非法 kind「${f.kind}」`);
    if (!f.label) errors.push(`${pack.id}.${f.key}: 缺少 label`);
    if (!f.question) errors.push(`${pack.id}.${f.key}: 缺少问法`);
    if (f.input === 'number') {
      if (f.options) errors.push(`${pack.id}.${f.key}: 数值字段不应有 options`);
    } else {
      if (!Array.isArray(f.options) || f.options.length < 2) {
        errors.push(`${pack.id}.${f.key}: 枚举字段至少需要两个选项`);
      } else {
        const vals = f.options.map((o) => o.value);
        if (new Set(vals).size !== vals.length) errors.push(`${pack.id}.${f.key}: 选项取值重复`);
        if (vals.includes('')) errors.push(`${pack.id}.${f.key}: 空值保留给"跳过"，不能作为选项`);
      }
    }
  }

  // 核心问题必须存在、必须可判定、且应覆盖多个 kind
  for (const k of pack.coreFields) {
    const f = fieldIndex[k];
    if (!f) { errors.push(`${pack.id}: coreFields 引用了不存在的字段 ${k}`); continue; }
    if (f.kind === DISPLAY_ONLY) errors.push(`${pack.id}: 核心问题 ${k} 是仅展示字段，不参与判定`);
  }
  if (pack.coreFields.length > 4) {
    errors.push(`${pack.id}: 核心问题 ${pack.coreFields.length} 个，超过"3 个左右"的设计约束`);
  }
  const coreKinds = new Set(pack.coreFields.map((k) => fieldIndex[k]?.kind).filter(Boolean));
  if (coreKinds.size < 2) {
    errors.push(`${pack.id}: 核心问题只覆盖 ${coreKinds.size} 类前提，无法呈现分歧的不同来源`);
  }

  // 切换项必须作用在可判定字段上，否则演示会变成"点了没反应"
  for (const sw of pack.switches || []) {
    for (const k of Object.keys(sw.patch)) {
      const f = fieldIndex[k];
      if (!f) { errors.push(`${pack.id}: 切换项引用了不存在的字段 ${k}`); continue; }
      if (f.kind === DISPLAY_ONLY) errors.push(`${pack.id}: 切换项作用在仅展示字段 ${k} 上，不会产生任何变化`);
      const used = cards.some((c) => c.preconditions.some((p) => p.field === k));
      if (!used) errors.push(`${pack.id}: 切换项字段 ${k} 没有任何卡片依赖它，点击后不会有变化`);
    }
  }

  // nextTasks 必须有兜底分支
  if (!(pack.nextTasks || []).some((t) => t.match({}) === true)) {
    errors.push(`${pack.id}: nextTasks 缺少兜底分支，空画像下会没有下一步`);
  }

  // ── 卡片自检 ─────────────────────────────────────────────
  for (const card of cards) {
    if (!card.claim) errors.push(`${card.id}: claim 为空`);
    if (!card.source.url?.startsWith('https://')) errors.push(`${card.id}: 出处链接无效`);
    if (!card.evidence?.length) errors.push(`${card.id}: 没有原文依据`);
    if (!['full_text', 'summary_only'].includes(card.coverage)) {
      errors.push(`${card.id}: 非法 coverage「${card.coverage}」`);
    }
    if (!Object.values(SAMPLE).includes(card.sampleKind)) {
      errors.push(`${card.id}: 非法 sampleKind「${card.sampleKind}」`);
    }

    for (const p of card.preconditions) {
      const meta = fieldIndex[p.field];
      if (!meta) { errors.push(`${card.id}: 前提字段 ${p.field} 不在 ${pack.id} 的字段表中`); continue; }
      if (meta.kind === DISPLAY_ONLY) {
        errors.push(`${card.id}: 前提引用了仅展示字段 ${p.field}，依赖计算会漏算`);
      }
      if (!OPS.has(p.op)) errors.push(`${card.id}: 非法运算符「${p.op}」`);
      if (!NECESSITY.has(p.necessity)) errors.push(`${card.id}: 非法 necessity「${p.necessity}」`);

      if (meta.options && meta.input !== 'number') {
        const pool = new Set(meta.options.map((o) => o.value));
        for (const v of (Array.isArray(p.value) ? p.value : [p.value])) {
          if (!pool.has(v)) errors.push(`${card.id}: ${p.field} 的取值「${v}」不在取值域内`);
        }
      }
    }

    // 未映射前提的卡片不应同时声明可判定前提
    if (card.unmappedPreconditions.length > 0 && card.preconditions.length > 0) {
      errors.push(`${card.id}: 既有未映射前提又有可判定前提，判断依据不完整`);
    }

    // 反例必须有出处（D8：不编造）
    if (card.counterexample && typeof card.counterexample.corpusIndex !== 'number') {
      errors.push(`${card.id}: 反例缺少 corpusIndex`);
    }

    // 作者背景必须明确标注来源性质（D7）
    if (card.authorSelfStated && !/^(作者自述|转述案例)/.test(card.authorSelfStated)) {
      errors.push(`${card.id}: 背景描述缺少"作者自述/转述案例"前缀`);
    }

    // coverage 与原文长度不得矛盾
    if (card.coverage === 'full_text' && card.sourceTextLength < 250) {
      errors.push(`${card.id}: 标为 full_text 但原文仅 ${card.sourceTextLength} 字`);
    }

    for (const f of card.factualClaims) {
      if (!['valid', 'stale', 'unverified'].includes(f.status)) {
        errors.push(`${card.id}: 非法事实状态「${f.status}」`);
      }
    }
  }

  // 三类样本覆盖是盲区提示生效的前提
  const kinds = new Set(cards.map((c) => c.sampleKind));
  for (const k of [SAMPLE.SUCCESS, SAMPLE.FAILURE, SAMPLE.MECHANISM]) {
    if (!kinds.has(k)) errors.push(`${pack.id}: 缺少 ${k} 类样本，盲区提示将失效`);
  }

  if (errors.length) return { pack, errors };

  const out = {
    meta: {
      packId: pack.id,
      packName: pack.name,
      question: pack.question,
      generatedAt: new Date().toISOString(),
      corpusCount: corpus.length,
      cardCount: cards.length,
      note: '所有卡片由真实知乎内容抽取而来，均附原文链接；抽取结果经人工逐条校对。',
      sampleKinds: Object.fromEntries(
        Object.values(SAMPLE).map((k) => [k, cards.filter((c) => c.sampleKind === k).length]),
      ),
    },
    cards,
  };

  const file = path.join(ROOT, 'data/packs', `${pack.id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2), 'utf8');

  return { pack, errors: [], out, file: `data/packs/${pack.id}.json` };
}

// ── 主流程 ──────────────────────────────────────────────────

const only = process.argv[2];
const targets = only ? REGISTRY.filter((r) => r.pack.id === only) : REGISTRY;

if (targets.length === 0) {
  console.error(`未找到领域包「${only}」，可用：${REGISTRY.map((r) => r.pack.id).join('、')}`);
  process.exit(1);
}

const results = targets.map(buildOne);
const failed = results.filter((r) => r.errors.length > 0);

if (failed.length) {
  console.error('校验失败，未写入任何文件：');
  for (const r of failed) {
    console.error(`\n[${r.pack.id}]`);
    r.errors.forEach((e) => console.error('  -', e));
  }
  process.exit(1);
}

// 索引文件：前端据此加载可用领域包
const index = {
  generatedAt: new Date().toISOString(),
  packs: REGISTRY.map(({ pack }) => ({
    id: pack.id,
    name: pack.name,
    question: pack.question,
  })),
};
fs.writeFileSync(path.join(ROOT, 'data/packs/index.json'), JSON.stringify(index, null, 2), 'utf8');

console.log(JSON.stringify({
  ok: true,
  packs: results.map((r) => ({
    id: r.pack.id,
    cards: r.out.meta.cardCount,
    corpus: r.out.meta.corpusCount,
    kinds: r.out.meta.sampleKinds,
    file: r.file,
  })),
}, null, 2));
