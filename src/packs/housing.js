/**
 * 领域包：要不要在工作城市买房
 *
 * 这个包存在的意义是证明判定内核与领域无关：
 * 它的字段表与读研包没有一个字段重合，但 core/judge.js 一行代码都不用改。
 */

import { KIND, DISPLAY_ONLY } from '../core/types.js';

export default {
  id: 'housing',
  name: '工作城市买房',
  question: '要不要在工作的城市买房',

  mockPage: {
    questionTitle: '要不要在工作的城市买房？',
    questionMeta: '1,576 个回答 · 893 万次浏览',
    questionBody: '在这个城市工作四年了，手上攒了一些首付。身边人都说再不买就更买不起，但工作也不算特别稳定，怕背上月供以后动不了。',
  },

  queries: [
    { tag: 'core', q: '要不要在工作城市买房' },
    { tag: 'regret', q: '买房 后悔 月供 压力大' },
    { tag: 'mechanism', q: '租房还是买房 租售比 算账' },
  ],

  coreFields: ['monthly_payment_ratio', 'cash_left_after_down', 'city_settled'],

  fields: [
    {
      key: 'monthly_payment_ratio',
      kind: KIND.RESOURCE,
      label: '月供占家庭月收入的比例',
      question: '如果买下来，月供大概占你家庭月收入的多少？',
      options: [
        { value: 'under_30', label: '三成以内' },
        { value: '30_50', label: '三到五成' },
        { value: 'over_50', label: '超过五成' },
      ],
      hint: '多数"月供还得起就行"的说法，只算了每个月，没算手上还剩多少。',
    },
    {
      key: 'cash_left_after_down',
      kind: KIND.RESOURCE,
      label: '付完首付后手上剩余现金',
      question: '交完首付和税费，你手上还能留下几个月的生活开支？',
      options: [
        { value: 'over_12m', label: '一年以上' },
        { value: '6_12m', label: '半年到一年' },
        { value: 'under_6m', label: '不到半年' },
        { value: 'almost_none', label: '基本清空' },
      ],
      hint: '月供是慢慢流出去的血，现金是一次性失掉的血。',
    },
    {
      key: 'city_settled',
      kind: KIND.FACT,
      label: '是否确定长期留在这个城市',
      question: '未来五到十年，你确定会留在这个城市吗？',
      options: [
        { value: 'yes', label: '确定会留下' },
        { value: 'maybe', label: '大概会，但不确定' },
        { value: 'no', label: '可能会换城市' },
      ],
    },
    {
      key: 'job_stability',
      kind: KIND.FACT,
      label: '收入稳定性',
      question: '你的收入来源稳定吗？',
      options: [
        { value: 'stable', label: '稳定，体制内或长期合同' },
        { value: 'normal', label: '一般，正常上班' },
        { value: 'volatile', label: '不稳定，行业波动大或自由职业' },
      ],
    },
    {
      key: 'rent_to_price_ratio',
      kind: KIND.CONTEXT,
      label: '目标房源的租售比',
      question: '同小区同户型，月租大概是房价的多少？（年租金÷房价）',
      options: [
        { value: 'over_3', label: '3% 以上' },
        { value: '2_3', label: '2%–3%' },
        { value: 'under_2', label: '不到 2%' },
        { value: 'unknown', label: '没算过' },
      ],
      hint: '租售比上升也可能是房价跌得比租金快，不一定代表房东收得更多。',
    },
    {
      key: 'purchase_eligible',
      kind: KIND.CONTEXT,
      label: '是否符合当地购房资格',
      question: '你在这个城市符合限购和贷款资格吗？',
      options: [
        { value: 'yes', label: '符合' },
        { value: 'no', label: '不符合' },
        { value: 'unknown', label: '还没查' },
      ],
    },
    {
      key: 'family_support',
      kind: KIND.RESOURCE,
      label: '是否有家庭资助',
      question: '首付里有家里出的部分吗？',
      options: [
        { value: 'substantial', label: '有，占比不小' },
        { value: 'some', label: '有一些' },
        { value: 'none', label: '全靠自己' },
      ],
    },
    {
      key: 'housing_need',
      kind: KIND.VALUE,
      label: '买房主要解决什么',
      question: '你买房最想解决的是什么？',
      options: [
        { value: 'settle', label: '安定感，不想再搬家' },
        { value: 'school', label: '孩子入学或落户' },
        { value: 'invest', label: '资产保值增值' },
        { value: 'pressure', label: '周围人都买了，怕落后' },
      ],
    },
    {
      key: 'flexibility_value',
      kind: KIND.VALUE,
      label: '你更看重什么',
      question: '如果只能保一个，你更想保哪个？',
      options: [
        { value: 'stability', label: '居住稳定和装修自由' },
        { value: 'flexibility', label: '换城市换工作的余地' },
        { value: 'cashflow', label: '手上的现金和安全感' },
      ],
    },
    {
      key: 'age',
      kind: DISPLAY_ONLY,
      label: '年龄',
      question: '你今年多大？',
      input: 'number',
      unit: '岁',
    },
  ],

  switches: [
    { label: '如果付完首付手上就没钱了', patch: { cash_left_after_down: 'almost_none' } },
    { label: '如果工作可能会换城市', patch: { city_settled: 'no' } },
    { label: '如果月供超过收入一半', patch: { monthly_payment_ratio: 'over_50' } },
  ],

  nextTasks: [
    {
      match: (p) => p.cash_left_after_down === 'almost_none' || p.cash_left_after_down === 'under_6m',
      title: '先算一笔"现金账"，不是月供账',
      body: '多数买房焦虑不是月供太高，是付完首付手上没钱了。这两笔账要分开算。',
      steps: [
        '列出首付 + 契税 + 中介费 + 装修的全部现金支出，看交完还剩多少',
        '按失业 6 个月测算：这笔余钱够不够覆盖月供加生活开支',
        '如果不够，考虑降低总价或提高贷款比例，把现金留在手上',
      ],
    },
    {
      match: (p) => p.city_settled === 'no' || p.city_settled === 'maybe',
      title: '去确认这个城市的"留下成本"',
      body: '城市还没定就买房，最大代价不是钱，是失去换城市的余地。',
      steps: [
        '算清楚如果三年内要走，这套房的卖出成本是多少（税费＋中介＋可能的价差）',
        '核对当地租房能不能解决你真正在意的事（落户、学位、稳定性）',
        '把"先租两年再定"当成一个正式选项来比，而不是退而求其次',
      ],
    },
    {
      match: () => true,
      title: '去查同小区同户型的真实租金与成交价',
      body: '这两个数字放在一起，比争论"该不该买"直观得多。',
      steps: [
        '找同小区、相近面积楼层的实际成交价（不是挂牌价）',
        '找同小区可租到的真实月租（不要拿豪装出租比毛坯出售）',
        '算年租金÷房价，再和你所在城市的平均水平对一下',
      ],
    },
  ],

  caveat: '这个工具不判断你该不该买房。它只告诉你，你看到的那些建议各自成立在什么条件下，以及你现在还缺哪些数字。',
};
