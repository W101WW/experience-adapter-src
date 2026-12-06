/**
 * 通用内核：类型与常量
 *
 * 这一层与具体领域无关。无论是读研、买房还是考公，
 * 建议的成立前提都可以归到下面四个类别里：
 *
 *   resource  资源约束 —— 钱、时间、机会，违反即不可行
 *   fact      处境事实 —— 有真伪，可核查，可能已变化
 *   value     价值排序 —— 没有对错，只有取舍
 *   context   外部条件 —— 政策、行业、市场，个人无法改变
 *
 * 判定引擎只认这四类，不认字段名。字段表由领域包提供。
 */

/** 前提的四个类别 */
export const KIND = {
  RESOURCE: 'resource',
  FACT: 'fact',
  VALUE: 'value',
  CONTEXT: 'context',
};

export const KIND_LABEL = {
  [KIND.RESOURCE]: '资源约束',
  [KIND.FACT]: '处境事实',
  [KIND.VALUE]: '价值排序',
  [KIND.CONTEXT]: '外部条件',
};

/**
 * 判定行为由 kind 决定，而不是由领域决定：
 *   resource / fact / context 可以参与冲突判定
 *   value 只影响取舍呈现，不单独构成"冲突"
 *   display 仅展示，不参与任何判定（天然的"改无关信息不改判"屏障）
 */
export const JUDGEABLE_KINDS = new Set([KIND.RESOURCE, KIND.FACT, KIND.CONTEXT, KIND.VALUE]);
export const DISPLAY_ONLY = 'display';

/** 卡片状态。三态，无百分比。 */
export const STATUS = {
  PARTIAL: 'partial',
  CONFLICT: 'conflict',
  INSUFFICIENT: 'insufficient',
};

export const STATUS_LABEL = {
  [STATUS.PARTIAL]: '部分可借鉴',
  [STATUS.CONFLICT]: '关键前提冲突',
  [STATUS.INSUFFICIENT]: '证据不足待核实',
};

export const OPS = new Set(['eq', 'neq', 'in', 'gte', 'lte']);
export const NECESSITY = new Set(['hard', 'soft']);

/** 样本类型，用于盲区提示 */
export const SAMPLE = {
  SUCCESS: 'success',
  FAILURE: 'failure',
  MECHANISM: 'mechanism',
  MARKETING: 'marketing',
};
