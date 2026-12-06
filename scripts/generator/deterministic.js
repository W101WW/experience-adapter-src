/**
 * 确定性回退引擎（v2）
 *
 * v1 的做法是从句子里切片当字段标签，结果是
 * "公务员这份工作最大的好处就是…" 这种无法作为提问的标签，
 * 且 8 条里 6 条映射失败。原因很清楚：
 * 从自由文本里"长出"字段名这件事，规则做不了。
 *
 * v2 换思路：**不生成字段，只识别维度。**
 *
 * 任何"要不要做某事"的决策，其成立条件都落在有限个通用维度上
 * （钱够不够、时间够不够、资格符不符、能不能承受失败、
 *  在不在意稳定、外部环境是否支持……）。
 * 这些维度与领域无关，可以预先定义好标签和问法；
 * 规则引擎只负责判断"这篇文章依赖哪几个维度"。
 *
 * 这样产出的字段表一定可读、一定能提问、一定能被映射命中。
 * 代价是维度固定（12 个），不如模型那样能发现领域特有条件。
 * 产物会标 source=deterministic，界面明示"规则识别"。
 */

/**
 * 通用决策维度表。
 * 每个维度：触发词（命中即认为文章依赖它）+ 现成的标签/问法/选项。
 */
const DIMENSIONS = [
  {
    key: 'money_runway',
    kind: 'resource',
    label: '能否承受收入中断',
    question: '如果一段时间没有收入，你能撑住吗？',
    options: [
      { value: 'yes', label: '能，有积蓄或支持' },
      { value: 'partial', label: '能撑一阵，但紧张' },
      { value: 'no', label: '不能，需要持续收入' },
    ],
    triggers: ['收入', '工资', '存款', '积蓄', '没钱', '断供', '月供', '学费', '经济压力', '养家', '房贷'],
    negative: 'no',
  },
  {
    key: 'time_cost',
    kind: 'resource',
    label: '愿意投入的时间',
    question: '你愿意为这件事投入多长时间？',
    options: [
      { value: 'long', label: '两三年也可以' },
      { value: 'short', label: '最多一年' },
      { value: 'none', label: '不想长期投入' },
    ],
    triggers: ['备考', '脱产', '时间成本', '几年', '两年', '三年', '耗', '周期', '长期'],
    negative: 'none',
  },
  {
    key: 'failure_tolerance',
    kind: 'resource',
    label: '能否接受失败',
    question: '如果没成，你能接受这个结果吗？',
    options: [
      { value: 'yes', label: '能，想清楚了' },
      { value: 'no', label: '不能，代价太大' },
    ],
    triggers: ['失败', '考不上', '落榜', '没成', '风险', '退路', '后悔', '沉没成本', '上岸'],
    negative: 'no',
  },
  {
    key: 'eligibility',
    kind: 'fact',
    label: '是否符合硬性资格',
    question: '年龄、学历、专业这些硬条件，你符合吗？',
    options: [
      { value: 'yes', label: '都符合' },
      { value: 'partial', label: '有一项不太符合' },
      { value: 'unverified', label: '还没查过' },
    ],
    triggers: ['年龄', '学历', '专业', '应届', '资格', '限制', '要求', '门槛', '35岁', '报考条件', '政策规定'],
    negative: 'partial',
  },
  {
    key: 'current_track',
    kind: 'fact',
    label: '现状是否还有出路',
    question: '保持现状，情况会变好吗？',
    options: [
      { value: 'yes', label: '会，还有空间' },
      { value: 'no', label: '不会，基本到顶' },
      { value: 'unknown', label: '说不清' },
    ],
    triggers: ['现在的工作', '当前', '天花板', '上升', '晋升', '瓶颈', '重复', '没前途', '熬'],
    negative: 'yes',
  },
  {
    key: 'competition',
    kind: 'context',
    label: '竞争激烈程度',
    question: '你了解这件事现在有多难吗？',
    options: [
      { value: 'high', label: '非常激烈' },
      { value: 'medium', label: '一般' },
      { value: 'unknown', label: '不清楚' },
    ],
    triggers: ['竞争', '卷', '报录比', '上千人', '几百比一', '难度', '内卷', '人数', '扩招', '缩招'],
    negative: 'high',
  },
  {
    key: 'external_trend',
    kind: 'context',
    label: '外部环境走向',
    question: '这个方向未来几年的环境，你怎么判断？',
    options: [
      { value: 'good', label: '在变好' },
      { value: 'bad', label: '在变差' },
      { value: 'unknown', label: '看不准' },
    ],
    triggers: ['经济', '下行', '行情', '趋势', '市场', '裁员', '红利', '政策', '前景', '未来几年'],
    negative: 'bad',
  },
  {
    key: 'value_stability',
    kind: 'value',
    label: '对稳定的看重程度',
    question: '稳定和可能性，你更想要哪个？',
    options: [
      { value: 'stability', label: '稳定更重要' },
      { value: 'upside', label: '要有向上空间' },
      { value: 'balanced', label: '都想要一些' },
    ],
    triggers: ['稳定', '安稳', '铁饭碗', '编制', '不失业', '保障', '踏实', '风险偏好', '厌恶风险'],
    negative: 'upside',
  },
  {
    key: 'value_autonomy',
    kind: 'value',
    label: '对自主度的需求',
    question: '你能接受按部就班、听安排的工作方式吗？',
    options: [
      { value: 'fine', label: '可以接受' },
      { value: 'hard', label: '很难接受' },
    ],
    triggers: ['自由', '自主', '束缚', '按部就班', '听安排', '体制', '领导', '人情', '规矩', '压抑'],
    negative: 'hard',
  },
  {
    key: 'income_expectation',
    kind: 'value',
    label: '收入预期',
    question: '你对收入的期待是什么？',
    options: [
      { value: 'enough', label: '够生活就行' },
      { value: 'high', label: '希望明显提升' },
    ],
    triggers: ['收入', '工资', '待遇', '大富大贵', '赚钱', '薪水', '涨薪', '清贫', '够花'],
    negative: 'high',
  },
  {
    key: 'family_pressure',
    kind: 'context',
    label: '家人的意见',
    question: '家人对这个选择是什么态度？',
    options: [
      { value: 'support', label: '支持' },
      { value: 'oppose', label: '反对' },
      { value: 'neutral', label: '不干预' },
    ],
    triggers: ['父母', '家人', '家里', '催', '反对', '支持', '相亲', '结婚', '孩子'],
    negative: 'oppose',
  },
  {
    key: 'info_verified',
    kind: 'fact',
    label: '是否核实过真实情况',
    question: '你问过真正在做这件事的人吗？',
    options: [
      { value: 'yes', label: '问过，了解' },
      { value: 'no', label: '还没有' },
    ],
    triggers: ['了解', '核实', '打听', '问过', '实际情况', '真实', '以为', '想象', '误解', '刻板印象'],
    negative: 'no',
  },
];

