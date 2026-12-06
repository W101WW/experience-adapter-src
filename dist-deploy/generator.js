/**
 * 现场生成流水线。
 *
 * 为什么独立成模块：
 *   这段逻辑原本内联在 server.js 里，意味着它一行都没被测过 ——
 *   只有真正发请求才会执行到。拆出来之后，可以注入 mock 语料
 *   在不碰网络、不依赖凭据的情况下验证整条流水线。
 *
 * 生成全程是确定性规则（触发词匹配 + 聚类 + 映射），不调模型。
 * 产出标注 source=deterministic，不冒充模型生成。
 */

const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

const CLI = process.env.ZHIHU_CLI
  || (process.env.ZHIHU_CLI_HOME
    ? path.join(process.env.ZHIHU_CLI_HOME, 'current',
      process.platform === 'win32' ? 'zhihu-cli.exe' : 'zhihu-cli')
    : 'zhihu-cli');

// ── 判定维度词表（12 个，领域无关） ───────────────────────────
const DIMENSIONS = [
  { key: 'money_runway', kind: 'resource', label: '能否承受收入中断',
    question: '如果一段时间没有收入，你能撑住吗？',
    options: [{ value: 'yes', label: '能，有积蓄或支持' }, { value: 'partial', label: '能撑一阵，但紧张' }, { value: 'no', label: '不能，需要持续收入' }],
    triggers: ['收入', '工资', '存款', '积蓄', '没钱', '断供', '月供', '学费', '经济压力', '养家', '房贷'], negative: 'no' },
  { key: 'time_cost', kind: 'resource', label: '愿意投入的时间',
    question: '你愿意为这件事投入多长时间？',
    options: [{ value: 'long', label: '两三年也可以' }, { value: 'short', label: '最多一年' }, { value: 'none', label: '不想长期投入' }],
    triggers: ['备考', '脱产', '时间成本', '几年', '两年', '三年', '耗', '周期', '长期'], negative: 'none' },
  { key: 'failure_tolerance', kind: 'resource', label: '能否接受失败',
    question: '如果没成，你能接受这个结果吗？',
    options: [{ value: 'yes', label: '能，想清楚了' }, { value: 'no', label: '不能，代价太大' }],
    triggers: ['失败', '考不上', '落榜', '没成', '风险', '退路', '后悔', '沉没成本'], negative: 'no' },
  { key: 'eligibility', kind: 'fact', label: '是否符合硬性资格',
    question: '年龄、学历、专业这些硬条件，你符合吗？',
    options: [{ value: 'yes', label: '都符合' }, { value: 'partial', label: '有一项不太符合' }, { value: 'unverified', label: '还没查过' }],
    triggers: ['年龄', '学历', '专业', '应届', '资格', '限制', '要求', '门槛', '35岁', '报考条件'], negative: 'partial' },
  { key: 'current_track', kind: 'fact', label: '现状是否还有出路',
    question: '保持现状，情况会变好吗？',
    options: [{ value: 'yes', label: '会，还有空间' }, { value: 'no', label: '不会，基本到顶' }, { value: 'unknown', label: '说不清' }],
    triggers: ['现在的工作', '当前', '天花板', '上升', '晋升', '瓶颈', '重复', '没前途', '熬'], negative: 'yes' },
  { key: 'competition', kind: 'context', label: '竞争激烈程度',
    question: '你了解这件事现在有多难吗？',
    options: [{ value: 'high', label: '非常激烈' }, { value: 'medium', label: '一般' }, { value: 'unknown', label: '不清楚' }],
    triggers: ['竞争', '卷', '报录比', '上千人', '几百比一', '难度', '内卷', '人数'], negative: 'high' },
  { key: 'external_trend', kind: 'context', label: '外部环境走向',
    question: '这个方向未来几年的环境，你怎么判断？',
    options: [{ value: 'good', label: '在变好' }, { value: 'bad', label: '在变差' }, { value: 'unknown', label: '看不准' }],
    triggers: ['经济', '下行', '行情', '趋势', '市场', '裁员', '红利', '政策', '前景'], negative: 'bad' },
  { key: 'value_stability', kind: 'value', label: '对稳定的看重程度',
    question: '稳定和可能性，你更想要哪个？',
    options: [{ value: 'stability', label: '稳定更重要' }, { value: 'upside', label: '要有向上空间' }, { value: 'balanced', label: '都想要一些' }],
    triggers: ['稳定', '安稳', '铁饭碗', '编制', '不失业', '保障', '踏实', '风险偏好'], negative: 'upside' },
  { key: 'value_autonomy', kind: 'value', label: '对自主度的需求',
    question: '你能接受按部就班、听安排的工作方式吗？',
    options: [{ value: 'fine', label: '可以接受' }, { value: 'hard', label: '很难接受' }],
    triggers: ['自由', '自主', '束缚', '按部就班', '听安排', '体制', '领导', '人情', '规矩'], negative: 'hard' },
  { key: 'income_expectation', kind: 'value', label: '收入预期',
    question: '你对收入的期待是什么？',
    options: [{ value: 'enough', label: '够生活就行' }, { value: 'high', label: '希望明显提升' }],
    triggers: ['收入', '工资', '待遇', '大富大贵', '赚钱', '薪水', '涨薪', '清贫', '够花'], negative: 'high' },
  { key: 'family_pressure', kind: 'context', label: '家人的意见',
    question: '家人对这个选择是什么态度？',
    options: [{ value: 'support', label: '支持' }, { value: 'oppose', label: '反对' }, { value: 'neutral', label: '不干预' }],
    triggers: ['父母', '家人', '家里', '催', '反对', '支持', '相亲', '结婚'], negative: 'oppose' },
  { key: 'info_verified', kind: 'fact', label: '是否核实过真实情况',
    question: '你问过真正在做这件事的人吗？',
    options: [{ value: 'yes', label: '问过，了解' }, { value: 'no', label: '还没有' }],
    triggers: ['了解', '核实', '打听', '问过', '实际情况', '真实', '以为', '想象', '误解'], negative: 'no' },
];
const DIM_MAP = new Map(DIMENSIONS.map((d) => [d.key, d]));

