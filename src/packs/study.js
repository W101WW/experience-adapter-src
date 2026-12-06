/**
 * 领域包：辞职读研
 *
 * 领域包只提供三样东西：字段表、问法、检索配置。
 * 判定逻辑全部在 core/judge.js，本文件不含任何判断代码。
 */

import { KIND, DISPLAY_ONLY } from '../core/types.js';

export default {
  id: 'study',
  name: '辞职读研',
  question: '工作几年后，要不要辞职读研',

  /** 站内入口的模拟问题页 */
  mockPage: {
    questionTitle: '工作几年后，要不要辞职读研？',
    questionMeta: '2,841 个回答 · 1,204 万次浏览',
    questionBody: '工作三年了，岗位基本在重复，想读个研换条路。但辞职就没收入了，家里也不太支持。看了很多回答，越看越拿不定主意。',
  },

  /** 构建期检索用的三路短词 */
  queries: [
    { tag: 'core', q: '工作几年后辞职读研值得吗' },
    { tag: 'regret', q: '辞职读研 后悔 经验' },
    { tag: 'mechanism', q: '在职研究生 含金量 认可度' },
  ],

  /** 核心三问：事实 / 资源 / 价值 各一，覆盖三类分歧 */
  coreFields: ['target_role_requires_degree', 'income_interruptible', 'goal_type'],

  fields: [
    {
      key: 'target_role_requires_degree',
      kind: KIND.FACT,
      label: '目标岗位是否硬性要求硕士',
      question: '你想去的岗位，招聘要求里是不是明确写了「硕士及以上」？',
      options: [
        { value: 'yes', label: '明确要求硕士' },
        { value: 'no', label: '本科即可 / 只是优先' },
        { value: 'unverified', label: '还没核实过' },
      ],
      hint: '这是三类分歧里最容易被误判的一条：很多人把「大家都说要读研」当成了岗位要求。',
    },
    {
      key: 'income_interruptible',
      kind: KIND.RESOURCE,
      label: '能否承受一段时间没有工作收入',
      question: '如果两到三年没有工资，你能撑住吗？',
      options: [
        { value: 'yes', label: '能，有积蓄或家庭支持' },
        { value: 'partial', label: '能撑一部分，但压力大' },
        { value: 'no', label: '不能，需要持续收入' },
      ],
    },
    {
      key: 'savings_months',
      kind: KIND.RESOURCE,
      label: '现有积蓄可支撑的月数',
      question: '不算新收入，你手上的钱能支撑几个月？',
      input: 'number',
      unit: '个月',
    },
    {
      key: 'goal_type',
      kind: KIND.VALUE,
      label: '你希望读研帮你实现什么',
      question: '你读研主要是为了什么？',
      options: [
        { value: 'credential', label: '跨过某个岗位的学历门槛' },
        { value: 'switch_field', label: '转到另一个行业或职能' },
        { value: 'interest', label: '主要是个人兴趣和知识' },
        { value: 'research', label: '走学术或研究路线' },
      ],
    },
    {
      key: 'can_accept_exam_risk',
      kind: KIND.RESOURCE,
      label: '能否接受考研失败的结果',
      question: '如果考不上，同时失去了现在的工作，你能接受吗？',
      options: [
        { value: 'yes', label: '能，想清楚了' },
        { value: 'no', label: '不能，风险太大' },
      ],
    },
    {
      key: 'current_track_has_growth',
      kind: KIND.FACT,
      label: '当前岗位是否还有成长空间',
      question: '留在现在的岗位，三年后你会承担更复杂的任务吗？',
      options: [
        { value: 'yes', label: '会，还有明显上升空间' },
        { value: 'no', label: '不会，基本在重复' },
        { value: 'unknown', label: '说不清' },
      ],
    },
    {
      key: 'degree_type_acceptable',
      kind: KIND.VALUE,
      label: '能否接受非全日制',
      question: '如果非全日制能保留工作，你愿意考虑吗？',
      options: [
        { value: 'fulltime', label: '只考虑全日制' },
        { value: 'parttime', label: '愿意考虑非全日制' },
        { value: 'any', label: '都可以，看哪个更划算' },
      ],
    },
    {
      key: 'industry_age_sensitive',
      kind: KIND.CONTEXT,
      label: '所在行业是否卡年龄',
      question: '你这个行业，35 岁以后还好找工作吗？',
      options: [
        { value: 'yes', label: '卡得厉害' },
        { value: 'no', label: '不太卡' },
        { value: 'unknown', label: '不清楚' },
      ],
    },
    {
      key: 'years_worked',
      kind: DISPLAY_ONLY,
      label: '已工作年限',
      question: '你工作几年了？',
      input: 'number',
      unit: '年',
    },
    {
      key: 'tradeoff_priority',
      kind: KIND.VALUE,
      label: '你更看重什么',
      question: '如果只能保一个，你更想保哪个？',
      options: [
        { value: 'income', label: '收入和稳定性' },
        { value: 'growth', label: '长期成长和上限' },
        { value: 'interest', label: '做自己想做的事' },
      ],
    },
  ],

  /** 条件切换的预置项 */
  switches: [
    { label: '如果你不能中断收入', patch: { income_interruptible: 'no' } },
    { label: '如果你只考虑全日制', patch: { degree_type_acceptable: 'fulltime' } },
    { label: '如果你读研主要是出于兴趣', patch: { goal_type: 'interest' } },
  ],

  /** 下一步验证任务。按画像分支，第一个 match 命中者生效。 */
  nextTasks: [
    {
      match: (p) => p.target_role_requires_degree === 'yes',
      title: '去确认这个门槛是"招聘要求"还是"实际筛选习惯"',
      body: 'JD 写了硕士，不等于本科一定过不了简历关。这两件事的差别，决定你要不要付出两三年。',
      steps: [
        '找 2–3 位已经在目标岗位工作的人，直接问他们团队最近招的人是什么学历背景',
        '查这家公司近一年的招聘公告，看学历要求有没有变化',
        '如果对方说"写是这么写，实际看项目"，那你可能高估了学历的作用',
      ],
    },
    {
      match: (p) => p.income_interruptible === 'no',
      title: '去算清楚"不脱产"这条路到底差在哪',
      body: '如果不能中断收入，全日制就不在选项里了。剩下要确认的是非全日制的实际认可度。',
      steps: [
        '找到目标行业里读非全的人，问他们求职时被卡过没有',
        '核对你想报的项目是否发双证、学信网是否可查（同等学力只发学位证）',
        '确认你所在单位评职称、晋升时是否认可非全学历',
      ],
    },
    {
      match: () => true,
      title: '去核对目标岗位的真实招聘要求',
      body: '这一件事比继续搜"读研值不值"更能改变你的判断。',
      steps: [
        '打开你真正想去的 10 个岗位 JD，逐条看：写的是「硕士及以上」，还是「本科及以上、硕士优先」',
        '把明确的硬门槛岗位数、只要本科的岗位数分别记下来',
        '如果硬门槛岗位不到 3 个，"为了跨门槛读研"这个理由就该重新算',
      ],
    },
  ],

  caveat: '这个工具无法判断你该不该读研。它只能告诉你，你看到的那几条建议各自依赖什么前提，以及你现在还缺哪些信息。',
};