function countTriggers(text, triggers) {
  let n = 0;
  for (const t of triggers) {
    const m = text.split(t).length - 1;
    n += m;
  }
  return n;
}

/** 提炼主张：找最像"给建议"的那句，并去掉叙事前缀 */
function extractClaim(doc) {
  const sents = (doc.text || '')
    .split(/[。！？\n；;]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10 && s.length <= 90);

  const score = (s) => {
    let v = 0;
    if (/值得|不值得|应该|不该|建议|别去|可以考虑|适合|不适合|才去|再去/.test(s)) v += 3;
    if (/如果|只要|除非|前提|关键在于|取决于/.test(s)) v += 2;
    if (/^(我|他|她|朋友|同事|有个)/.test(s)) v -= 2;   // 叙事开头降权
    if (/[0-9]{2,}/.test(s)) v += 1;
    return v;
  };

  const best = sents.map((s) => ({ s, v: score(s) })).sort((a, b) => b.v - a.v)[0];
  const picked = best && best.v > 0 ? best.s : (sents[0] || doc.title);
  return picked.replace(/^[，,、\s]+/, '').slice(0, 60);
}

/** 抽取：返回这篇文章依赖哪些维度 */
export function deterministicExtract(doc) {
  const text = doc.text || '';

  const hits = DIMENSIONS
    .map((d) => ({ d, n: countTriggers(text, d.triggers) }))
    .filter((x) => x.n >= 2)                 // 至少命中两次，避免偶然提及
    .sort((a, b) => b.n - a.n)
    .slice(0, 4);

  const preconditions = hits.map(({ d, n }) => ({
    kind: d.kind,
    slug: d.key,
    label: d.label,
    hold: d.question,
    expect: '需要满足',
    _support: n,
  }));

  // 代价
  const costs = text
    .split(/[。！？\n]/)
    .filter((s) => /代价|成本|压力|放弃|牺牲|失去|风险/.test(s) && s.length >= 8 && s.length <= 40)
    .slice(0, 2)
    .map((s) => s.trim().slice(0, 26));

  let sampleKind = 'mechanism';
  if (/后悔|失败|考不上|没上岸|教训|不如当初|早知道/.test(text)) sampleKind = 'failure';
  else if (/上岸|考上了|成功|庆幸|值了|不后悔/.test(text)) sampleKind = 'success';
  if (/报名|咨询|课程|招生|一对一|扫码|私信|机构|网课/.test(text)) sampleKind = 'marketing';

  const ceSent = text
    .split(/[。！？\n]/)
    .find((s) => /反而|结果却|没想到|但现实|可惜/.test(s) && s.length >= 10 && s.length <= 70);

  let authorSelfStated = null;
  const m = text.match(/(?:我|本人)(?:是|在|做|考|工作了)[^。！？\n]{4,26}/);
  if (m) authorSelfStated = `作者自述：${m[0].slice(0, 32)}`;

  const axis = /稳定|安稳|编制/.test(text) ? 'stability'
    : /收入|工资|待遇/.test(text) ? 'income'
      : /自由|自主/.test(text) ? 'flexibility'
        : /成长|上升|空间/.test(text) ? 'growth' : null;

  return {
    claim: extractClaim(doc),
    preconditions,
    costs,
    tradeoffAxis: axis,
    sampleKind,
    counterexample: ceSent ? ceSent.trim().slice(0, 90) : null,
    authorSelfStated,
  };
}

