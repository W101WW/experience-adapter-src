/**
 * 判定内核（纯函数，零网络、零模型、零领域知识）
 *
 * 与旧版的唯一区别：字段表不再是模块内的全局单例，而是作为参数传入。
 * 同一套判定逻辑因此可以服务任意领域包。
 *
 * 这个文件不允许 import 任何 fetch / 模型客户端 / 具体领域包。
 */

import { STATUS, JUDGEABLE_KINDS, DISPLAY_ONLY } from './types.js';

/** 从领域包构造字段索引 */
export function buildFieldIndex(pack) {
  return Object.fromEntries(pack.fields.map((f) => [f.key, f]));
}

/** 单条前提求值：satisfied | conflicted | unknown */
export function evalPrecondition(pre, profile) {
  const raw = profile[pre.field];

  if (raw === undefined || raw === null || raw === '') {
    return { result: 'unknown', reason: 'unanswered' };
  }

  const actual = typeof raw === 'number' ? raw : String(raw);

  switch (pre.op) {
    case 'eq':
      return actual === pre.value ? { result: 'satisfied' } : { result: 'conflicted', actual };
    case 'neq':
      return actual !== pre.value ? { result: 'satisfied' } : { result: 'conflicted', actual };
    case 'in': {
      const list = Array.isArray(pre.value) ? pre.value : [pre.value];
      return list.includes(actual) ? { result: 'satisfied' } : { result: 'conflicted', actual };
    }
    case 'gte':
      return Number(actual) >= Number(pre.value) ? { result: 'satisfied' } : { result: 'conflicted', actual };
    case 'lte':
      return Number(actual) <= Number(pre.value) ? { result: 'satisfied' } : { result: 'conflicted', actual };
    default:
      return { result: 'unknown', reason: 'unknown_op' };
  }
}

/**
 * 卡片状态。优先级固定，无权重、无百分比、无阈值。
 *
 *   任一 hard 前提冲突   → 关键前提冲突
 *   否则任一 hard 未作答 → 证据不足待核实
 *   否则                 → 部分可借鉴
 */
export function status(card, profile) {
  if (card.unmappedPreconditions && card.unmappedPreconditions.length > 0) {
    return STATUS.INSUFFICIENT;
  }

  const evals = card.preconditions.map((p) => ({
    pre: p,
    ...evalPrecondition(p, profile),
  }));

  if (evals.some((e) => e.pre.necessity === 'hard' && e.result === 'conflicted')) {
    return STATUS.CONFLICT;
  }
  if (evals.some((e) => e.pre.necessity === 'hard' && e.result === 'unknown')) {
    return STATUS.INSUFFICIENT;
  }
  return STATUS.PARTIAL;
}

/** 这条建议依赖哪些字段（display 类字段被排除） */
export function dependsOn(card, fieldIndex) {
  const set = new Set();
  for (const p of card.preconditions) {
    const meta = fieldIndex[p.field];
    if (!meta) continue;
    if (meta.kind === DISPLAY_ONLY) continue;
    if (!JUDGEABLE_KINDS.has(meta.kind)) continue;
    set.add(p.field);
  }
  return set;
}

/** 找出两份画像之间真正变化的字段 */
export function changedFields(prev, next) {
  const keys = new Set([...Object.keys(prev || {}), ...Object.keys(next || {})]);
  const out = [];
  for (const k of keys) {
    const a = prev ? prev[k] : undefined;
    const b = next ? next[k] : undefined;
    if (String(a ?? '') !== String(b ?? '')) out.push(k);
  }
  return out;
}

/**
 * 条件切换求值。
 *
 * touched=false 的卡片不做任何重算、不进表达层，
 * 直接复用缓存 —— "改无关信息不改判"由这一行保证。
 */
