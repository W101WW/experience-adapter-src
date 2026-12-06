/**
 * 表达层（通用）：把已经算好的状态写成人话。
 *
 * 只读 status，不改 status。字段名称与问法来自领域包，措辞模板是通用的。
 */

import {
  STATUS, STATUS_LABEL, KIND_LABEL,
} from './types.js';
import {
  status as statusOf, evalPrecondition,
  mustShowCounterexample, counterexampleIsUrgent,
} from './judge.js';

function optionLabel(fieldIndex, field, value) {
  const meta = fieldIndex[field];
  if (!meta) return String(value);
  if (meta.kind === 'number' || meta.input === 'number') return `${value}${meta.unit || ''}`;
  const opt = (meta.options || []).find((o) => o.value === value);
  return opt ? opt.label : String(value);
}

function preText(fieldIndex, pre) {
  const meta = fieldIndex[pre.field];
  const name = meta ? meta.label : pre.field;
  const vals = Array.isArray(pre.value) ? pre.value : [pre.value];
  const shown = vals.map((v) => optionLabel(fieldIndex, pre.field, v)).join(' 或 ');
  const opWord = pre.op === 'eq' ? '需要'
    : pre.op === 'neq' ? '不能是'
    : pre.op === 'in' ? '需要是'
    : pre.op === 'gte' ? '至少为'
    : pre.op === 'lte' ? '不超过'
    : '需要满足';
  return `「${name}」${opWord}「${shown}」`;
}

/** 生成一张卡片的可读结构。也用于测试的逐字节比较。 */
export function renderCard(card, profile, fieldIndex) {
  const s = statusOf(card, profile);

  const evals = card.preconditions.map((p) => {
    const meta = fieldIndex[p.field];
    return {
      field: p.field,
      fieldLabel: meta ? meta.label : p.field,
      kind: meta ? meta.kind : 'unknown',
      kindLabel: meta ? (KIND_LABEL[meta.kind] || meta.kind) : '未知',
      necessity: p.necessity,
      ...evalPrecondition(p, profile),
      text: preText(fieldIndex, p),
    };
  });

  const conflicted = evals.filter((e) => e.result === 'conflicted');
  const unknown = evals.filter((e) => e.result === 'unknown');
  const satisfied = evals.filter((e) => e.result === 'satisfied');

  let headline = '';
  if (s === STATUS.CONFLICT) {
    headline = `这条建议的前提与你的处境冲突：${conflicted.map((e) => e.text).join('；')}`;
  } else if (s === STATUS.INSUFFICIENT) {
    if (card.unmappedPreconditions?.length) {
      headline = '这条材料的适用前提无法完整核对，先按"证据不足"处理';
    } else if (unknown.length) {
      headline = `还缺 ${unknown.length} 项信息才能判断：${unknown.map((e) => e.fieldLabel).join('、')}`;
    } else {
      headline = '证据不足，暂不下判断';
    }
  } else {
    headline = satisfied.length
      ? `与你的处境不冲突：${satisfied.map((e) => e.fieldLabel).join('、')}都匹配`
      : '没有可判定的前提，按部分可借鉴处理';
  }

  return {
    id: card.id,
    claim: card.claim,
    status: s,
    statusLabel: STATUS_LABEL[s],
    headline,
    evidence: card.evidence.map((e) => e.text),
    satisfied: satisfied.map((e) => ({ label: e.fieldLabel, kindLabel: e.kindLabel })),
    conflicted: conflicted.map((e) => ({ label: e.fieldLabel, text: e.text, kindLabel: e.kindLabel })),
    unknown: unknown.map((e) => ({ label: e.fieldLabel, kindLabel: e.kindLabel })),
    costs: card.costs,
    tradeoffAxis: card.tradeoffAxis,
    counterexampleVisible: mustShowCounterexample(card, profile),
    counterexampleUrgent: counterexampleIsUrgent(card, profile),
    counterexampleText: card.counterexample ? card.counterexample.text : null,
    factualClaims: card.factualClaims,
    coverage: card.coverage,
    source: card.source,
    authorSelfStated: card.authorSelfStated,
    unmappedPreconditions: card.unmappedPreconditions,
  };
}

export function buildCache(cards, profile, fieldIndex) {
  const cache = {};
  for (const c of cards) cache[c.id] = renderCard(c, profile, fieldIndex);
  return cache;
}

/** 条件切换的解释句。输入是已经算好的 diff，这里只负责措辞。 */
export function explainChange(diff, fieldIndex) {
  if (!diff.touched) return null;

  const flipped = diff.flipped.map((f) => {
    const meta = fieldIndex[f.field];
    const name = meta ? meta.label : f.field;
    const word = (r) => (r === 'satisfied' ? '满足' : r === 'conflicted' ? '不满足' : '未知');
    return `「${name}」从${word(f.before.result)}变为${word(f.after.result)}`;
  });

  return {
    head: `${STATUS_LABEL[diff.status]} → ${STATUS_LABEL[diff.statusNext]}`,
    detail: flipped.join('，'),
    reasoning: `因为你改动了 ${diff.hit.map((f) => fieldIndex[f]?.label || f).join('、')}，而这条建议的成立依赖它。`,
  };
}

/**
 * 未进入判断的输入，要显式告诉用户。
 * 这不是"模型判断它无关"，而是这段文字从未被写入画像。
 */
export function explainIgnored(text, cards, fieldIndex) {
  const matched = cards.some((c) =>
    c.preconditions.some((p) => {
      const label = fieldIndex[p.field]?.label;
      return label && text.includes(label);
    }));

  return matched
    ? null
    : { text, note: '这条信息没有进入判断，因为检索到的建议里没有一条的成立前提依赖它。' };
}