/**
 * 聚类：把识别到的维度收进字段表。
 *
 * 关键取舍：早期版本只保留被 ≥2 篇依赖的维度，结果只被 1 篇依赖的
 * 维度被丢掉，那篇卡片的前提映射不上，整张卡降级为"证据不足"。
 * 8 张卡里 5 张因此报废。
 *
 * 所以改为：**只要被识别到就进字段表**，上限 8 个。
 * 这样每张卡的前提都有归属，判定覆盖率显著提高。
 * 排序仍按被依赖次数，保证核心三问挑到的是最关键的。
 */
export function deterministicCluster(extracted) {
  const count = new Map();
  for (const c of extracted) {
    for (const p of c.preconditions) {
      count.set(p.slug, (count.get(p.slug) || 0) + 1);
    }
  }

  const keys = [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);
  // 不设上限：任何被识别到的维度都要进字段表，
  // 否则溢出的那些维度对应的卡片会全部降级。
  // 界面上只问核心三问，其余折叠，所以字段多不影响体验。

  const byKey = new Map(DIMENSIONS.map((d) => [d.key, d]));
  const fields = keys.map((k) => {
    const d = byKey.get(k);
    return {
      kind: d.kind,
      slug: d.key,
      label: d.label,
      question: d.question,
      input: 'choice',
      options: d.options,
      _support: count.get(k),
    };
  });

  return { fields };
}

/** 映射：维度 key 精确匹配，必然命中 */
export function deterministicMap(fieldDict, pre) {
  const byKey = new Map(fieldDict.map((f) => [f.slug || f.key, f]));
  const dims = new Map(DIMENSIONS.map((d) => [d.key, d]));
  const mapped = [];
  const unmapped = [];

  for (const p of pre) {
    const f = byKey.get(p.slug);
    if (!f) { unmapped.push(p.label); continue; }
    const d = dims.get(p.slug);
    // 取"正向"取值作为该建议要求的条件：第一个非负面选项
    const positive = f.options.find((o) => o.value !== d?.negative) || f.options[0];
    mapped.push({
      field: p.slug,
      op: 'eq',
      value: positive.value,
      necessity: (f.kind === 'resource' || f.kind === 'fact') ? 'hard' : 'soft',
    });
  }
  return { preconditions: mapped, unmapped };
}

export const DIMENSION_COUNT = DIMENSIONS.length;