export function diffProfile(cards, prevProfile, nextProfile, fieldIndex, renderCache) {
  const changed = changedFields(prevProfile, nextProfile);

  return cards.map((card) => {
    const deps = dependsOn(card, fieldIndex);
    const hit = changed.filter((f) => deps.has(f));

    if (hit.length === 0) {
      const s = status(card, prevProfile);
      return {
        card,
        touched: false,
        status: s,
        statusNext: s,
        hit: [],
        render: renderCache ? renderCache[card.id] : null,
      };
    }

    const from = status(card, prevProfile);
    const to = status(card, nextProfile);
    const flipped = card.preconditions
      .filter((p) => hit.includes(p.field))
      .map((p) => {
        const before = evalPrecondition(p, prevProfile);
        const after = evalPrecondition(p, nextProfile);
        return { field: p.field, necessity: p.necessity, before, after, changed: before.result !== after.result };
      })
      .filter((x) => x.changed);

    return { card, touched: true, status: from, statusNext: to, hit, flipped };
  });
}

/** 四类变化的确定性映射，全部从数据算出，不让模型归类 */
export function classifyChanges(cards, prevProfile, nextProfile, fieldIndex) {
  const diffs = diffProfile(cards, prevProfile, nextProfile, fieldIndex, null);
  const changed = changedFields(prevProfile, nextProfile);

  const lostBasis = diffs.filter((d) => d.touched && d.statusNext === STATUS.CONFLICT);

  const costRemains = diffs.filter(
    (d) => !d.touched
      && Array.isArray(d.card.costs) && d.card.costs.length > 0
      && d.status !== STATUS.CONFLICT,
  );

  // 取舍更重要：改动的是 value 类字段，且存在 tradeoffAxis 相反的两条卡同时可借鉴
  const changedValue = changed.filter((f) => fieldIndex[f] && fieldIndex[f].kind === 'value');
  let tradeoffSharper = [];
  if (changedValue.length > 0) {
    const partial = diffs.filter((d) => d.statusNext === STATUS.PARTIAL && d.card.tradeoffAxis);
    if (new Set(partial.map((d) => d.card.tradeoffAxis)).size >= 2) tradeoffSharper = partial;
  }

  const stillUncertain = diffs.filter(
    (d) => d.statusNext === STATUS.INSUFFICIENT
      || (d.card.factualClaims || []).some((c) => c.status === 'unverified'),
  );

  return { diffs, lostBasis, costRemains, tradeoffSharper, stillUncertain, changed };
}

/**
 * D12：越顺从用户的卡片，反例越不许收起来。
 * 只有"关键前提冲突"才允许收起 —— 该建议前提已不成立，
 * 其反例不再构成对用户倾向的挑战。信息不足时必须展示。
 */
export function mustShowCounterexample(card, profile) {
  if (!card.counterexample) return false;
  return status(card, profile) !== STATUS.CONFLICT;
}

/** 反例是否需要额外强调（用户正倾向于它时） */
export function counterexampleIsUrgent(card, profile) {
  return mustShowCounterexample(card, profile) && status(card, profile) === STATUS.PARTIAL;
}

/** 盲区提示（D10）：材料分布一边倒时提示样本缺失 */
export function corpusBlindSpots(cards) {
  const spots = [];
  const total = cards.length;
  if (total === 0) return spots;

  const count = (k) => cards.filter((c) => c.sampleKind === k).length;
  const successes = count('success');
  const failures = count('failure');
  const marketing = count('marketing');

  if (failures === 0) {
    spots.push({
      kind: 'missing_failure',
      text: `当前 ${total} 条材料没有一条是"做了但没换来预期"的经历。高赞不等于普遍规律，这条盲区会影响你对成功率的判断。`,
    });
  } else if (failures / total < 0.2) {
    spots.push({
      kind: 'few_failure',
      text: `${total} 条材料里只有 ${failures} 条失败或退出经历。成功者的叙述天然缺少"如果重来"的反面证据。`,
    });
  }

  if (successes > 0 && successes === total) {
    spots.push({
      kind: 'all_success',
      text: '全部材料都是成功案例。这类样本无法回答"有多少人失败了"。',
    });
  }

  // 营销内容混入是比样本比例更值得提醒的盲区：
  // 它不是"视角偏了"，而是发布者与结论之间存在利益关系。
  if (marketing > 0) {
    spots.push({
      kind: 'has_marketing',
      text: `${total} 条材料里有 ${marketing} 条来自招生、中介或推广类账号。这类内容已标为"证据不足"不参与判断，但它们在真实搜索结果里排得很靠前。`,
    });
  }

  return spots;
}
