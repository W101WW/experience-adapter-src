import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Rebuild the public catalogue via the official CLI. Use process credentials only.
const here = path.dirname(fileURLToPath(import.meta.url));
const exe = process.env.ZHIHU_CLI_BINARY;
const cachedOnly = process.argv.includes('--cached-only');
if (!cachedOnly && (!exe || !process.env.ZHIHU_ACCESS_SECRET)) throw new Error('Set ZHIHU_CLI_BINARY and provide the process credential.');
const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
const cacheRoot = process.env.ZHIHU_SNAPSHOT_CACHE || path.resolve(here, '../../qa/question-cache');
const cacheDir = path.join(cacheRoot, stamp);
fs.mkdirSync(cacheDir, {recursive:true});
const diskPath = name => path.join(cacheDir, name + '.json');
const read = name => fs.existsSync(diskPath(name)) ? JSON.parse(fs.readFileSync(diskPath(name),'utf8')) : null;
function writeJson(file, value) {
  const next = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(next, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(next, file);
  } finally { if (fs.existsSync(next)) fs.unlinkSync(next); }
}
const write = (name, value) => writeJson(diskPath(name), value);
let lastRequest = 0;
function call(args) {
  const wait = Math.max(0, 1800 - (Date.now() - lastRequest));
  if (wait) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  lastRequest = Date.now();
  let raw;
  try { raw = execFileSync(exe, [...args, '--timeout', '30s'], {encoding:'utf8', maxBuffer:8*1024*1024, stdio:['ignore','pipe','pipe'], windowsHide:true}); }
  catch (e) {
    let note = '';
    for (const data of [e.stdout,e.stderr]) { try { const j=JSON.parse(data); note=String(j.error?.code || j.Code || ''); if(note) break; } catch {} }
    const fault = new Error(`Zhihu ${args.slice(0,2).join(' ')} exited ${e.status}, code ${note || 'unavailable'}`);
    fault.apiCode = note; throw fault;
  }
  const result=JSON.parse(raw);
  if(result.Code!==0 || !result.Data) throw new Error(`Zhihu API code ${result.Code}`);
  return result.Data;
}
const themes = [
  ['career','职业发展','职场新人 求职 面试 转行 工作经验'],
  ['study','学习方法','大学 学习方法 自学 考研 备考 经验'],
  ['home','居家生活','租房 收纳 装修 第一次独居 生活经验'],
  ['travel','旅行','自由行 第一次独自旅行 旅行建议 经验'],
  ['reading','阅读写作','阅读方法 读书笔记 写作入门'],
];
const minAnswers=14, desiredAnswers=24, questionsPerTheme=4;
const plain = s => String(s||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
const qidFrom = url => /^https:\/\/(?:www\.)?zhihu\.com\/question\/(\d+)\/?(?:[?#].*)?$/i.exec(String(url))?.[1];
function answerFrom(item,qid) {
  const route = /^https:\/\/(?:www\.)?zhihu\.com\/question\/(\d+)\/answer\/(\d+)\/?(?:[?#].*)?$/i.exec(String(item.Url));
  const answerPath = /^https:\/\/(?:www\.)?zhihu\.com\/answer\/(\d+)\/?(?:[?#].*)?$/i.exec(String(item.Url));
  if ((!route || route[1]!==qid) && !answerPath) return null;
  if (item.ContentType && String(item.ContentType).toLowerCase()!=='answer') return null;
  const id=route ? route[2] : answerPath[1];
  const summary=plain(item.Summary);
  if (Array.from(summary).length<12) return null;
  return {id, url:`https://www.zhihu.com/question/${qid}/answer/${id}`, summary};
}
const selected=[], used=new Set();
try {
for (const [slug, topic, query] of themes) {
  let candidates=read('topics-'+slug);
  if(!candidates && cachedOnly) continue;
  if(!candidates){candidates = call(['question','recommend','--query',query,'--count','20']).Items.map(q=>({title:plain(q.Title), id:qidFrom(q.Url)})).filter(q=>q.id&&q.title);write('topics-'+slug,candidates);}
  console.log(`${topic}: ${candidates.length} candidates`);
  let chosen=0;
  for(const {id,title} of candidates){
    if(chosen>=questionsPerTheme)break;
    if(used.has(id))continue;
    const url=`https://www.zhihu.com/question/${id}`;
    let answers=read('answers-'+id);
    if(!answers && cachedOnly) continue;
    if(!answers){
      const byId=new Map(), texts=new Set(), offsets=new Set();let offset=0;
      while(!offsets.has(offset) && byId.size<desiredAnswers){
        offsets.add(offset);
        const page=call(['question','answers','--question-url',url,'--offset',String(offset),'--limit','45']);
        for(const item of page.Items||[]){const a=answerFrom(item,id);if(a&&!byId.has(a.id)&&!texts.has(a.summary)){byId.set(a.id,a);texts.add(a.summary);}if(byId.size>=desiredAnswers)break;}
        if(page.Paging?.IsEnd!==false || !Number.isSafeInteger(page.Paging.NextOffset) || page.Paging.NextOffset<=offset)break;
        offset=page.Paging.NextOffset;
      }
      answers=[...byId.values()];write('answers-'+id,answers);
    }
    console.log(`  ${id} ${answers.length}  ${title}`);
    if(answers.length>=minAnswers){used.add(id);selected.push({id,title,url,topic,answers:answers.slice(0,desiredAnswers)});chosen++;}
  }
}
} catch (fault) {
  if (fault.apiCode !== '30001' || selected.length < 14) throw fault;
  console.log('Discovery rate limited; using complete questions already fetched.');
}
if(selected.length<14)throw new Error(`Only ${selected.length} questions qualify; keep previous snapshot.`);
const out=path.join(here,'../catalog.json');
const snapshot={source:'知乎开放平台 · question recommend / question answers',fetchedOn:stamp,questions:selected};
writeJson(out, snapshot);
console.log(`Public snapshot: ${selected.length} questions, ${selected.reduce((n,q)=>n+q.answers.length,0)} distinct answers.`);