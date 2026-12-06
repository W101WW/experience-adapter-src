import {resolvePlan} from './plan.mjs';
import { status, evalPrecondition } from './upstream/judge.js';
import { STATUS } from './upstream/types.js';

// Only explicit, allowed values reach the upstream three-state rules. An unknown
// option is absence of evidence, never a conflicting value or a recommendation.
export const FIELDS = [
 {key:'income_interruptible', label:'备考时的收入', options:{no:'需要保留工资',yes:'可以暂时没有工资'}},
 {key:'goal_type', label:'这次选择的目标', options:{switch_field:'想换个方向',credential:'跨过学历门槛',research:'想做研究'}},
 {key:'study_time', label:'备考时间', options:{evening:'只能在业余时间准备',fulltime:'可以全职准备'}},
 {key:'career_stage',label:'求职阶段',demoOnly:true,options:{graduate:'应届求职',experienced:'已有工作经验'}},
 {key:'study_independence',label:'学习节奏',demoOnly:true,options:{structured:'需要外部督促',independent:'能独立安排复习'}},
 {key:'household',label:'居住安排',demoOnly:true,options:{solo:'一个人住',shared:'与他人同住'}},
 {key:'housing',label:'居住身份',demoOnly:true,options:{rent:'租房生活',landlord:'作为房东出租'}},
 {key:'travel_party',label:'这次和谁出行',demoOnly:true,options:{solo:'独自旅行',family:'和家人同行'}},
 {key:'travel_style',label:'旅行方式',demoOnly:true,options:{independent:'习惯自由行',group:'习惯跟团'}},
 {key:'writing_stage',label:'写作经历',demoOnly:true,options:{beginner:'刚开始写作',practiced:'持续创作多年'}},
 {key:'target_role_requires_degree', label:'目标岗位要求', options:{yes:'明确要求硕士',no:'不要求硕士'}}
];
export const FIELD = Object.fromEntries(FIELDS.map(f=>[f.key,f]));
export function checkedClues(records={}) {
 const active = records?.customPlan ? resolvePlan(records, FIELDS) : records;
 const out={}; for(const f of FIELDS){const r=active?.[f.key]; if(r?.allowed===true && typeof r.value==='string' && Object.hasOwn(f.options,r.value))out[f.key]=r.value;}return out;
}
export function assess(answer,records){
 const profile=checkedClues(records);const card={preconditions:answer.rules||[],unmappedPreconditions:[]};
 const details=card.preconditions.map(pre=>({pre,...evalPrecondition(pre,profile)}));
 const hits=details.filter(d=>d.result==='satisfied');const upstream=status(card,profile);
 const verdict=upstream===STATUS.CONFLICT?'different':upstream===STATUS.INSUFFICIENT||!hits.length?'unknown':'similar';
 return {answer,verdict,details,hits};
}
export const R=(field,value,necessity='hard')=>({field,value,op:'eq',necessity});
export const safe=val=>String(val??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function orderMatches(rows){return rows.filter(r=>r.verdict==='similar').sort((a,b)=>b.hits.length-a.hits.length);}
export function freshDemoClues(){return {
 income_interruptible:{value:'no',allowed:true,origin:'示例回答',proof:'我想换工作，但备考这段时间不能断工资。'},
 goal_type:{value:'switch_field',allowed:true,origin:'示例个人简介',proof:'做了三年运营，最近想转到数据分析。'},
 housing:{value:'rent',allowed:true,origin:'示例读者自述',proof:'我现在租房住。'},
 travel_party:{value:'solo',allowed:true,origin:'示例读者自述',proof:'下次打算自己一个人旅行。'},
 writing_stage:{value:'beginner',allowed:true,origin:'示例读者自述',proof:'我刚开始在知乎练习写作。'},
 study_time:{value:'evening',allowed:true,origin:'示例想法',proof:'平日能拿来复习的，是下班后的两个晚上。'}
};}