// ── 确定性抽取 ────────────────────────────────────────────────
function detExtract(doc) {
  const text = doc.text || '';
  const sents = text.split(/[。！？\n；;]/).map((s) => s.trim()).filter((s) => s.length >= 8);
  const claimMarkers = ['应该', '建议', '别', '不如', '值得', '最好', '不要', '只适合', '关键是'];
  const claimSent = sents.find((s) => claimMarkers.some((m) => s.includes(m))) || sents[0] || doc.title;
  const hits = DIMENSIONS.map((d) => ({
    d, n: d.triggers.reduce((acc, t) => acc + (text.split(t).length - 1), 0),
  })).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 4);
  const pres = hits.map(({ d }) => ({ kind: d.kind, slug: d.key, label: d.label, hold: d.question, expect: '需要满足' }));
  const costs = sents.filter((s) => /代价|成本|压力|放弃|牺牲|失去|风险/.test(s) && s.length <= 40)
    .slice(0, 2).map((s) => s.slice(0, 26));
  const ce = sents.find((s) => /反而|结果却|没想到|但现实/.test(s) && s.length <= 70);
  let sk = 'mechanism';
  if (/后悔|失败|考不上|没上岸/.test(text)) sk = 'failure';
  else if (/上岸|成功|庆幸/.test(text)) sk = 'success';
  if (/报名|课程|招生|扫码|机构/.test(text)) sk = 'marketing';
  const axis = /稳定/.test(text) ? 'stability'
    : /收入|工资/.test(text) ? 'income'
      : /自由/.test(text) ? 'flexibility' : null;
  return {
    claim: claimSent.slice(0, 55),
    preconditions: pres,
    costs,
    tradeoffAxis: axis,
    sampleKind: sk,
    counterexample: ce ? ce.slice(0, 80) : null,
    authorSelfStated: null,
  };
}

