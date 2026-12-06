// A deliberately small vocabulary: affirmative first-person statements only.
// A topic followed, a saved post, a question, or someone else's advice is not a fact.
import {R} from '../engine.mjs';
const SIGNALS=[
 ['income_interruptible','no',/(?:我(?:现在|备考期间|备考时|目前|也|还)?(?:不能断工资|不能中断收入|不能没有工资|需要保留(?:工作)?收入|必须保留(?:工作)?收入|不能停薪|得保住工资)|我[^。！？；“”「」]{0,20}[，,](?:也)?不能断工资)/],
 ['income_interruptible','yes',/我(?:现在|目前|当时|也)?(?:可以暂时没有工资|能够承受没有工资|能承受一段时间没有收入|可以接受暂时没有收入)/],
 ['goal_type','switch_field',/我(?:自己|当时|现在|最近|目前|也)?(?:想|打算|已经决定|希望)(?:换个方向|转行|转到|转向)/],
 ['goal_type','credential',/我(?:读研|考研)(?:的目的|主要)?是为了(?:跨过(?:岗位的?)?学历门槛|达到岗位的学历要求)/],
 ['goal_type','research',/我(?:读研是为了做研究|想做研究|的目标是做研究|打算走科研路线)/],
 ['study_time','evening',/我(?:现在|当时|目前|也)?(?:只能(?:下班后|在业余时间|在晚上|用周末)(?:备考|准备|复习)|一边工作一边(?:备考|准备考试)|是边工作边备考的)/],
 ['study_time','fulltime',/我(?:当时|目前|现在|也)?(?:可以全职(?:准备|备考)|能全职(?:准备|备考)|决定全职备考)/],
 ['target_role_requires_degree','yes',/我(?:的|当时的)?(?:目标岗位|想去的岗位)(?:明确|硬性)?要求硕士/],
 ['target_role_requires_degree','no',/我(?:的|当时的)?(?:目标岗位|想去的岗位)(?:明确)?(?:不要求硕士|没有硕士门槛)/]
];
export function explicitSignals(text){const seen=new Map,found=[];for(const raw of String(text||'').slice(0,48000).replace(/[“「『][^”」』]*[”」』]/g,'').split(/(?<=[。！？!?；;])|\n+/)){const s=raw.trim();if(!s||s.length>200||/[?？]/.test(s)||/[“”「」『』"《》]|假如|假设|要是|如果|并不是|并不想|并非|难道|是不是|要不要|有人说|朋友说|举个例子|不代表|是否/.test(s))continue;for(const [field,value,re] of SIGNALS){if(!re.test(s))continue;const key=field+'|'+value;if(!seen.has(key)){seen.set(key,1);found.push({field,value,proof:s.replace(/[。，；;]+$/,'').slice(0,140)});}}}const ambiguous=new Set(found.filter(x=>found.some(y=>y.field===x.field&&x.value!==y.value)).map(x=>x.field));return found.filter(x=>!ambiguous.has(x.field));}
export function answerConditions(text){const signals=explicitSignals(text);return {rules:signals.map(s=>R(s.field,s.value)),quote:signals.slice(0,2).map(s=>s.proof).filter((v,i,a)=>a.indexOf(v)===i).join('。'),signals};}
