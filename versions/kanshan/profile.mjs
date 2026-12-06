import {FIELDS, FIELD} from './engine.mjs';
import {planSignals, readPlan, resolvePlan} from './plan.mjs';

export const PROFILE_LIMIT = 3000;
const profileOrigins = {headline:'一句话介绍', description:'个人简介'};
const sourcePrefix = {account:'知乎账号 · ', paste:'本人粘贴 · ', sample:'示例资料 · '};

// The account endpoint, the paste form and the built-in demo profile share a
// parser, NOT an identity label. A sample profile must stay labelled as a sample.
// No inference from nickname, gender, job stereotypes, activity or other accounts.
export function profileCandidates(profile, source) {
  if (!Object.hasOwn(sourcePrefix, source)) throw new TypeError('未知资料来源');
  const found = new Map();
  for (const [part, label] of Object.entries(profileOrigins)) {
    if (typeof profile?.[part] !== 'string') continue;
    const text = profile[part].slice(0,PROFILE_LIMIT);
    // Remove whole quoted passages before splitting (quotes may span sentences).
    const unquoted = text.replace(/[“「『"][\s\S]*?[”」』"]/gu, '（引文）');
    for (const sentence of unquoted.match(/[^。！？!?；;\n]+[。！？!?；;]?/gu) || []) {
      if (sentence.length > 300 || /引文|[：:「」『』“”"《》?？]|如果|假如|要是|假设|比如|曾经|以前|过去|原来|并非|不再|已经不|其实不|但(?:是)?不|并不|放弃|还没|未必|代[他她]人|[他说她你]|别人|朋友说|同事说|朋友的|同事的|朋友是|朋友在|朋友也|朋友想|喜欢看|关注|转载|计划有变/.test(sentence)) continue;
      // Biographies often use short headline fragments with no subject.
      for (const phrase of sentence.replace(/[。！!；;]$/u,'').split(/[，,、|｜/·]|并且|而且|同时/u)) {
        const proof=phrase.trim();
        if (!proof || proof.length > 100 || /(?:吗|呢|的话|的人|的朋友|的故事|的文字|的经验|的文章|的日子|怎么样|不成|做不到|才怪|不喜欢|不适合)/.test(proof)) continue;
        for (const signal of planSignals(proof,FIELDS)) {
          const prev = found.get(signal.field);
          if (!prev) found.set(signal.field,{field:signal.field,value:signal.value,proof,source,part,origin:sourcePrefix[source]+label,allowed:false});
          else if(prev.value!==signal.value) prev.ambiguous=true;
        }
      }
    }
  }
  return [...found.values()].filter(c=>!c.ambiguous);
}

// Reimport is a replacement, not an append. Changed evidence must be confirmed
// again, and a deleted bio must not leave facts about its former author behind.
export function withProfile(records, candidates) {
  const next={...records};
  for(const [k,r] of Object.entries(next)) if(['account','paste','sample'].includes(r?.source)) delete next[k];
  for(const c of candidates) {
    if(next[c.field]) continue; // a correction explicitly made by the reader wins
    const prev=records[c.field];
    next[c.field]={...c,allowed:prev?.allowed===true && prev.source===c.source && prev.part===c.part && prev.proof===c.proof && prev.value===c.value};
  }
  return next;
}

// Only a cited condition in an actual answer makes a field relevant. Topic
// metadata sets the display order; it is never evidence about the reader.
export function fieldsForQuestion(question, supported=FIELDS) {
  const used=new Set((question?.answers||[]).flatMap(a=>(a.rules||[]).map(r=>r.field)));
  const order=new Set([...(question?.fieldOrder||[]),...used]);
  return [...order].filter(k=>used.has(k)).map(k=>supported.find(f=>f.key===k)).filter(Boolean);
}

export function fieldsForOverview(records,supported=FIELDS) {
  const effective=resolvePlan(records,supported);
  return supported.filter(f=>Object.hasOwn(effective,f.key));
}

export function applyClueEdits(draft,supported) {
  const clean={};
  for(const [key,r] of Object.entries(draft)) {
    if(Object.hasOwn(FIELD,key) && r && Object.hasOwn(FIELD[key].options,r.value)) clean[key]={...r,allowed:r.allowed===true};
  }
  const plan=readPlan(draft),text=plan.text.trim();
  if(text) clean.customPlan={text,skipped:planSignals(text,supported).map(s=>s.token).filter(t=>plan.skipped.includes(t))};
  return clean;
}
