import {checkedClues} from './engine.mjs';

// Each lens extracts an experience and a first-person reaction separately.
// No answer numbers or pairs are stored. Both excerpts have to exist in the
// same answer, about the same activity. Mixed reactions don't supply a side.
const lenses = [
  {
    id:'solo-trip', shared:'都试过一个人旅行', field:'travel_party', value:'solo',
    situation:/我(?:很喜欢独自一个人去旅行|(?:曾经|上次|试过)(?:独自|一个人)(?:旅行|去旅行))|狭义上的一个人的旅行，我只有一次|我个人是很习惯[^。！？]{0,45}几次去日本旅游也都是独行的/gu,
    sides:[
      {heading:'一个人更自在', words:/完全没有压力，不必担心别人会不高兴，也不必担心会影响别人。|在我看来，一个人旅游最大的好处就是[^—。！？]{3,42}|我(?:觉得|感觉)独自旅行(?:很自在|特别放松)/gu},
      {heading:'一个人觉得孤独', words:/孤独，也不好玩|我(?:觉得|感觉)独自旅行(?:很孤独|很寂寞)/gu}
    ]
  },
  {
    id:'rented-home', shared:'都住过租来的房子', field:'housing', value:'rent',
    situation:/毕业快六年，租房史占了五年|我在[^，。！？]{2,10}上班的时候就一直租房|我(?:自己|一直|目前)租房住/gu,
    sides:[
      {heading:'住久了更坦然', words:/但这么多年租下来，我反而越来越佛了。|我(?:觉得|感觉)租房住(?:很自在|很安心)/gu},
      {heading:'总觉得是别人的房子', words:/我不喜欢打扮别人的房子。|我(?:住在|住着)租来的房子总觉得[^，。！？]{2,14}/gu}
    ]
  },
  {
    id:'leisure-time', shared:'都在空闲时打游戏消遣',
    situation:/我有时候会刷一整天的剧，或者打一整天的游戏|无聊的时候，我会选择玩游戏、看书学习、练琴等来对抗无聊/gu,
    sides:[
      {heading:'这样过很舒服', words:/我觉得很舒服。我的情绪很平稳，基本上没有什么起伏，我很满意我现在的状态。/gu},
      {heading:'消遣过后依然空虚', words:/做了这些事情以后，依然觉得很空虚/gu}
    ]
  }
];
function personalFragments(text, pattern) {
  return [...text.matchAll(pattern)].filter(m => {
    const lead = text.slice(0,m.index).split(/[。！？!?；;\n]/u).pop();
    return !/如果|假如|要是|朋友说|[他她]说|有人说|比如说你|并不是|并非|不是说/.test(lead);
  });
}
function readExperience(answer, lens) {
  const original = answer.summary || answer.body?.join('\n') || '';
  // Mask speech attributed in quotes. Preserve UTF-16 offsets for exact excerpts.
  const text = original.replace(/[“「『"][^”」』"\n]*[”」』"]/g, s => ' '.repeat(s.length));
  const contexts = personalFragments(text,lens.situation);
  if (!contexts.length) return null;
  const sides = lens.sides.map(side => {
    for (const feeling of personalFragments(text,side.words)) {
      const context = contexts.find(c => Math.abs(c.index-feeling.index) <= 320);
      if (context) return {answer, heading:side.heading, context:context[0], feeling:feeling[0]};
    }
    return null;
  });
  if (sides.filter(Boolean).length !== 1) return null;
  return {side:sides[0] ? 0 : 1, entry:sides[0] || sides[1]};
}
export function findContrasts(question, records = {}) {
  const profile = checkedClues(records), pairs = [];
  for (const lens of lenses) {
    const groups = [[],[]];
    for (const answer of question.answers) {
      const reading = readExperience(answer,lens);
      if (reading) groups[reading.side].push(reading.entry);
    }
    for (const first of groups[0]) for (const second of groups[1]) {
      if (first.answer.id === second.answer.id) continue;
      if (first.answer.authorId && first.answer.authorId === second.answer.authorId) continue;
      if (question.kind === 'live' && first.answer.name === second.answer.name) continue;
      pairs.push({shared:lens.shared, entries:[first,second], personal:!!lens.field && profile[lens.field]===lens.value});
    }
  }
  return pairs.sort((a,b) => Number(b.personal)-Number(a.personal));
}
