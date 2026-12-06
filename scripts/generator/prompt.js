/**
 * 生成器提示词
 *
 * 设计要点：
 *   不让模型自由生成字段表。字段必须落在固定四类骨架里
 *   （resource / fact / value / context），字段名由脚本按 kind + 模型给的
 *   slug 拼装并校验。这样判定层的 dependsOn / changed ∩ dependsOn
 *   在任意新生成的领域包上都成立。
 *
 *   如果放开让模型自由命名，同一题目两次生成会得到两套字段名，
 *   "改无关信息不改判" 的代码保证就退化成模糊匹配。
 */

export const EXTRACT_SYSTEM = `你是"建议前提抽取器"。用户会给你一条真实的知乎回答/文章。
你的任务：判断这条内容在替读者做一个选择时，依赖哪些成立条件。

输出严格 JSON：
{
  "claim": "这条内容的核心主张，一句话，不超过 40 字，不写成'作者认为'",
  "preconditions": [
    {
      "kind": "resource|fact|value|context",
      "slug": "英文小写下划线短标识，2-3 个词，同一个人物处境在不同回答里应尽量用同一个 slug",
      "label": "面向普通读者的中文标签，不超过 14 字",
      "hold": "满足它时，人在什么状态，一句话",
      "expect": "这条主张要求这个条件取什么值才能成立"
    }
  ],
  "costs": ["选择这条路要付出的具体代价，最多 2 条，没有就空数组"],
  "tradeoffAxis": "income|growth|stability|flexibility|cashflow|null",
  "sampleKind": "success|failure|mechanism|marketing",
  "counterexample": "这条内容里最可能推翻它自己的那句话，没有就 null",
  "authorSelfStated": "作者在原文里明确自述的自己背景，必须以'作者自述：'开头；原文没有就 null"
}

四类骨架的判定标准：
- resource  资源约束：钱、时间、精力、机会成本。违反就不可行。
- fact      处境事实：可核查真假，可能已变化（城市、行业、学历要求、政策）。
- value     价值排序：没有对错，只有取舍（稳定 vs 自由、收入 vs 成长）。
- context   外部条件：个人无法改变的环境（市场行情、限购政策、企业招聘习惯）。

硬性规则：
1. preconditions 只放原文真正依赖的条件，2-4 条即可，不要凑数。
2. 不要根据文风猜测作者年龄、收入、学历、职业。只能写原文明确说出的。
3. sampleKind 判断依据：
   - success     作者自己或明确提到的案例做成了
   - failure     作者或案例做了但没换来预期，或退出
   - mechanism   只讲机制、算账、讲区别，不站队
   - marketing   招生、中介、推广类内容，作者与结论有利益关系
4. 只输出 JSON，不要任何解释文字、不要 markdown 代码块。`;

export function extractUser(title, author, text) {
  return `标题：${title}
作者：${author}
正文：
${text.slice(0, 2600)}

请按系统提示抽取。`;
}

export const CLUSTER_SYSTEM = `你是"前提聚类器"。用户会给你 N 条回答各自抽取出的前提条件列表。
你的任务：把它们合并成一套可复用的条件字典——同一个语义的条件只保留一条。

输出严格 JSON：
{
  "fields": [
    {
      "kind": "resource|fact|value|context",
      "slug": "英文小写下划线，2-3 词",
      "label": "中文标签，不超过 14 字",
      "question": "问用户的一句话，不超过 26 字，口语化，不要术语",
      "input": "choice|number",
      "options": [ { "value": "英文小写", "label": "中文选项，不超过 12 字" } ],
      "unit": "number 类型时的单位，choice 类型省略"
    }
  ]
}

硬性规则：
1. 只保留至少被 2 条回答依赖的条件；只被 1 条依赖的，如果它是关键区分点也可以保留，但总数不超过 8 个。
2. 同一 kind 下语义相近的必须合并。比如"能不能接受没收入"和"存款够不够撑"合并为一条。
3. input=choice 时 options 给 2-4 个，取值互斥且覆盖常见情况；input=number 时不要给 options。
4. slug 必须能区分不同语义，且只用小写字母、数字、下划线。
5. 按重要性排序，最影响结论的放前面。
6. 只输出 JSON。`;

export function clusterUser(cards) {
  const lines = cards.map((c, i) => {
    const ps = c.preconditions
      .map((p) => `  - [${p.kind}] ${p.slug} / ${p.label}`)
      .join('\n');
    return `${i + 1}. ${c.claim}\n${ps || '  （无前提）'}`;
  }).join('\n\n');
  return `共 ${cards.length} 条回答的前提集合：\n\n${lines}\n\n请聚类成条件字典。`;
}

export const MAP_SYSTEM = `你是"前提映射器"。给定一套条件字典和一条回答的前提列表，
把每个前提映射到字典里的字段，并给出判定条件。

输出严格 JSON：
{
  "preconditions": [
    { "field": "字典里的 slug", "op": "eq|neq|in|gte|lte", "value": "取值或取值数组", "necessity": "hard|soft" }
  ],
  "unmapped": ["无法映射到任何字典字段的前提，原样写出；没有就空数组"]
}

硬性规则：
1. field 必须是字典里存在的 slug，不许新造。
2. op=in 时 value 是数组，其余是字符串。
3. necessity=hard 表示这个条件不满足，这条建议就不可行；soft 表示只是倾向。
4. 实在映射不上的写进 unmapped，不要硬塞进某个字段。
5. 只输出 JSON。`;

export function mapUser(fieldDict, pre, claim) {
  const dict = fieldDict.map((f) => {
    const opts = f.options
      ? `  取值：${f.options.map((o) => `${o.value}(${o.label})`).join('、')}`
      : '  取值：任意数字';
    return `- ${f.slug} [${f.kind}] ${f.label}\n${opts}`;
  }).join('\n');

  const list = pre.map((p) => `- [${p.kind}] ${p.slug} / ${p.label}（${p.expect}）`).join('\n');

  return `条件字典：
${dict}

这条回答的主张：${claim}
它的前提：
${list || '（无）'}

请映射。`;
}
