// The same vocabulary drives the preview and the saved plan. Keep the reader's
// original clue records intact so deleting a plan also removes its influence.
export const PLAN_LIMIT = 600;
const planPhrases = {
  income_interruptible: {
    no: /^(?:不能断工资|不能没有工资|需要保留(?:工资|收入)|不能中断收入)/,
    yes: /^(?:可以暂时没有(?:工资|收入)|能承受一段时间没有收入)/
  },
  goal_type: {
    switch_field: /^(?:想|打算|准备|计划|希望)(?:转行|换个方向|转到|转向|转(?!正|让|给|交|发|告|账|学|身|圈|弯|头|眼|手|过来|回去|达))/,
    credential: /^(?:想|希望|为了|读研是为了)(?:跨过学历门槛|达到岗位的学历要求)/,
    research: /^(?:想做研究|想走科研路线|读研是为了做研究)/
  },
  study_time: {
    evening: /^(?:在职备考|边(?:工作|上班)边(?:备考|复习)|只能(?:在)?(?:下班后|业余时间|晚上|周末)(?:的时间)?(?:准备|复习|学习|备考))/,
    fulltime: /^(?:能|可以|计划|打算|准备)(?:全职|脱产)(?:准备|复习|学习|备考)/
  },
  career_stage: {
    graduate: /^(?:是(?:一名|一个)?)?应届(?:毕业生|生)$/,
    experienced: /^(?:已经|已有|有)(?:[一二三四五六七八九十几多\d]+年)?工作经验|^(?:参加工作|工作)(?:了)?[一二三四五六七八九十\d]+年$/
  },
  study_independence: {
    independent: /^(?:能|可以|习惯)(?:自己|独立)(?:安排|规划)(?:备考|复习|学习)|^(?:能|可以)按自己的(?:计划|节奏)(?:学习|复习|备考)/,
    structured: /^(?:需要|得靠|希望)(?:外部|别人|他人|老师|有人|人)(?:来)?(?:督促|监督|盯着)|^得有人(?:督促|监督|盯着)/
  },
  household: {solo: /^(?:一个人住|自己一个人住|独居)/, shared: /^(?:与|跟|和)(?:他人|家人|朋友|室友)(?:一起住|同住|合住)/},
  housing: {rent: /^(?:租房住|在外租房|是租客|租房生活|租客$)/, landlord: /^(?:是房东|作为房东出租|房东$)/},
  travel_party: {
    solo: /^(?:打算|准备|计划|想|常常|经常|习惯|喜欢)?(?:自己)?(?:一个人|独自)(?:去)?(?:旅行|旅游|出游)/,
    family: /^(?:打算|准备|计划|想)?(?:(?:和|跟|陪)(?:家人|爸妈|父母)(?:一起)?(?:出游|旅游|旅行|同行)|带(?:孩子|爸妈|父母)(?:一起)?(?:出游|旅行|旅游))/
  },
  travel_style: {independent: /^(?:习惯|喜欢|打算|想|计划|更喜欢)自由行/, group: /^(?:习惯|喜欢|打算|想|计划|更喜欢)跟团/},
  writing_stage: {beginner: /^(?:刚开始(?:练习)?写(?:作|文)|是写作新手|写作新手$)/, practiced: /^(?:持续创作多年|已经写作多年)/},
  target_role_requires_degree: {yes: /^(?:我的)?目标岗位(?:明确|硬性)?要求硕士/, no: /^(?:我的)?目标岗位(?:明确)?(?:不要求硕士|没有硕士门槛)/}
};

export function readPlan(records) {
  const plan = records?.customPlan;
  return {text: typeof plan?.text === 'string' ? plan.text.slice(0, PLAN_LIMIT) : '',
    skipped: Array.isArray(plan?.skipped) ? plan.skipped.filter(k => typeof k === 'string') : []};
}
export function planSignals(text, fields) {
  const byField = new Map();
  const sentences = String(text || '').slice(0, PLAN_LIMIT).match(/[^。！？!?；;\n]+[。！？!?；;]?/gu) || [];
  for (const sentence of sentences) {
    if (/[?？「」『』“”"《》]|如果|假如|假设|要是|是不是|要不要|是否|不确定|也许|可能|还是说|或者|不再|不想|不是我的|据说|以前|曾经|别人说|朋友说|建议|但现在不/.test(sentence)) continue;
    // An omitted subject is fine in the reader's own plan, not in reported speech.
    if (/(?:朋友|同事|家人|他|她|你)(?:觉得|说|认为|的计划|打算|想|需要|让我|告诉)/.test(sentence)) continue;
    for (const raw of sentence.split(/[，,、。！!；;]|并且|而且|同时/)) {
      const proof = raw.trim();
      const clause = proof.replace(/^(?:(?:我的计划是|计划是|我自己|我的(?=目标岗位)|我是|我|现在|目前|平时|这次|接下来|另外|也|备考时|复习时|准备考国网时))+/u,'');
      if (!clause || /(?:还是|并非|其实不|这不对|才怪|吗$|呢$|的话|以前|可惜没|还做不到|却做不到)/.test(clause)) continue;
      for (const {key, options} of fields) {
        for (const [value,label] of Object.entries(options)) {
          if (clause !== label && !planPhrases[key]?.[value]?.test(clause)) continue;
          const found = byField.get(key);
          if (!found) byField.set(key, {field:key, value, proof, token:key+':'+value});
          else if (found.value !== value) found.ambiguous = true;
        }
      }
    }
  }
  return [...byField.values()].filter(s => !s.ambiguous);
}

export function resolvePlan(records, fields) {
  const merged = {};
  for (const f of fields) if (records?.[f.key]) merged[f.key] = records[f.key];
  const plan = readPlan(records);
  if (!plan.text) return merged;
  for (const s of planSignals(plan.text, fields)) {
    if (!plan.skipped.includes(s.token)) merged[s.field] = {value:s.value, allowed:true, origin:'自定义计划', proof:s.proof};
  }
  return merged;
}
