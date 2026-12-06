import {PROFILE_LIMIT, profileCandidates, withProfile, fieldsForQuestion, fieldsForOverview, applyClueEdits} from './profile.mjs';
import {PLAN_LIMIT, readPlan, planSignals, resolvePlan} from './plan.mjs';
import {findContrasts} from './contrasts.mjs';
import {FIELDS, FIELD, assess, checkedClues, orderMatches, safe} from './engine.mjs';
import {icon} from './icons.mjs';
export const DOCK_MARKUP=`<div class="ks-dock" data-ks="dock"><div class="ks-bubble" data-ks="bubble" hidden><button class="ks-call" data-ks-act="open"><span class="ks-brow"><i></i>看山来信</span><strong data-ks="bubbleTitle"></strong><span class="ks-call-link" data-ks="bubbleLink"></span></button><button class="ks-bubble-x" data-ks-act="hush" aria-label="收起这次提醒">${icon('x',13)}</button></div><div class="ks-pod"><button type="button" class="ks-orb" data-ks="orb" data-ks-act="open" aria-label="打开看山适配器" aria-haspopup="dialog" aria-expanded="false"><img data-ks="mascot" alt=""><span class="ks-bead" data-ks="bead" aria-hidden="true"></span></button><span class="ks-pod-label" data-ks="podLabel">刘看山</span></div></div><dialog class="ks-dialog" data-ks="dialog" aria-labelledby="ks-heading"><div class="ks-grip"></div><header class="ks-d-top"><span class="ks-brand-icon">${icon('compass',19)}</span><b>看山适配器</b><span class="ks-vline"></span><span class="ks-top-note">刘看山阅读助手</span><button class="ks-x" data-ks-act="close" aria-label="关闭面板">${icon('x',19)}</button></header><nav class="ks-tabs" aria-label="面板视图"><button data-ks-act="results">推荐结果</button><button data-ks-act="compare">对照阅读</button><button data-ks-act="clues">我的线索</button></nav><div class="ks-scroll" data-ks="content"></div><footer class="ks-foot" data-ks="foot"></footer></dialog><div class="ks-sr" role="status" aria-live="polite" data-ks="status"></div>`;
const planInvite = '要不把你更详细的计划告诉我？';
// 内置的演示资料。它必须在界面上始终标明「不是你本人」，只在读者主动点开时使用。
const SAMPLE_PROFILE = {
  headline:'做了三年运营，想转数据分析',
  description:'我是在职备考，平时只能下班后复习。目前租房住，和室友合住。我喜欢一个人旅行，习惯自由行。我刚开始写作。'
};
const words={similar:'处境相近',different:'前提不同',unknown:'待核实'};
const guideNotes={similar:'处境相近，不代表要做同一个选择。',different:'前提不同不代表回答有错。这些回答仍留在问题页。',unknown:'没有足够线索时，看山不会把它当作匹配或冲突。'};
function chip(v){return `<span class="ks-chip ${v}"><i></i>${words[v]}</span>`;}
export function mountGuide(host,opt){
 const supportedFields=FIELDS;
 let visibleFields=[], profileChange=null;
 host.innerHTML=DOCK_MARKUP;const el=k=>host.querySelector(`[data-ks="${k}"]`);const dialog=el('dialog'),content=el('content'),orb=el('orb');const disposers=[];const listen=(o,t,f)=>{o.addEventListener(t,f);disposers.push(()=>o.removeEventListener(t,f));};
 host.querySelector('.ks-tabs').hidden = !!opt.settingsOnly;
 el('dock').hidden = !!opt.settingsOnly;
 const mql=window.matchMedia('(prefers-reduced-motion: reduce)');let source=null,records={},activeRecords={},rows=[],pairs=[],pairIndex=0,phase='scan',tab='results',filter='similar',draft=null,hushed=false,scanTimer,waveTimer,bubbleTimer,token=0,mode='working',restore=null,destroyed=false;
 const live=t=>{el('status').textContent=t;}; const count=s=>rows.filter(r=>r.verdict===s).length; const showDialog=()=>dialog.open;const changeMode=m=>{mode=m;el('mascot').src=opt.asset((m==='idle'||mql.matches)?m+'-still.png':m+'.webp');};
 function pauseHint(){hushed=true;clearTimeout(bubbleTimer);el('bubble').hidden=true;}
 function renderDock(announce=false){if(!source)return;const ready=phase==='ready',n=count('similar');el('dock').dataset.phase=phase;el('podLabel').textContent=ready?'刘看山':'看山在筛选';el('bead').textContent=ready&&n?String(n):'';orb.setAttribute('aria-label',ready?`打开看山适配器，${n} 条处境相近的回答`:'刘看山正在筛选，点击查看进度');
 const noFacts = !!opt.account && !Object.keys(checkedClues(activeRecords)).length && visibleFields.length>0;
 const unconfirmed = Object.values(activeRecords).filter(r=>r && r.allowed!==true && r.source).length;
 const hasProfile = ['connected','pasted'].includes(opt.account?.get().status);
 const sampleOn = opt.account?.get().status==='sample';
 const ask = !n && visibleFields.length>0;
 host.querySelector('.ks-call').dataset.ksAct = noFacts ? 'account-clues' : ask ? 'plan' : 'open';
 const title = n ? '快来看看哪些答案适合你吧？' : noFacts ? (sampleOn ? '示例资料里没有本题的线索' : hasProfile && unconfirmed ? `从你的资料认出 ${unconfirmed} 条线索` : '要用你的知乎资料筛选吗？') : ask ? planInvite : '这道题不依赖你的个人处境';
 el('bubbleTitle').textContent=title;el('bubbleLink').innerHTML=`${n?`有 ${n} 条回答值得先读`:noFacts?(sampleOn?'看看本题用哪些条件':hasProfile&&unconfirmed?'核对原句再打开开关':'查看本题线索'):ask?'到我的线索写计划':'看说明'} ${icon('arrow',14)}`;
 el('bubble').hidden=!(ready&&!hushed&&!showDialog());if(announce&&ready){live(n?`筛选完成，有 ${n} 条回答值得先读。`:'已完成核对，暂无处境相近的回答。');clearTimeout(bubbleTimer);bubbleTimer=setTimeout(()=>{if(!el('bubble').matches(':focus-within,:hover'))pauseHint();},16000);}
 }
 function start(src,rc,{quiet=false,instant=false}={}){source=src;records=rc||{};visibleFields=opt.settingsOnly?fieldsForOverview(records,supportedFields):fieldsForQuestion(source,supportedFields);activeRecords=resolvePlan(records,visibleFields);hushed=quiet||showDialog();clearTimeout(scanTimer);clearTimeout(waveTimer);clearTimeout(bubbleTimer);const v=++token;phase='scan';rows=[];pairs=[];pairIndex=0;filter='similar';changeMode('working');renderDock();if(showDialog()&&tab!=='clues')paint();const finish=()=>{if(v!==token||destroyed)return;rows=source.answers.map(a=>assess(a,activeRecords));pairs=findContrasts(source,activeRecords);phase='ready';changeMode(quiet?'idle':'wave');renderDock(!quiet);if(showDialog()&&tab!=='clues')paint();waveTimer=setTimeout(()=>{if(v===token)changeMode('idle');},3900);};if(instant)finish();else scanTimer=setTimeout(finish,opt.delay??2800);}
 function open(which='results'){if(!source)return;restore=(host.getRootNode()?.activeElement)||document.activeElement;pauseHint();tab=which;draft=null;profileChange=null;filter='similar';if(!dialog.open){dialog.showModal();document.documentElement.classList.add('ks-modal-open');orb.setAttribute('aria-expanded','true');}paint();host.querySelector('.ks-x').focus({preventScroll:true});}
 function close(){if(dialog.open)dialog.close();}
 function afterClose(){document.documentElement.classList.remove('ks-modal-open');orb.setAttribute('aria-expanded','false');pauseHint();(restore?.isConnected&&restore.getClientRects().length&&restore!==document.body?restore:(opt.returnFocus?.() || orb)).focus?.({preventScroll:true});restore=null;}
 function tabs(){for(const b of host.querySelectorAll('.ks-tabs button')){const active=b.dataset.ksAct===tab;b.classList.toggle('is-active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}}
 function reason(row){const tags=row.hits.map(d=>FIELD[d.pre.field]?.options[activeRecords[d.pre.field]?.value]).filter(Boolean);if(row.verdict==='similar'){if(row.answer.why)return row.answer.why;return `你的线索是${tags.map(t=>'「'+t+'」').join('、')}；这条回答谈到了相应的处境。`;}if(row.verdict==='different'){let d=row.details.find(d=>d.result==='conflicted'&&d.pre.necessity==='hard');return `这条经验以「${FIELD[d.pre.field].options[d.pre.value]}」为前提；你的线索是「${FIELD[d.pre.field].options[activeRecords[d.pre.field].value]}」。`;}const missing=row.details.filter(d=>d.result==='unknown').map(d=>FIELD[d.pre.field].label);return missing.length?`还有线索未核实：${[...new Set(missing)].join('、')}。`:'没有明确的处境交集，先不作匹配。';}
 function card(row){const a=row.answer;return `<article class="ks-result" data-answer="${safe(a.id)}"><div class="ks-kicker"><span>${safe(a.stance||'回答线索')}</span>${chip(row.verdict)}</div><h3>${safe(a.title)}</h3><div class="ks-by"><span class="ks-mini-dot"></span>${safe(a.name)}</div><p class="ks-why">${safe(reason(row))}</p><details class="ks-detail"><summary>核对依据与边界 ${icon('down',14)}</summary><div>${a.quote?`<span class="ks-proof-label">${source.kind==='sample'?'示例原话':source.kind==='platform'?'接口摘要中的依据':'回答原文节选'}</span><blockquote>${a.quote.split(' / ').map(safe).join('<br>')}</blockquote>`:''}<span class="ks-proof-label">看山的解读</span><p>${safe(a.limit||'线索只描述这段文字，不能替答主或读者作决定。')}</p>${a.action?`<span class="ks-proof-label">可以先做</span><p>${safe(a.action)}</p>`:''}</div></details><div class="ks-card-foot"><button data-ks-act="jump" data-id="${safe(a.id)}">去读这条回答 ${icon('arrow',14)}</button></div></article>`;}
 function results(){if(phase!=='ready'){return `<div class="ks-loading"><img src="${opt.asset(mql.matches?'working-still.png':'working.webp')}" alt="刘看山在电脑前工作"><h2 id="ks-heading">看山正在翻回答…</h2><p>你可以先读，筛好后再来。</p></div>`;}
 if(!visibleFields.length) return `<div class="ks-intro"><h2 id="ks-heading">这道题不依赖你的个人处境</h2><p>${safe(source.title)}</p></div><div class="ks-empty ks-nofield">${icon('compass',24)}<b>这 ${source.answers.length} 条回答没写明可核对的前提</b><p>它们讨论的是看法和做法，没有出现「我租房」「我在职备考」这类个人条件。看山不会为了凑出推荐，替你假设一个处境。</p><button data-ks-act="close">继续阅读 ${icon('arrow',14)}</button></div>`;
 const n=count('similar');let shown=filter==='similar'?orderMatches(rows):rows.filter(r=>r.verdict===filter);return `<div class="ks-intro"><h2 id="ks-heading">${n===1?'这条，值得先读':n?`这 <em>${n}</em> 条，值得先读`:'先看看回答的前提'}</h2><p>${safe(source.title)}</p>${source.note?`<p class="ks-scope">${safe(source.note)}</p>`:''}</div><div class="ks-summary"><span class="ks-mini-icon">${icon('sliders',17)}</span><div><b>本题使用 ${Object.keys(checkedClues(activeRecords)).length} 条线索</b><small>${opt.account?accountLabel():'仅使用你确认的本机线索'}</small></div><button data-ks-act="clues">查看 ${icon('chev',13)}</button></div>${planInvitation()}${pairs.length?`<button class="ks-pair-link" data-ks-act="compare">${icon('book',15)} 对照读一组经历 <span>${safe(pairs[0].shared)}</span>${icon('chev',14)}</button>`:''}<div class="ks-filters" aria-label="筛选状态">${['similar','unknown','different'].map(s=>`<button data-ks-act="filter" data-filter="${s}" aria-pressed="${s===filter}" class="${s===filter?'selected':''}">${words[s]} <span>${count(s)}</span></button>`).join('')}</div><p class="ks-caption">${guideNotes[filter]}</p>${shown.length?shown.map(card).join(''):`<div class="ks-empty">${icon('compass',24)}<b>${!rows.length?'还没有可核对的回答':`暂无「${words[filter]}」的回答`}</b><p>${!rows.length?'本工具只核对当前问题里能读到的回答，不补写、不抓取其他页面。':filter==='similar'?'你可以检查或修改线索，也可以继续按原顺序阅读。':'这一组是空的。其他回答仍可从上面的分类查看。'}</p><div class="ks-empty-actions"><button data-ks-act="clues">查看我的线索 ${icon('arrow',14)}</button>${opt.account&&!Object.keys(checkedClues(activeRecords)).length?`<button class="ks-sample-cta" data-ks-act="sample-now">用示例资料试一遍</button>`:''}</div></div>`}`;}
 function planInvitation() {
   if (!visibleFields.length) return '';
   return `<button type="button" class="ks-plan-invite" data-ks-act="plan"><img src="${opt.asset('wave-still.png')}" alt=""><span>${planInvite}</span>${icon('chev',16)}</button>`;
 }
 function comparisons() {
   if (phase !== 'ready') return results();
   const pair = pairs[pairIndex];
   const intro = `<div class="ks-intro"><h2 id="ks-heading">同样的处境，两种感受</h2><p>${safe(source.title)}</p></div>`;
   if (!pair) return `${intro}<div class="ks-empty ks-pair-empty">${icon('book',24)}<b>这道题还缺一组可对照的亲历</b><p>两条回答都写明共同经历，也分别说出相反的感受时，就能放在这里一起读。</p><button data-ks-act="results">回到推荐结果 ${icon('arrow',14)}</button></div>`;
   const cards = pair.entries.map(({answer,heading,context,feeling}) => `<article class="ks-perspective" data-pair-answer="${safe(answer.id)}">
     <div class="ks-pair-by">${safe(answer.name)}</div><h3>${safe(heading)}</h3><blockquote>“${safe(feeling)}”</blockquote>
     <p><strong>经历</strong> ${safe(context)}</p><button data-ks-act="jump" data-id="${safe(answer.id)}" aria-label="去读${safe(answer.name)}">去读这条回答 ${icon('arrow',14)}</button></article>`).join('');
   return `${intro}<section class="ks-pair"><div class="ks-shared"><span>${icon('layers',15)} 共同处境</span><h3>${safe(pair.shared)}</h3>${pair.personal?'<small>与你允许使用的线索相符</small>':''}</div>
     <div class="ks-pair-grid">${cards}</div></section>${pairs.length>1?`<div class="ks-pair-pager"><span>${pairIndex+1} / ${pairs.length} 组</span><button data-ks-act="next-pair">换一组 ${icon('arrow',14)}</button></div>`:''}`;
 }
 function clueRows() {
   const fields = opt.settingsOnly ? fieldsForOverview(draft,supportedFields) : visibleFields;
   const displayed = resolvePlan(draft,fields);
   if (!fields.length) return `<p class="ks-clue-empty">${opt.settingsOnly?'还没有可核对的线索。':'当前回答没有写明可与个人资料核对的条件，不做个人推荐。'}</p>`;
   return fields.map(f => {
     const r = displayed[f.key] || {};
     const known = Object.hasOwn(f.options,r.value);
     return `<section class="ks-clue"><div class="ks-clue-head"><label for="ks-${f.key}">${safe(f.label)}</label><label class="ks-switch"><input type="checkbox" data-allow="${f.key}" aria-label="允许使用${safe(f.label)}" ${r.allowed?'checked':''} ${known?'':'disabled'}><span></span></label></div>
       <select id="ks-${f.key}" data-field="${f.key}"><option value="" ${known?'':'selected'}>还没核实 / 不使用</option>${Object.entries(f.options).map(([v,l])=>`<option value="${v}" ${v===r.value?'selected':''}>${safe(l)}</option>`).join('')}</select>
       <small>${safe(r.origin||'资料未提供 · 不参与匹配')}${!r.allowed && r.source && r.proof?' · 待确认':''}${r.proof?` · “${safe(r.proof)}”`:''}</small></section>`;
   }).join('');
 }
 function planPreview() {
   const plan = readPlan(draft);
   if (!plan.text.trim()) return '<small>写好后，可在这里核对要用的线索。</small>';
   const signals = planSignals(plan.text,opt.settingsOnly?supportedFields:visibleFields);
   if (!signals.length) return '<small>未识别到可用于这里的条件，不会据此推荐。</small>';
   return `<small>勾选要用的条件，应用时优先按计划筛选。</small><div class="ks-plan-checks">${signals.map(s=>`<label><input type="checkbox" data-plan-token="${safe(s.token)}" ${plan.skipped.includes(s.token)?'':'checked'}><span>${safe(FIELD[s.field].options[s.value])}</span></label>`).join('')}</div>`;
 }
 function planExample() {
   const field = opt.settingsOnly ? '' : visibleFields[0]?.key;
   return ({travel_party:'我打算独自旅行，喜欢自由行。',housing:'我租房住，和室友一起住。',household:'我一个人住，在外租房。',writing_stage:'我刚开始写作。',career_stage:'我是应届生，想转行。'})[field] || ({study_time:'我只能下班后复习。',study_independence:'我需要有人督促。',travel_style:'我喜欢自由行。'}[field] || '用自己的话写下你现在的情况。');
 }
 function accountLabel() {
   const status=opt.account?.get().status;
   return status==='connected'?'已连接知乎账号':status==='pasted'?'本人粘贴的知乎资料 · 未验证账号':status==='sample'?'示例资料 · 不是你本人':'未读取知乎账号资料';
 }
 function profileBox() {
   if (!opt.account) return '';
   const account=opt.account.get();
   const pasted=profileChange==='paste' || (account.status==='pasted' && profileChange!=='remove');
   const sample=profileChange==='sample' || (account.status==='sample' && profileChange!=='remove');
   const connected=account.status==='connected';
   const name=connected ? `已授权 · ${safe(account.name||'知乎用户')}` : pasted?'已手动导入 · 未验证账号':sample?'示例资料 · 不是你本人<span class="ks-sample-tag">演示用</span>':'未读取知乎账号资料';
   const statusText={static:'这是静态演示，读不到你的知乎登录。可以先用示例资料看流程，或粘贴自己的简介。',signedOut:'授权后可从你的一句话介绍和个人简介提取线索。',checking:'正在检查登录状态。',offline:'暂时无法连接账号服务。',disconnecting:'正在退出知乎账号。',logoutFailed:'本页已停用资料。未能确认服务器退出，请重试。',sample:'内置的演示资料，不是你的账号。可以直接应用，也可以换成自己的简介。'};
   const desc=connected?'只识别你在简介中明确写过的处境；核对原句、打开开关并应用后才使用。':pasted?'来源是你粘贴的文字，不代表已登录知乎。':sample?statusText.sample:statusText[account.status]||'';
   const canEdit=!connected && !['checking','disconnecting','logoutFailed'].includes(account.status);
   const canAuth=['signedOut','pasted','sample'].includes(account.status);
   return `<section class="ks-profile-box${sample?' is-sample':''}" aria-label="线索来源"><div class="ks-profile-caption">线索来源 · 知乎个人资料</div><b>${name}</b><p>${desc}</p>
     <div class="ks-profile-actions">
       ${connected?'<button data-ks-act="disconnect">退出并清除本次线索</button>':''}
       ${canAuth?'<button class="ks-connect" data-ks-act="connect">授权知乎账号</button>':''}
       ${account.status==='offline'?'<button data-ks-act="retry-account">重新连接</button>':''}${account.status==='logoutFailed'?'<button data-ks-act="disconnect">重试退出</button>':''}
       ${canEdit&&!pasted&&!sample?'<button data-ks-act="use-sample">用示例资料试用</button>':''}
       ${sample?'<button data-ks-act="forget-paste">清除示例资料</button>':''}${pasted?'<button data-ks-act="forget-paste">移除手动导入资料</button>':''}
     </div>
     ${canEdit?`<details class="ks-profile-form"><summary>${pasted||sample?'换成我自己的简介':'粘贴我自己的知乎简介'}</summary><p>只在本页识别，不上传。请勿粘贴密钥、联系方式或他人资料。</p><label>一句话介绍<input data-ks="headline" maxlength="${PROFILE_LIMIT}" autocomplete="off"></label><label>个人简介<textarea data-ks="description" rows="2" maxlength="${PROFILE_LIMIT}"></textarea></label><button data-ks-act="extract">提取待确认线索</button></details>`:''}
     <small data-ks="profile-note" role="status"></small></section>`;
 }
 function clues() {
   if (!draft) draft = structuredClone(records);
   const plan = readPlan(draft);
   return `<div class="ks-intro"><h2 id="ks-heading">${opt.settingsOnly?'我的资料线索':'这道题用得上的线索'}</h2><p>${opt.settingsOnly?'这里汇总你提供的线索。进入问题后，只核对与本题回答有关的部分。':'只列回答中实际出现的条件。资料没有写的就留空，你也可以手动补充。'}</p></div>
     ${profileBox()}<div class="ks-clues" data-ks="clueRows">${clueRows()}</div>
     <section class="ks-clue ks-plan" data-ks="planSection"><div class="ks-clue-head"><label for="ks-custom-plan">自定义计划</label><span>选填</span></div>
       <textarea id="ks-custom-plan" data-ks="planInput" aria-describedby="ks-plan-help" rows="3" maxlength="${PLAN_LIMIT}" placeholder="${safe(planExample())}">${safe(plan.text)}</textarea>
       <div id="ks-plan-help" data-ks="planPreview" aria-live="polite">${planPreview()}</div></section>
     <button class="ks-quiet" data-ks-act="clear">${opt.settingsOnly?'停用所有线索':'停用本题线索'}</button>`;
 }
 function paint(reset=true) {
   tabs();
   content.innerHTML = tab === 'clues' ? clues() : tab === 'compare' ? comparisons() : results();
   if (reset) content.scrollTop = 0;
   el('foot').innerHTML = tab === 'clues' ? `<span>${icon('lock',13)} ${opt.isDemo?'仅本次演示有效':'保存在这台设备'}</span><button class="ks-apply" data-ks-act="apply">${opt.settingsOnly?'保存线索':'应用并重新筛选'} ${icon('arrow',14)}</button>` : `<span>${icon('lock',13)} ${opt.isDemo?'本地演示 · 你的线索不会上传':'在这台设备上筛选'}</span><button class="ks-quiet" data-ks-act="close">继续阅读</button>`;
 }
 function focusPlan() {
   if (!dialog.open) open('clues');
   else { tab = 'clues'; paint(); }
   const input = el('planInput');
   input.focus({preventScroll:true});
   input.setSelectionRange(input.value.length,input.value.length);
   el('planSection').scrollIntoView({block:'end',behavior:'instant'});
 }
 // Keep the input above the fixed footer when a mobile keyboard shrinks the view.
 function keepPlanVisible() {
   const input = el('planInput');
   if (!dialog.open || !input?.matches(':focus')) return;
   const bounds = content.getBoundingClientRect();
   const section = el('planSection').getBoundingClientRect();
   const target = section.height + 16 <= bounds.height ? section : input.getBoundingClientRect();
   if (target.bottom > bounds.bottom - 8) content.scrollTop += target.bottom - bounds.bottom + 8;
   else if (target.top < bounds.top + 8) content.scrollTop -= bounds.top + 8 - target.top;
 }
 function refreshEditor() {
   el('clueRows').innerHTML = clueRows();
   const preview = planPreview();
   if (el('planPreview').innerHTML !== preview) el('planPreview').innerHTML = preview;
   keepPlanVisible();
 }
 function usePlanToken(token, use) {
   const plan = readPlan(draft), skipped = new Set(plan.skipped);
   if (use) skipped.delete(token); else skipped.add(token);
   draft.customPlan = {...plan,skipped:[...skipped]};
 }
 function applyClues() {
   const clean=applyClueEdits(draft,supportedFields);
   if(profileChange==='paste') opt.account?.pasted();
   if(profileChange==='sample') opt.account?.pasted('sample');
   if(profileChange==='remove') opt.account?.forgetPaste();
   profileChange=null;
   records = clean;
   opt.onRecords(clean);
   tab = 'results'; draft = null;
   if (opt.settingsOnly) {close();return;}
   start(source,clean,{quiet:true,instant:true});
   host.querySelector('[data-ks-act="results"]').focus({preventScroll:true});
   live(`线索已更新，${count('similar')} 条回答与你的处境相近。`);
 }
 listen(host,'click',e => {
   const b = e.target.closest('button[data-ks-act]');
   if (!b) return;
   const action = b.dataset.ksAct;
   if (action === 'open') return open();
   if (action === 'account-clues') return open('clues');
   if (action === 'connect') return opt.account.connect();
   if (action === 'disconnect') return void opt.account.disconnect();
   if (action === 'retry-account') return void opt.account.load();
   if (action === 'sample-now') {
     // 空状态里的一键演示：直接填入示例资料并重算，不经过线索面板。
     const candidates=profileCandidates(SAMPLE_PROFILE,'sample');
     const filled=withProfile(structuredClone(records),candidates);
     for(const c of candidates) if(filled[c.field]) filled[c.field].allowed=true;
     const clean=applyClueEdits(filled,supportedFields);
     opt.account?.pasted('sample');
     records=clean; opt.onRecords(clean);
     tab='results'; draft=null; profileChange=null;
     start(source,clean,{quiet:false,instant:true});
     live('已用示例资料筛了一遍。示例资料不是你本人，可随时换成自己的简介。');
     return;
   }
   if (action === 'use-sample') {
     // 示例资料只是演示替身：直接打开开关，省掉「这不是你的资料」这一步确认。
     const candidates=profileCandidates(SAMPLE_PROFILE,'sample');
     draft=withProfile(draft,candidates);
     // withProfile 会按「上次是否确认过」重置开关；示例资料是本机演示替身，直接打开。
     for(const c of candidates) if(draft[c.field]) draft[c.field].allowed=true;
     profileChange='sample';
     paint(false);
     const here=opt.settingsOnly?candidates.length:candidates.filter(c=>visibleFields.some(f=>f.key===c.field)).length;
     el('profile-note').textContent=`示例资料已填入，共 ${candidates.length} 条线索${opt.settingsOnly?'':`，本题用到 ${here} 条`}，开关已打开。可以直接应用，也可以换成你自己的简介。`;
     return;
   }
   if (action === 'extract' || action === 'forget-paste') {
     const profile={headline:el('headline')?.value.trim(),description:el('description')?.value.trim()};
     if(action==='extract'&&!profile.headline&&!profile.description){el('profile-note').textContent='请先粘贴你自己的知乎介绍。';return;}
     const candidates=action==='extract'?profileCandidates(profile,'paste'):[];
     draft=withProfile(draft,candidates); profileChange=action==='extract'?'paste':'remove';
     paint(false);
     const here=candidates.filter(c=>visibleFields.some(f=>f.key===c.field)).length;
     el('profile-note').textContent=action==='forget-paste'?'已移除，应用后生效。':!candidates.length?'未识别到明确的个人处境，不会据此推荐。':opt.settingsOnly?`识别到 ${candidates.length} 条候选。请核对原句，再打开要用的开关。`:`识别到 ${candidates.length} 条候选，本题用到 ${here} 条${candidates.length>here?`，其余存在「我的阅读空间」`:''}。请核对原句，再打开要用的开关。`;
     return;
   }
   if (action === 'plan') return focusPlan();
   if (action === 'hush') return pauseHint();
   if (action === 'close') return close();
   if (['clues','results','compare'].includes(action)) {
     tab = action;
     if (tab !== 'clues') {draft = null;profileChange=null;}
     paint();host.querySelector(`.ks-tabs [data-ks-act="${action}"]`).focus({preventScroll:true});return;
   }
   if (action === 'next-pair') {
     pairIndex = (pairIndex+1)%pairs.length;paint();host.querySelector('[data-ks-act="next-pair"]').focus({preventScroll:true});return;
   }
   if (action === 'filter') {
     filter = b.dataset.filter;paint();host.querySelector(`[data-filter="${filter}"]`).focus({preventScroll:true});return;
   }
   if (action === 'clear') {
     for (const f of (opt.settingsOnly?supportedFields:visibleFields)) if (draft[f.key]) draft[f.key].allowed = false;
     const plan = readPlan(draft);
     draft.customPlan = {...plan,skipped:[...new Set([...plan.skipped,...planSignals(plan.text,opt.settingsOnly?supportedFields:visibleFields).map(s=>s.token)])]};
     refreshEditor();live('已停用全部线索，应用后生效。');return;
   }
   if (action === 'apply') return applyClues();
   if (action === 'jump') {const id=b.dataset.id;close();setTimeout(()=>opt.onJump(id),40);}
 });
 listen(host,'input',e => {
   if (!draft || e.target.dataset.ks !== 'planInput') return;
   const plan = readPlan(draft), text = e.target.value.slice(0,PLAN_LIMIT);
   draft.customPlan = {text,skipped:text.trim()?plan.skipped:[]};
   refreshEditor();
 });
 listen(host,'change',e => {
   if (!draft) return;
   const t = e.target;
   if (t.dataset.planToken) {
     usePlanToken(t.dataset.planToken,t.checked);refreshEditor();
     host.querySelector(`[data-plan-token="${t.dataset.planToken}"]`)?.focus({preventScroll:true});return;
   }
   const field = t.dataset.field || t.dataset.allow;
   if (!FIELD[field]) return;
   const signal = planSignals(readPlan(draft).text,opt.settingsOnly?supportedFields:visibleFields).find(s=>s.field===field);
   if (t.dataset.field) {
     if (signal) usePlanToken(signal.token,false);
     draft[field] = {value:t.value,allowed:!!t.value,source:'manual',origin:'你手动填写',proof:''};
   } else {
     if (signal && !t.checked) usePlanToken(signal.token,false);
     if (draft[field]) draft[field].allowed = t.checked;
   }
   refreshEditor();host.querySelector(t.dataset.field?`[data-field="${field}"]`:`[data-allow="${field}"]`)?.focus({preventScroll:true});
 });
 const viewport = window.visualViewport;
 if (viewport) {
   const fit = () => {
     dialog.style.setProperty('--ks-visible-height',`${Math.round(viewport.height)}px`);
     dialog.style.setProperty('--ks-covered-bottom',`${Math.max(0,Math.round(window.innerHeight-viewport.offsetTop-viewport.height))}px`);
     keepPlanVisible();
   };
   fit();listen(viewport,'resize',fit);listen(viewport,'scroll',fit);listen(window,'resize',fit);
 }
 if (window.ResizeObserver) {
   const observer = new ResizeObserver(keepPlanVisible);
   observer.observe(content);
   disposers.push(()=>observer.disconnect());
 }
 listen(dialog,'close',afterClose);listen(dialog,'click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});listen(mql,'change',()=>changeMode(mode));
 function replaceAccountRecords(next) {
   if(!source) return;
   const editing=dialog.open&&tab==='clues';draft=null;profileChange=null;
   start(source,next,{quiet:true,instant:true});if(editing)paint();
 }
 return {start,open,close,replaceAccountRecords,goClues:()=>open('clues'),destroy(){destroyed=true;clearTimeout(scanTimer);clearTimeout(waveTimer);clearTimeout(bubbleTimer);close();document.documentElement.classList.remove('ks-modal-open');disposers.forEach(f=>f());host.innerHTML='';}};
}