function detCluster(extracted) {
  const count = new Map();
  for (const c of extracted) for (const p of c.preconditions) count.set(p.slug, (count.get(p.slug) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => DIM_MAP.get(k)).filter(Boolean);
}

function detMap(fields, pre) {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const mapped = []; const unmapped = [];
  for (const p of pre) {
    const f = byKey.get(p.slug);
    if (!f) { unmapped.push(p.label); continue; }
    const dim = DIM_MAP.get(p.slug);
    const pos = (f.options || []).find((o) => o.value !== dim?.negative) || (f.options || [])[0];
    mapped.push({
      field: p.slug,
      op: 'eq',
      value: pos?.value || 'yes',
      necessity: f.kind === 'resource' || f.kind === 'fact' ? 'hard' : 'soft',
    });
  }
  return { preconditions: mapped, unmapped };
}

function simpleStatus(card, profile) {
  if (!card.preconditions.length) return 'insufficient';
  const unmet = card.preconditions.filter((p) => {
    const v = profile[p.field];
    if (v === undefined) return true;
    return p.op === 'eq' ? v !== p.value : false;
  });
  if (!unmet.length) return 'satisfied';
  if (unmet.some((p) => p.necessity === 'hard')) return 'conflict';
  return 'partial';
}

function pickCore(fields, cards) {
  const freq = new Map();
  for (const c of cards) for (const p of c.preconditions) freq.set(p.field, (freq.get(p.field) || 0) + 1);
  const sorted = [...fields].sort((a, b) => (freq.get(b.key) || 0) - (freq.get(a.key) || 0));
  const out = []; const kinds = new Set();
  for (const f of sorted) {
    if (out.length >= 3) break;
    if (!kinds.has(f.kind)) { out.push(f.key); kinds.add(f.kind); }
  }
  for (const f of sorted) { if (out.length >= 3) break; if (!out.includes(f.key)) out.push(f.key); }
  return out;
}

// ── 检索 ─────────────────────────────────────────────────────
async function searchZhihu(q, count = 8) {
  const queries = [q, `${q} 后悔 踩坑`, `${q} 成本 值不值`];
  const settled = await Promise.allSettled(queries.map((query) => run(
    CLI, ['search', 'zhihu', '--query', query, '--count', '10'], { maxBuffer: 20 * 1024 * 1024 },
  ).then(({ stdout }) => {
    const b = JSON.parse(stdout);
    if (b.Code !== 0) throw new Error(`CLI ${b.Code}: ${b.Message}`);
    return b.Data?.Items || [];
  })));

  const failures = settled.filter((r) => r.status === 'rejected');
  if (failures.length === settled.length) {
    throw new Error(failures[0].reason?.message || '检索全部失败');
  }

  const seen = new Map();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const it of r.value) {
      const k = it.ContentID || it.Url;
      if (!k || seen.has(k)) continue;
      seen.set(k, {
        id: k,
        title: (it.Title || '').replace(/ - 知乎$/, ''),
        author: it.AuthorSignature || '',
        url: it.Url || '',
        text: it.ContentText || '',
      });
    }
  }
  return [...seen.values()].filter((d) => d.url && d.text.length >= 120)
    .sort((a, b) => b.text.length - a.text.length).slice(0, count);
}

// ── 主流程 ───────────────────────────────────────────────────
/**
 * @param question 用户当前看的问题
 * @param sse      (event, data) => void，推送进度
 * @param searchFn 可注入的检索函数，默认走 zhihu-cli。测试注入 mock。
 */
