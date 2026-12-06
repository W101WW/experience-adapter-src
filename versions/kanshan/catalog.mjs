import snapshot from './catalog.json' with {type:'json'};
import {QUESTIONS} from './data.mjs';
import {R} from './engine.mjs';
/* __SNAPSHOT__ */

// Only recognize a stated situation. A subject appearing in a question title,
// a popularity signal or an unanswered profile field never supplies a match.
const situationPhrases = [
  ['study_time','evening',/边上班边备考|一边工作一边备考|我(?:是|当时是|也是)在职备考|我(?:是|当时是)边工作边|利用下班后的时间备考/],
  ['study_time','fulltime',/我(?:是|当时是|选择了|当年是)全职备考|我(?:选择了|当时是|是)脱产备考/],
  ['goal_type','switch_field',/我是半路转行|我也是半路转行|我(?:也是|自己是|当年是|是)转行|我从[^，。！？]{2,10}转行/],
  ['study_independence','structured',/对我这种自制力不太好的人来说|必须要有人盯着才可以/],
  ['study_independence','independent',/如果自制力强且学习效率高|我发现不报班纯自学也能学明白/],
  ['household','solo',/我是独居以后|我也一个人独居|一个人生活的第五年/],
  ['career_stage','graduate',/我大四在找工作时|建议应届生毕业前|对于应届毕业生来说/,'soft'],
  ['career_stage','graduate',/作为(?:一个|一名)?应届(?:毕业)?生|我(?:是|当时是|也是)(?:一名|一个)?应届(?:毕业)?生|对于应届生来说|如果你是应届生/],
  ['housing','rent',/我(?:自己|目前|现在|也是|一直|已经)?(?:在外)?租(?:房|了[一二三四五六七八九十\d]+年)|我(?:是|作为)(?:一个|一名)?租客|我(?:的|之前的)房东/],
  ['housing','rent',/自己刚开始租房时|回顾我这八年的租房史|作为一个在租房路上摸爬滚打过的人/],
  ['housing','landlord',/我有2个小房子出租/],
  ['housing','landlord',/作为(?:一名|一个)?房东|我(?:自己|本人|也是)是?(?:一个|一名)?房东/],
  ['travel_party','solo',/我(?:很喜欢|喜欢|经常|习惯|曾经|曾|试过|是)?(?:独自|一个人)(?:去旅行|出门旅行|出发旅行|旅行|出游|旅游)|我(?:是|作为)(?:一名|一个)?独行/],
  ['travel_party','family',/你们是第一次去、没有自由行经验、不会日语并且是大人带小孩|我(?:曾经|经常|这次|上次)?带(?:着)?(?:孩子|爸妈|父母|妈妈)(?:一起)?(?:去|出游|旅行)/],
  ['travel_style','independent',/我(?:很|更|比较|一直|特别)?(?:喜欢|倾向于|偏爱|习惯)(?:于)?自由行|因此去旅游一般都会选择自由行|我(?:每次|平时|一般)都(?:是|选)自由行/],
  ['travel_party','solo',/我很喜欢独自一个人去旅行|我的?一个人的旅行，我只有一次|之前一个人去过格鲁吉亚/],
  ['travel_party','solo',/独自旅行最大的好处|一个人独自旅行|独自一人出去旅行|一个人旅行其实也是很香的|一个人出去旅游，时间又不赶/,'soft'],
  ['career_stage','experienced',/本人(?:有|已有|已)?[一二三四五六七八九十\d]{1,3}年[^。，]{0,12}(?:经验|经历)/],
  ['career_stage','experienced',/(?:自|从)\d{4}年(?:起)?(?:就)?(?:一直)?从事/],
  ['travel_party','family',/我(?:是宝妈|带着?(?:孩子|娃)|带娃)[^。！？]{0,14}(?:自驾游|自驾|旅行|旅游|出游)/],
  ['writing_stage','beginner',/写作入门其实不难|写作要入门其实不算难|刚开始的时候，文章没啥阅读量|我的这篇回答也只针对知乎新人|我42岁开始写文的/,'soft'],
  ['writing_stage','beginner',/我是一个来知乎才七个多月的小白|我(?:也是|是)(?:一个|一名)?(?:写作|写文|创作)(?:小白|新手)|如果你是(?:写作|创作)新手|我(?:刚|才)开始(?:写作|写文)的时候/],
];
function extractSituations(summary) {
  const seen = new Map();
  for (const sentence of summary.match(/[^。！？!?；;]+[。！？!?；;]?/gu) || []) {
    if (/[?？]|[“”「」『』]|并不|并非|我不是/.test(sentence)) continue;
    for (const [key,value,pattern,necessity='hard'] of situationPhrases) {
      const match = pattern.exec(sentence);
      if (match) seen.set(key+'|'+value, {key,value,necessity,proof:match[0]});
    }
  }
  const candidates = [...seen.values()];
  return candidates.filter(s => !candidates.some(t => t.key === s.key && t.value !== s.value));
}
const topicMetadata = {
  '职业发展': {icon:'compass', map:['求职','转行'], focus:'岗位门槛与工作经验', fields:['career_stage','goal_type','target_role_requires_degree']},
  '学习方法': {icon:'book', map:['自学','备考'], focus:'可用时间与学习方式',fields:['study_time','study_independence','goal_type','income_interruptible']},
  '居家生活': {icon:'home', map:['住房','日常'], focus:'居住条件与日常安排',fields:['housing','household']},
  '旅行': {icon:'pin', map:['同行','行程'], focus:'同行人数与旅行方式',fields:['travel_party','travel_style']},
  '阅读写作': {icon:'leaf', map:['阅读','表达'], focus:'写作起点与练习方法',fields:['writing_stage']}
};
export const SNAPSHOT_DATE = snapshot.fetchedOn;
export const PUBLIC_TOPICS = Object.keys(topicMetadata);
export function clipExcerpt(text, length) {
  const chars = Array.from(text);
  return chars.length > length ? chars.slice(0,length).join('').trimEnd()+'…' : text;
}
function makeAnswer(raw, index) {
  const number = String(index+1).padStart(2,'0');
  const signals = extractSituations(raw.summary);
  const label = `回答 ${number}`;
  return {
    id:raw.id, url:raw.url, summary:raw.summary, name:label, number,
    title:clipExcerpt(raw.summary,32), body:[raw.summary],
    stance:signals.length?'摘要中的处境':'回答摘要',
    quote:signals.map(s=>s.proof).join(' / '),
    rules:signals.map(s=>R(s.key,s.value,s.necessity)),
    limit:signals.length?'适配依据仅限上面这段话。完整经历和其他条件可在知乎原回答中核对。':'当前摘要提供的个人处境有限，可打开原回答了解上下文。'
  };
}
function makeQuestion(raw) {
  const meta = topicMetadata[raw.topic];
  return {id:raw.id, qid:raw.id, url:raw.url, kind:'platform', topics:[raw.topic], label:raw.topic,
    title:raw.title, map:meta.map, icon:meta.icon, focus:meta.focus,fieldOrder:meta.fields,
    description:`已收录 ${raw.answers.length} 条回答摘要`,
    note:'核对范围为本页收录的知乎回答摘要。', answers:raw.answers.map(makeAnswer)};
}
// Alternate topics in the initial feed. Start with an example that can be read
// alongside the sample reader's explicitly supplied after-work study schedule.
const byTopic = new Map(PUBLIC_TOPICS.map(name=>[name, snapshot.questions.filter(q=>q.topic===name)]));
const studyGroup = byTopic.get('学习方法');
const featuredIndex = studyGroup.findIndex(q=>q.id==='2047993016112174454');
if (featuredIndex > 0) studyGroup.unshift(studyGroup.splice(featuredIndex,1)[0]);
const rotateTopics=['学习方法','居家生活','旅行','职业发展','阅读写作'];
export const CATALOG = [];
for (let i=0; i<Math.max(...[...byTopic.values()].map(group=>group.length)); i++) {
  for (const name of rotateTopics) if (byTopic.get(name)[i]) CATALOG.push(makeQuestion(byTopic.get(name)[i]));
}
export const CATALOG_TOTAL = CATALOG.reduce((total,q)=>total+q.answers.length,0);
export const ALL_QUESTIONS = [...CATALOG, ...QUESTIONS];