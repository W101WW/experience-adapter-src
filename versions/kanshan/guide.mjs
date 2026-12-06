import {PLAN_LIMIT, readPlan, planSignals, resolvePlan} from './plan.mjs';
import {findContrasts} from './contrasts.mjs';
import {FIELDS, FIELD, assess, checkedClues, orderMatches, safe} from './engine.mjs';
import {icon} from './icons.mjs';
export const DOCK_MARKUP=`<div class="ks-dock" data-ks="dock"><div class="ks-bubble" data-ks="bubble" hidden><button class="ks-call" data-ks-act="open"><span class="ks-brow"><i></i>看山来信</span><strong data-ks="bubbleTitle"></strong><span class="ks-call-link" data-ks="bubbleLink"></span></button><button class="ks-bubble-x" data-ks-act="hush" aria-label="收起这次提醒">${icon('x',13)}</button></div><div class="ks-pod"><button type="button" class="ks-orb" data-ks="orb" data-ks-act="open" aria-label="打开看山适配器" aria-haspopup="dialog" aria-expanded="false"><img data-ks="mascot" alt=""><span class="ks-bead" data-ks="bead" aria-hidden="true"></span></button><span class="ks-pod-label" data-ks="podLabel">刘看山</span></div></div><dialog class="ks-dialog" data-ks="dialog" aria-labelledby="ks-heading"><div class="ks-grip"></div><header class="ks-d-top"><span class="ks-brand-icon">${icon('compass',19)}</span><b>看山适配器</b><span class="ks-vline"></span><span class="ks-top-note">刘看山的阅读助手</span><button class="ks-x" data-ks-act="close" aria-label="关闭面板">${icon('x',19)}</button></header><nav class="ks-tabs" aria-label="面板视图"><button data-ks-act="results">推荐结果</button><button data-ks-act="compare">对照阅读</button><button data-ks-act="clues">我的线索</button></nav><div class="ks-scroll" data-ks="content"></div><footer class="ks-foot" data-ks="foot"></footer></dialog><div class="ks-sr" role="status" aria-live="polite" data-ks="status"></div>`;
const planInvite = '要不把你更详细的计划告诉我？';
const words={similar:'处境相近',different:'前提不同',unknown:'待核实'};
const guideNotes={similar:'处境相近，不代表要做同一个选择。',different:'前提不同不代表回答有错。这些回答仍留在问题页。',unknown:'没有足够线索时，看山不会把它当作匹配或冲突。'};
function chip(v){return `<span class="ks-chip ${v}"><i></i>${words[v]}</span>`;}
export function mountGuide(host,opt){
 const visibleFields=FIELDS.filter(f=>opt.isDemo || !f.demoOnly);
 host.innerHTML=DOCK_MARKUP;const el=k=>host.querySelector(`[data-ks="${k}"]`);const dialog=el('dialog'),content=el('content'),orb=el('orb');const disposers=[];const listen=(o,t,f)=>{o.addEventListener(t,f);disposers.push(()=>o.removeEventListener(t,f));};
 host.querySelector('.ks-tabs').hidden = !!opt.settingsOnly;
 el('dock').hidden = !!opt.settingsOnly;
 const mql=window.matchMedia('(prefers-reduced-motion: reduce)');let source=null,records={},activeRecords={},rows=[],pairs=[],pairIndex=0,phase='scan',tab='results',filter='similar',draft=null,hushed=false,scanTimer,waveTimer,bubbleTimer,token=0,mode='working',restore=null,destroyed=false;
 const live=t=>{el('status').textContent=t;}; const count=s=>rows.filter(r=>r.verdict===s).length; const showDialog=()=>dialog.open;const changeMode=m=>{mode=m;el('mascot').src=opt.asset((m==='idle'||mql.matches)?m+'-still.png':m+'.webp');};
 function pauseHint(){hushed=true;clearTimeout(bubbleTimer);el('bubble').hidden=true;}
 function renderDock(announce=false){if(!source)return;const ready=phase==='ready',n=count('similar');el('dock').dataset.phase=phase;el('podLabel').textContent=ready?'刘看山':'看山在筛选';el('bead').textContent=ready&&n?String(n):'';orb.setAttribute('aria-label',ready?`打开看山适配器，${n} 条处境相近的回答`:'刘看山正在筛选，点击查看进度');
 const ask = !n && source.answers.length > 0;
 host.querySelector('.ks-call').dataset.ksAct = ask ? 'plan' : 'open';
 const title = n ? '快来看看哪些答案适合你吧？' : ask ? planInvite : '还没有可核对的回答';
 el('bubbleTitle').textContent=title;el('bubbleLink').innerHTML=`${n?`有 ${n} 条回答值得先读`:ask?'到我的线索写计划':'查看说明'} ${icon('arrow',14)}`;
 el('bubble').hidden=!(ready&&!hushed&&!showDialog());if(announce&&ready){live(n?`筛选完成，有 ${n} 条回答值得先读。`:'已完成核对，暂无处境相近的回答。');clearTimeout(bubbleTimer);bubbleTimer=setTimeout(()=>{if(!el('bubble').matches(':focus-within,:hover'))pauseHint();},16000);}
 }
 function start(src,rc,{quiet=false,instant=false}={}){source=src;records=rc||{};activeRecords=resolvePlan(records,visibleFields);hushed=quiet||showDialog();clearTimeout(scanTimer);clearTimeout(waveTimer);clearTimeout(bubbleTimer);const v=++token;phase='scan';rows=[];pairs=[];pairIndex=0;filter='similar';changeMode('working');renderDock();if(showDialog()&&tab!=='clues')paint();const finish=()=>{if(v!==token||destroyed)return;rows=source.answers.map(a=>assess(a,activeRecords));pairs=findContrasts(source,activeRecords);phase='ready';changeMode(quiet?'idle':'wave');renderDock(!quiet);if(showDialog()&&tab!=='clues')paint();waveTimer=setTimeout(()=>{if(v===token)changeMode('idle');},3900);};if(instant)finish();else scanTimer=setTimeout(finish,opt.delay??2800);}
 function open(which='results'){if(!source)return;restore=(host.getRootNode()?.activeElement)||document.activeElement;pauseHint();tab=which;draft=null;filter='similar';if(!dialog.open){dialog.showModal();document.documentElement.classList.add('ks-modal-open');orb.setAttribute('aria-expanded','true');}paint();host.querySelector('.ks-x').focus({preventScroll:true});}
 function close(){if(dialog.open)dialog.close();}
 function afterClose(){document.documentElement.classList.remove('ks-modal-open');orb.setAttribute('aria-expanded','false');pauseHint();(restore?.isConnected&&restore.getClientRects().length&&restore!==document.body?restore:(opt.returnFocus?.() || orb)).focus?.({preventScroll:true});restore=null;}
 function tabs(){for(const b of host.querySelectorAll('.ks-tabs button')){const active=b.dataset.ksAct===tab;b.classList.toggle('is-active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}}
 function reason(row){const tags=row.hits.map(d=>FIELD[d.pre.field]?.options[activeRecords[d.pre.field]?.value]).filter(Boolean);if(row.verdict==='similar'){if(row.answer.why)return row.answer.why;return `你的线索是${tags.map(t=>'「'+t+'」').join('、')}；这条回答谈到了相应的处境。`;}if(row.verdict==='different'){let d=row.details.find(d=>d.result==='conflicted'&&d.pre.necessity==='hard');return `这条经验以「${FIELD[d.pre.field].options[d.pre.value]}」为前提；你的线索是「${FIELD[d.pre.field].options[activeRecords[d.pre.field].value]}」。`;}const missing=row.details.filter(d=>d.result==='unknown').map(d=>FIELD[d.pre.field].label);return missing.length?`还有线索未核实：${[...new Set(missing)].join('、')}。`:'没有明确的处境交集，先不作匹配。';}
 function card(row){const a=row.answer;return `<article class="ks-result" data-answer="${safe(a.id)}"><div class="ks-kicker"><span>${safe(a.stance||'回答线索')}</span>${chip(row.verdict)}</div><h3>${safe(a.title)}</h3><div class="ks-by"><span class="ks-mini-dot"></span>${safe(a.name)}</div><p class="ks-why">${safe(reason(row))}</p><details class="ks-detail"><summary>核对依据与边界 ${icon('down',14)}</summary><div>${a.quote?`<span class="ks-proof-label">${source.kind==='sample'?'示例原话':source.kind==='platform'?'接口摘要中的依据':'回答原文节选'}</span><blockquote>${a.quote.split(' / ').map(safe).join('<br>')}</blockquote>`:''}<span class="ks-proof-label">看山的解读</span><p>${safe(a.limit||'线索只描述这段文字，不能替答主或读者作决定。')}</p>${a.action?`<span class="ks-proof-label">可以先做</span><p>${safe(a.action)}</p>`:''}</div></details><div class="ks-card-foot"><button data-ks-act="jump" data-id="${safe(a.id)}">去读这条回答 ${icon('arrow',14)}</button></div></article>`;}
 function results(){if(phase!=='ready'){return `<div class="ks-loading"><img src="${opt.asset(mql.matches?'working-still.png':'working.webp')}" alt="刘看山在电脑前工作"><h2 id="ks-heading">看山正在翻回答…</h2><p>你可以先读，筛好后再来。</p></div>`;}
 const n=count('similar');let shown=filter==='similar'?orderMatches(rows):rows.filter(r=>r.verdict===filter);return `<div class="ks-intro"><h2 id="ks-heading">${n===1?'这条，值得先读':n?`这 <em>${n}</em> 条，值得先读`:'先看看回答的前提'}</h2><p>${safe(source.title)}</p>${source.note?`<p class="ks-scope">${safe(source.note)}</p>`:''}</div><div class="ks-summary"><span class="ks-mini-icon">${icon('sliders',17)}</span><div><b>${Object.keys(checkedClues(activeRecords)).length} 条已允许的线索</b><small>${opt.isDemo?'本地演示 · 不读取真实账号':'仅本机使用 · 可随时修改'}</small></div><button data-ks-act="clues">查看 ${icon('chev',13)}</button></div>${planInvitation()}${pairs.length?`<button class="ks-pair-link" data-ks-act="compare">${icon('book',15)} 对照读一组经历 <span>${safe(pairs[0].shared)}</span>${icon('chev',14)}</button>`:''}<div class="ks-filters" aria-label="筛选状态">${['similar','unknown','different'].map(s=>`<button data-ks-act="filter" data-filter="${s}" aria-pressed="${s===filter}" class="${s===filter?'selected':''}">${words[s]} <span>${count(s)}</span></button>`).join('')}</div><p class="ks-caption">${guideNotes[filter]}</p>${shown.length?shown.map(card).join(''):`<div class="ks-empty">${icon('compass',24)}<b>${!rows.length?'还没有可核对的回答':`暂无「${words[filter]}」的回答`}</b><p>${!rows.length?'本工具只核对当前问题里能读到的回答，不补写、不抓取其他页面。':filter==='similar'?'你可以检查或修改线索，也可以继续按原顺序阅读。':'这一组是空的。其他回答仍可从上面的分类查看。'}</p><button data-ks-act="clues">查看我的线索 ${icon('arrow',14)}</button></div>`}`;}
 function planInvitation() {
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
   const order = source.fieldOrder || [];
   const rank = f => order.includes(f.key) ? order.indexOf(f.key) : order.length;
   const displayed = resolvePlan(draft,visibleFields);
   return visibleFields.slice().sort((a,b)=>rank(a)-rank(b)).map(f => {
     const r = displayed[f.key] || {};
     const known = Object.hasOwn(f.options,r.value);
     return `<section class="ks-clue"><div class="ks-clue-head"><label for="ks-${f.key}">${safe(f.label)}</label><label class="ks-switch"><input type="checkbox" data-allow="${f.key}" aria-label="允许使用${safe(f.label)}" ${r.allowed?'checked':''} ${known?'':'disabled'}><span></span></label></div>
       <select id="ks-${f.key}" data-field="${f.key}"><option value="" ${known?'':'selected'}>还没核实 / 不使用</option>${Object.entries(f.options).map(([v,l])=>`<option value="${v}" ${v===r.value?'selected':''}>${safe(l)}</option>`).join('')}</select>
       <small>${safe(r.origin||'尚未提供')}${r.proof?` · “${safe(r.proof)}”`:''}</small></section>`;
   }).join('');
 }
 function planPreview() {
   const plan = readPlan(draft);
   if (!plan.text.trim()) return '<small>写好后，可在这里核对要用的线索。</small>';
   const signals = planSignals(plan.text,visibleFields);
   if (!signals.length) return '<small>还没读出明确条件，也可以用上面的选项补充。</small>';
   return `<small>勾选要用的条件，应用时优先按计划筛选。</small><div class="ks-plan-checks">${signals.map(s=>`<label><input type="checkbox" data-plan-token="${safe(s.token)}" ${plan.skipped.includes(s.token)?'':'checked'}><span>${safe(FIELD[s.field].options[s.value])}</span></label>`).join('')}</div>`;
 }
 function planExample() {
   const field = opt.settingsOnly ? '' : source.fieldOrder?.[0];
   return ({travel_party:'我打算独自旅行，喜欢自由行。',housing:'我租房住，和室友一起住。',household:'我一个人住，在外租房。',writing_stage:'我刚开始写作。',career_stage:'我是应届生，想转行。'})[field] || (opt.isDemo?'我准备考国网，需要有人督促。':'我想转行，只能下班后复习。');
 }
 function clues() {
   if (!draft) draft = structuredClone(records);
   const plan = readPlan(draft);
   return `<div class="ks-intro"><h2 id="ks-heading">由你决定，看山知道什么</h2><p>${opt.isDemo?'本次演示从示例读者的线索开始，你可以按自己的情况修改。':'由你选择允许使用的陈述。'}</p></div>
     <div class="ks-clues" data-ks="clueRows">${clueRows()}</div>
     <section class="ks-clue ks-plan" data-ks="planSection"><div class="ks-clue-head"><label for="ks-custom-plan">自定义计划</label><span>选填</span></div>
       <textarea id="ks-custom-plan" data-ks="planInput" aria-describedby="ks-plan-help" rows="3" maxlength="${PLAN_LIMIT}" placeholder="${safe(planExample())}">${safe(plan.text)}</textarea>
       <div id="ks-plan-help" data-ks="planPreview" aria-live="polite">${planPreview()}</div></section>
     <button class="ks-quiet" data-ks-act="clear">停用所有线索</button>`;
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
   const clean = {};
   for (const f of visibleFields) {
     const r = draft[f.key];
     if (r && Object.hasOwn(f.options,r.value)) clean[f.key] = {...r,allowed:r.allowed===true};
   }
   const plan = readPlan(draft), text = plan.text.trim();
   if (text) clean.customPlan = {text,skipped:planSignals(text,visibleFields).map(s=>s.token).filter(t=>plan.skipped.includes(t))};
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
   if (action === 'plan') return focusPlan();
   if (action === 'hush') return pauseHint();
   if (action === 'close') return close();
   if (['clues','results','compare'].includes(action)) {
     tab = action;
     if (tab !== 'clues') draft = null;
     paint();host.querySelector(`.ks-tabs [data-ks-act="${action}"]`).focus({preventScroll:true});return;
   }
   if (action === 'next-pair') {
     pairIndex = (pairIndex+1)%pairs.length;paint();host.querySelector('[data-ks-act="next-pair"]').focus({preventScroll:true});return;
   }
   if (action === 'filter') {
     filter = b.dataset.filter;paint();host.querySelector(`[data-filter="${filter}"]`).focus({preventScroll:true});return;
   }
   if (action === 'clear') {
     for (const f of visibleFields) if (draft[f.key]) draft[f.key].allowed = false;
     const plan = readPlan(draft);
     draft.customPlan = {...plan,skipped:planSignals(plan.text,visibleFields).map(s=>s.token)};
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
   const signal = planSignals(readPlan(draft).text,visibleFields).find(s=>s.field===field);
   if (t.dataset.field) {
     if (signal) usePlanToken(signal.token,false);
     draft[field] = {value:t.value,allowed:!!t.value,origin:'你在本机修改',proof:''};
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
 return {start,open,close,goClues:()=>open('clues'),destroy(){destroyed=true;clearTimeout(scanTimer);clearTimeout(waveTimer);clearTimeout(bubbleTimer);close();document.documentElement.classList.remove('ks-modal-open');disposers.forEach(f=>f());host.innerHTML='';}};
}