async function generate(question, sse, searchFn = searchZhihu) {
  const T0 = Date.now();
  sse('step', { step: 1, text: `检索中：「${question}」` });

  let docs;
  try {
    docs = await searchFn(question, 8);
  } catch (e) {
    sse('error', { message: `检索失败：${e.message}` });
    return null;
  }
  if (docs.length < 2) {
    sse('error', { message: `只取到 ${docs.length} 条语料，不足以生成` });
    return null;
  }
  sse('step', { step: 1, text: `检索到 ${docs.length} 条回答` });

  sse('step', { step: 2, text: '抽取前提中…' });
  const extracted = docs.map((d) => ({ ...detExtract(d), _doc: d }));
  sse('step', { step: 2, text: `抽取完成，共 ${extracted.length} 条` });

  sse('step', { step: 3, text: '聚类成条件字典…' });
  const fields = detCluster(extracted);
  if (fields.length < 2) {
    sse('error', { message: '字段不足 2 个，无法判定' });
    return null;
  }
  sse('step', { step: 3, text: `得到 ${fields.length} 个判定条件` });

  sse('step', { step: 4, text: '映射前提…' });
  const id = `live_${Date.now().toString(36)}`;
  const cards = extracted.map((src, i) => {
    const m = detMap(fields, src.preconditions);
    return {
      id: `${id}-${String(i + 1).padStart(2, '0')}`,
      claim: src.claim,
      source: { url: src._doc.url, title: src._doc.title, author: src._doc.author, corpusId: src._doc.id },
      authorSelfStated: src.authorSelfStated,
      evidence: [{ text: src._doc.text.slice(0, 200) }],
      preconditions: m.unmapped.length ? [] : m.preconditions,
      unmappedPreconditions: m.unmapped,
      costs: src.costs,
      tradeoffAxis: src.tradeoffAxis,
      counterexample: src.counterexample ? { text: src.counterexample, corpusIndex: i } : null,
      factualClaims: [],
      coverage: src._doc.text.length >= 250 ? 'full_text' : 'summary_only',
      sampleKind: src.sampleKind,
      topic: '现场生成',
      sourceTextLength: src._doc.text.length,
    };
  });

  // 切换项：试算每个候选，只保留能让卡片状态真正翻转的
  const baseProfile = {};
  for (const f of fields) baseProfile[f.key] = (f.options || [])[0]?.value || 'yes';
  const switches = [];
  for (const f of fields) {
    if (switches.length >= 3) break;
    if (!f.options) continue;
    for (const opt of f.options) {
      if (opt.value === baseProfile[f.key]) continue;
      const next = { ...baseProfile, [f.key]: opt.value };
      const flips = cards.filter((c) => simpleStatus(c, baseProfile) !== simpleStatus(c, next)).length;
      if (flips > 0) {
        switches.push({ label: `如果「${f.label}」变成「${opt.label}」`, patch: { [f.key]: opt.value } });
        break;
      }
    }
  }

  const unverFact = fields.find((f) => f.kind === 'fact');
  const nextTasks = [
    ...(unverFact ? [{
      matchField: unverFact.key,
      title: `去核实「${unverFact.label}」的真实情况`,
      body: '这一项是可以查证的事实，它直接改变多条建议的适用性。',
      steps: [`找一手来源确认「${unverFact.label}」当前实际情况`, '和你现在的假设对比', '回来看哪些建议状态变了'],
    }] : []),
    {
      matchField: null,
      title: '先查清最影响判断的那一件事',
      body: `与其继续翻「${question}」的各种说法，不如去核实一条能改变结论的事实。`,
      steps: ['从上面标「待核实」的条件里挑一个最关键的', '找可核查的一手资料确认它', '重新走一遍看哪些建议变了'],
    },
  ];

  const pack = {
    id,
    name: question.slice(0, 10),
    question,
    source: 'deterministic',
    generatedAt: new Date().toISOString(),
    generatedMs: Date.now() - T0,
    mockPage: {
      questionTitle: question.endsWith('？') || question.endsWith('?') ? question : `${question}？`,
      questionMeta: `${cards.length} 条材料 · 现场生成 · ${Date.now() - T0}ms`,
      questionBody: `根据「${question}」现场检索并生成的检查器，共 ${fields.length} 个判定条件。`,
    },
    fields: fields.map((f) => ({
      key: f.key, kind: f.kind, label: f.label, question: f.question, options: f.options,
    })),
    coreFields: pickCore(fields, cards),
    switches,
    nextTasks,
    caveat: `这个检查器根据「${question}」的真实回答现场生成，前提由规则抽取（非模型），仅供参考。`,
  };

  const payload = { pack, cards, totalMs: Date.now() - T0, source: 'deterministic' };
  sse('done', payload);
  return payload;
}

module.exports = {
  DIMENSIONS, DIM_MAP, CLI,
  detExtract, detCluster, detMap, simpleStatus, pickCore,
  searchZhihu, generate,
};
