import {CATALOG, ALL_QUESTIONS} from './catalog.mjs';

export const TOPICS = [
  {id:'career', name:'职业发展', description:'初入职场、寻找机会和转行的经验。', icon:'compass'},
  {id:'study', name:'学习方法', description:'备考、自学和专注的方法。', icon:'book'},
  {id:'living', name:'居家生活', description:'找房、租住和下班后的日常。', icon:'home'},
  {id:'travel', name:'旅行', description:'独自出发、结伴出游与行程安排。', icon:'pin'},
  {id:'writing', name:'阅读写作', description:'开始写作，找到自己的读者。', icon:'leaf'},
  {id:'exam', name:'考研', description:'在职准备与复习节奏。', icon:'book', legacy:true},
  {id:'choice', name:'人生选择', description:'不同条件下的选择。', icon:'leaf', legacy:true},
  {id:'graduate', name:'研究生', description:'求学与工作的经历。', icon:'book', legacy:true},
  {id:'experience', name:'工作经验', description:'来自职场的经验。', icon:'layers', legacy:true}
];
const topicByName = new Map(TOPICS.map(t => [t.name, t]));
export const urlForTopic = name => 'topic/' + topicByName.get(name).id;
export const questionsForTopic = topic => (topic.legacy ? ALL_QUESTIONS : CATALOG).filter(q => q.topics.includes(topic.name));
export function readRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/');
  const [type, id, sub, answerId] = parts;
  if (['home','square','saved','me'].includes(type) && parts.length === 1) return {type};
  if (type === 'topic' && parts.length === 2 && TOPICS.some(t => t.id === id)) return {type, id};
  if (type === 'q') {
    const q = ALL_QUESTIONS.find(v => v.id === id);
    if (q && parts.length === 2) return {type, id};
    if (q && sub === 'a' && parts.length === 4 && q.answers.some(a => a.id === answerId)) return {type, id, answerId};
  }
  return {type:'square'};
}
export function pathFor(route) {
  if (route.type === 'q') return 'q/' + route.id + (route.answerId ? '/a/' + route.answerId : '');
  if (route.type === 'topic') return 'topic/' + route.id;
  return route.type;
}