import {CATALOG, ALL_QUESTIONS, CATALOG_TOTAL, SNAPSHOT_DATE, clipExcerpt} from './catalog.mjs';
import {checkedClues, safe} from './engine.mjs';
import {createReaderAccount} from './account.mjs';
import {TOPICS, urlForTopic, questionsForTopic, readRoute, pathFor} from './navigation.mjs';
import {icon} from './icons.mjs';
import {findContrasts} from './contrasts.mjs';
import {mountGuide} from './guide.mjs';
/* __ASSETS__ */
const asset = name => ASSETS[name];
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const questionById = id => ALL_QUESTIONS.find(item => item.id === id);
const topicById = id => TOPICS.find(item => item.id === id);
const dialog = $('#site-dialog');
const followed = new Set(), bookmarks = new Set(), expanded = new Set();
let current = null, q = CATALOG[0], clues = {}, guide = null, account = null;
let reverse = false, listingFilter = 'all', squareTab = 'feed', flashTimer, toastTimer;

const positions = new Map();
const uiTitle = {home:'知乎首页', square:'问题广场', topic:'话题详情', saved:'我的收藏', me:'我的阅读空间', q:'问题详情'};
const routeAttr = path => `href="#${safe(path)}" data-route="${safe(path)}"`;
const answerKey = (questionId, answerId) => `${questionId}/${answerId}`;
const srcLabel = item => item.kind === 'sample' ? '示例讨论' : '真实回答摘要';
function putIcons() {
  for (const item of all('[data-icon]')) item.innerHTML = icon(item.dataset.icon);
}
function tell(text) {
  $('#toast').textContent = text;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 1900);
}
function toggle(set, key) { if (set.has(key)) set.delete(key); else set.add(key); }
function chipLink(name) {return `<a class="topic-chip" ${routeAttr(urlForTopic(name))}>${safe(name)}</a>`;}
function renderTrail() {
  const items = [['知乎','home']];
  if (['q','square','topic'].includes(current.type)) items.push(['问题广场','square']);
  if (current.type === 'q') items.push([q.topics[0], urlForTopic(q.topics[0])]);
  if (current.type === 'topic') {const topic = topicById(current.id); items.push([topic.name, 'topic/'+topic.id]);}
  if (['saved','me'].includes(current.type)) items.push([uiTitle[current.type],current.type]);
  $('#crumb').innerHTML = items.map(([label, path], i) => `${i ? `<span class="crumb-sep" aria-hidden="true">${icon('chev',12)}</span>` : ''}<a ${routeAttr(path)} ${path === pathFor(current) ? 'aria-current="page"' : ''}>${safe(label)}</a>`).join('');
}
function renderQuestion() {
  const live = q.kind === 'platform', following = followed.has(q.id);
  const publicLink = live ? `<a class="source-link" href="${safe(q.url)}" target="_blank" rel="noopener noreferrer">查看知乎问题 ${icon('external',13)}</a>` : `<span class="q-source">${srcLabel(q)}</span>`;
  $('#question').innerHTML = `<div class="topic-row">${q.topics.map(chipLink).join('')}</div>
    <h1 id="q-title">${safe(q.title)}</h1>${live?'':`<p class="description">${safe(q.description)}</p>`}
    <div class="q-actions"><button class="follow ${following?'is-followed':''}" aria-pressed="${following}" data-act="follow">${icon(following?'check':'plus',16)} ${following?'已关注':'关注问题'}</button>
    <button class="q-directory" data-act="index">${icon('list',15)} 回答目录</button>${publicLink}</div>`;
  const mobileFollow = $('.reading-follow');
  mobileFollow.setAttribute('aria-pressed', String(following));
  mobileFollow.innerHTML = `${icon(following?'check':'plus',17)}<span>${following?'已关注':'关注问题'}</span>`;
  $('#map-a').textContent = q.map[0]; $('#map-b').textContent = q.map[1];
  $('#map-title').textContent = live ? q.focus : '从不同经历看这个问题';
  $('#map-desc').textContent = `本页收录 ${q.answers.length} 条回答。可以从目录挑一条细读，也可以点刘看山，按你的阅读线索筛选。`;
  const related = CATALOG.find(item=>item.id!==q.id && item.label===q.label) ?? CATALOG.find(item=>item.id!==q.id);
  const link = $('#other-question'); link.href = '#q/'+related.id; link.dataset.route = 'q/'+related.id;
  link.innerHTML = `<span>${safe(related.title)}</span>${icon('chev',15)}<small>${safe(related.label)} · 收录 ${related.answers.length} 条回答</small>`;
  $('#answer-count').textContent = q.answers.length;
  $('#terrain-img').src = asset('terrain.png');
}
function platformAnswer(a) {
  const key = answerKey(q.id,a.id), open=expanded.has(key), saved=bookmarks.has(key);
  const preview=clipExcerpt(a.summary,92), canExpand=preview!==a.summary;
  return `<article class="answer box platform-answer" id="answer-${a.id}" data-answer-id="${a.id}" tabindex="-1">
    <div class="a-by"><span class="answer-symbol" aria-hidden="true">${icon('book',18)}</span><div><h3>${safe(a.name)}</h3><small>知乎回答摘要</small></div></div>
    <p class="excerpt-text" id="more-${a.id}">${safe(open?a.summary:preview)}</p>
    <div class="a-actions">${canExpand?`<button class="read-btn" data-act="expand" data-id="${a.id}" aria-controls="more-${a.id}" aria-expanded="${open}">${open?'收起摘要':'展开摘要'} ${icon('down',13)}</button>`:''}
    <button class="save-answer ${saved?'on':''}" data-act="bookmark" data-id="${a.id}" aria-pressed="${saved}">${icon('bookmark',16)} ${saved?'已收藏':'收藏'}</button>
    <a class="a-origin" href="${safe(a.url)}" target="_blank" rel="noopener noreferrer">读知乎原文 ${icon('external',14)}</a></div></article>`;
}
function renderAnswers() {
  const list = reverse ? [...q.answers].reverse() : q.answers;
  $('#sort-label').textContent = reverse ? '倒序浏览' : '默认顺序';
  $('#answer-list').innerHTML = list.map(a => {
    if(q.kind==='platform') return platformAnswer(a);
    const key = answerKey(q.id,a.id), open = expanded.has(key), saved = bookmarks.has(key);
    const origin = a.url ? `<a class="a-origin" href="${safe(a.url)}" target="_blank" rel="noopener noreferrer">知乎原文 ${icon('external',13)}</a>` : '';
    return `<article class="answer box" id="answer-${a.id}" data-answer-id="${a.id}" tabindex="-1">
      <div class="a-by"><img class="av" src="${asset(a.avatar+'.png')}" alt=""><div><b>${safe(a.name)}</b><small>${safe(a.by)}</small></div></div>
      <h3>${safe(a.title)}</h3><p>${safe(a.body[0])}</p><div id="more-${a.id}" ${open?'':'hidden'}><p>${safe(a.body[1])}</p></div>
      <div class="a-actions"><button class="read-btn" data-act="expand" data-id="${a.id}" aria-controls="more-${a.id}" aria-expanded="${open}">${open?'收起内容':q.kind==='archive'?'展开摘要':'展开回答'} ${icon('down',13)}</button>
      <button class="save-answer ${saved?'on':''}" data-act="bookmark" data-id="${a.id}" aria-pressed="${saved}">${icon('bookmark',15)} ${saved?'已收藏':'收藏'}</button>${origin}</div></article>`;
  }).join('');
}
function questionRow(item) {
  const live=item.kind==='platform';
  const teaser=live ? clipExcerpt(item.answers[0].summary,84) : item.description;
  const path='q/'+item.id;
  return `<article class="question-row"><div class="row-meta">${chipLink(item.topics[0])}${findContrasts(item).length?`<button class="row-compare" data-act="compare-question" data-id="${safe(item.id)}">${icon('book',13)} 对照阅读 ${icon('chev',12)}</button>`:''}</div>
    <a class="question-link" ${routeAttr(path)} data-act="pick-question" data-id="${item.id}"><h3>${safe(item.title)}</h3><span class="row-excerpt">${live?'<span class="excerpt-tag">回答摘录</span>':''}${safe(teaser)}</span></a>
    <div class="row-bottom"><a class="row-count" ${routeAttr(path)}>${icon('layers',15)} 收录 ${item.answers.length} 条回答</a>
    <button class="row-follow" data-act="row-follow" data-id="${item.id}" aria-pressed="${followed.has(item.id)}">${icon(followed.has(item.id)?'check':'plus',14)} ${followed.has(item.id)?'已关注':'关注问题'}</button></div></article>`;
}
function section(title, inner, link='') {
  return `<section class="list-section"><header><h2>${safe(title)}</h2>${link}</header>${inner}</section>`;
}
function topicMenu() {
  const topics = TOPICS.filter(t=>!t.legacy);
  return section('浏览话题', `<div class="topic-grid">${topics.map(t => `<a class="topic-tile tone-${t.id}" ${routeAttr('topic/'+t.id)}><span class="tile-icon">${icon(t.icon,18)}</span><span><b>${safe(t.name)}</b><small>${questionsForTopic(t).length} 个问题</small></span>${icon('chev',14)}</a>`).join('')}</div>`);
}
function homeView() {
  return `<div class="land-grid"><div><section class="landing-hero"><div><span class="hero-label">知乎首页</span><h1>值得一读的问题</h1><p>从学习、生活和工作里找一个你关心的问题。</p><a class="hero-link" ${routeAttr('square')}>进入问题广场 ${icon('arrow',16)}</a></div><img src="${asset('wave-still.png')}" alt="刘看山挥手"></section>${section('选读问题',CATALOG.slice(0,5).map(questionRow).join(''))}</div><aside>${topicMenu()}</aside></div>`;
}
function squareView() {
  const allTopics=TOPICS.filter(t=>!t.legacy);
  const topic=allTopics.find(t=>t.id===listingFilter);
  const feed = (topic ? questionsForTopic(topic) : CATALOG).filter(q=>squareTab!=='following'||followed.has(q.id));
  const chips=[['all','全部话题'], ...allTopics.map(t=>[t.id,t.name])];
  const filters=chips.map(([id,label])=>`<button type="button" data-act="listing-filter" data-value="${id}" aria-pressed="${id===listingFilter}">${safe(label)}</button>`).join('');
  const tabs=[['feed','推荐'],['following','已关注']].map(([id,label])=>`<button type="button" data-act="square-tab" data-tab="${id}" aria-pressed="${squareTab===id}">${label}</button>`).join('');
  return `<div class="land-grid square-grid"><section class="square-feed" aria-labelledby="square-title">
    <header class="square-head"><div><h1 id="square-title">问题广场</h1><p><strong>${CATALOG.length}</strong> 个问题 <span>·</span> <strong>${CATALOG_TOTAL}</strong> 条回答摘要</p></div><button class="phone-clues" data-act="clues">${icon('sliders',15)}阅读线索</button></header>
    <nav class="stream-tabs" aria-label="广场内容">${tabs}</nav><div class="listing-chips" aria-label="选择话题">${filters}</div>
    <div class="square-rows" aria-label="问题列表">${feed.length?feed.map(questionRow).join(''):`<div class="empty-list">${icon('bookmark',25)}<h3>这里还没有关注的问题</h3><p>在广场点「关注问题」，即可在这里找到。</p><button class="inline-link" data-act="show-all">浏览全部问题 ${icon('arrow',14)}</button></div>`}</div>
    ${feed.length?`<p class="end-of-feed">已看完本栏 ${feed.length} 个问题</p>`:''}</section>
    <aside class="square-aside"><section class="guide-entry"><div class="guide-entry-top"><span class="guide-mark">${icon('compass',19)}</span><b>看山适配器</b></div><h2>让刘看山帮你挑回答</h2><p>打开问题后，点右侧的刘看山，看看哪些回答与你的处境相近。</p><img src="${asset('wave-still.png')}" alt="刘看山挥手"><button data-act="clues">我的阅读线索 ${icon('chev',14)}</button></section>
    ${topicMenu()}<button class="data-note" data-act="about">${icon('info',14)} 数据来源与收录日期 ${icon('chev',13)}</button></aside></div>`;
}
function topicView() {
  const topic = topicById(current.id), items = questionsForTopic(topic);
  return `<div class="land-grid"><div><header class="topic-hero"><span class="topic-icon">${icon(topic.icon,24)}</span><div><span class="hero-label">话题</span><h1>${safe(topic.name)}</h1><p>${safe(topic.description)}</p></div></header>${section(`话题下的 ${items.length} 个问题`,items.map(questionRow).join(''))}</div><aside>${topicMenu()}</aside></div>`;
}
function answerRow(a, item) {
  return `<a class="picker" ${routeAttr(`q/${item.id}/a/${a.id}`)}><span><b>${safe(a.title)}</b><small>${safe(a.name)} · ${safe(item.title)}</small></span>${icon('arrow',16)}</a>`;
}
function savedView() {
  const saved = ALL_QUESTIONS.flatMap(item => item.answers.filter(a=>bookmarks.has(answerKey(item.id,a.id))).map(a=>answerRow(a,item)));
  return `<div class="narrow-page"><header class="landing-heading"><h1>我的收藏</h1><p>本次阅读中收藏的回答</p></header>${section(`${saved.length} 条回答`,saved.length?saved.join(''):`<div class="empty-list">${icon('bookmark',25)}<h3>还没有收藏的回答</h3><p>读到想留着的内容，点回答底部的「收藏」。</p><a class="inline-link" ${routeAttr('square')}>去问题广场 ${icon('arrow',15)}</a></div>`)}</div>`;
}
function accountSummary() {
  const state = account?.get() || {status:'static'};
  return ({
    connected:{name:state.name || '知乎用户', note:'已授权 · 线索取自你的知乎个人资料'},
    pasted:{name:'本人粘贴的资料', note:'未验证账号 · 只在本页使用'},
    sample:{name:'示例资料（不是你）', note:'内置演示资料 · 可换成自己的简介'},
    checking:{name:'正在检查登录状态', note:'稍等一下'},
    signedOut:{name:'还没有连接知乎账号', note:'授权后可从你的简介提取线索'},
    disconnecting:{name:'正在退出知乎账号', note:'稍等一下'},
    offline:{name:'账号服务暂时不可用', note:'可以手动粘贴自己的简介'},
    logoutFailed:{name:'本页已停用资料', note:'未能确认服务器退出，可重试'}
  })[state.status] || {name:'还没有连接知乎账号', note:'可以粘贴自己的简介，或用本地授权服务连接'};
}
function meView() {
  const count = Object.keys(checkedClues(clues)).length;
  const who = accountSummary();
  return `<div class="narrow-page"><header class="landing-heading"><h1>我的阅读空间</h1><p>本次演示的收藏、关注和已允许的线索</p></header>
    <div class="me-card"><div class="me-avatar">我</div><div><b>${safe(who.name)}</b><small>${safe(who.note)}</small></div></div>
    ${section('阅读记录',`<a class="picker" ${routeAttr('saved')}><b>我的收藏</b><small>${bookmarks.size} 条回答 ${icon('chev',14)}</small></a><button class="picker" data-act="clues"><b>我的线索</b><small>${count?`${count} 条已允许`:'按问题从个人资料提取'} ${icon('chev',14)}</small></button>`)}
    ${section('关注的问题',followed.size?ALL_QUESTIONS.filter(item=>followed.has(item.id)).map(questionRow).join(''):'<p class="plain-empty">点问题页的「关注问题」，就能在这里再找到它。</p>')}</div>`;
}
const destination = {home:homeView,square:squareView,topic:topicView,saved:savedView,me:meView};
function repaintDestination() { $('#dest-page').innerHTML = destination[current.type](); }
function createGuide(settingsOnly = false) {
  const questionId = q.id;
  return mountGuide($('#guide-host'), {
    asset, isDemo:true, delay:2600, settingsOnly, account,
    returnFocus:() => settingsOnly ? all('#dest-page [data-act="clues"]').find(el=>el.getClientRects().length) : null,
    onRecords(next) {
      clues = next;
      if (current.type === 'me') { repaintDestination(); tell('已保存阅读线索'); }
    },
    onJump:id => navigateToAnswer(questionId, id)
  });
}
function renderRoute(route, {focus=true}={}) {
  const previous = current;
  current = route;
  closeSite();
  if (guide) { guide.destroy(); guide = null; }
  const isQuestion = route.type==='q';
  if (isQuestion) q=questionById(route.id);
  $('#question-page').hidden = !isQuestion;
  $('#dest-page').hidden = isQuestion;
  if (isQuestion) {
    if (previous?.id!==q.id||previous?.type!=='q') reverse=false;
    renderQuestion();renderAnswers();guide=createGuide();guide.start(q,clues);
  } else repaintDestination();
  $('#phone-title').textContent = route.type === 'topic' ? topicById(route.id).name : uiTitle[route.type];
  $('#head-search-text').textContent = isQuestion?'查找本页回答':'搜索问题和回答';
  document.title = (isQuestion?q.title:$('#phone-title').textContent)+' · 看山适配器';
  document.body.dataset.view = route.type;
  for(const a of all('.desktop-nav a,.phone-tabs a')) {
    const selected = a.dataset.route === (['q','topic'].includes(route.type)?'square':route.type);
    a.classList.toggle('nav-current',selected);
    if(selected) a.setAttribute('aria-current',a.dataset.route===route.type?'page':'location');else a.removeAttribute('aria-current');
  }
  $('.phone-head [data-act="back"]').hidden = route.type==='square' && !history.state?.ksDepth;
  renderTrail();
  if (focus) $('#content').focus({preventScroll:true});
}
let activeIndex = Number.isInteger(history.state?.ksIndex) ? history.state.ksIndex : 0;
let nextIndex = activeIndex;
function applyLocation(initial = false) {
  const route = readRoute(location.hash);
  const state = history.state || {};
  const canonical = pathFor(route);
  const index = Number.isInteger(state.ksIndex) ? state.ksIndex : initial ? 0 : ++nextIndex;
  if (state.ksPath !== canonical || state.ksIndex !== index || location.hash !== '#' + canonical) {
    history.replaceState({...state, ksPath:canonical, ksDepth:state.ksDepth || 0, ksIndex:index}, '', '#' + canonical);
  }
  nextIndex = Math.max(nextIndex, index);
  const old = current;
  const oldIndex = activeIndex;
  activeIndex = index;
  if (!initial && old && pathFor(old) === canonical && oldIndex === index) return;
  // A link to an answer within this question keeps the running comparison intact.
  if (route.type === 'q' && old?.type === 'q' && old.id === route.id) {
    current = route;
    closeSite();
    $('.phone-head [data-act="back"]').hidden = false;
  } else {
    renderRoute(route, {focus:!initial});
  }
  const savedY = positions.get(index);
  requestAnimationFrame(() => {
    if (activeIndex !== index || pathFor(current) !== canonical) return;
    if (route.answerId && savedY == null) jump(route.answerId);
    else window.scrollTo({top:savedY ?? 0, behavior:'instant'});
  });
}
function navigate(path) {
  const next = readRoute('#' + path);
  const canonical = pathFor(next);
  closeSite();
  if (current && pathFor(current) === canonical) {
    if (next.answerId) jump(next.answerId);
    else window.scrollTo({top:0, behavior:'instant'});
    return;
  }
  positions.set(activeIndex, window.scrollY);
  history.pushState({ksPath:canonical, ksDepth:(history.state?.ksDepth || 0) + 1, ksIndex:++nextIndex}, '', '#' + canonical);
  applyLocation();
}
function navigateToAnswer(questionId, id) {
  navigate(`q/${questionId}/a/${id}`);
}
function jump(id) {
  if (!q.answers.some(a=>a.id===id)) return;
  expanded.add(answerKey(q.id,id));renderAnswers();
  const node=document.getElementById('answer-'+id);node.focus({preventScroll:true});
  node.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  node.classList.add('jumped');clearTimeout(flashTimer);flashTimer=setTimeout(()=>node.classList.remove('jumped'),3600);
}
function closeSite(){if(dialog.open)dialog.close();}
function goBack() {
  if (dialog.open) {closeSite();return true;}
  if ($('#guide-host dialog')?.open) {guide.close();return true;}
  if(history.state?.ksDepth>0) {history.back();return true;}
  if(current.type==='square')return false;
  const fallback='square';
  history.replaceState({ksPath:fallback,ksDepth:0,ksIndex:++nextIndex},'', '#'+fallback);applyLocation();return true;
}
function searchList(text) {
  const term=text.trim().toLowerCase();
  if(current.type==='q') return q.answers.filter(a=>[a.title,a.name,...a.body].join(' ').toLowerCase().includes(term)).map(a=>answerRow(a,q)).join('');
  const questions=CATALOG.filter(item=>[item.title,...item.topics].join(' ').toLowerCase().includes(term));
  const matches=term ? CATALOG.flatMap(item=>item.answers.filter(a=>a.summary.toLowerCase().includes(term)).map(a=>answerRow(a,item))).slice(0,30) : [];
  const topics=TOPICS.filter(t=>!t.legacy && t.name.includes(term));
  return [...questions.map(item=>`<a class="picker" ${routeAttr('q/'+item.id)}><span><b>${safe(item.title)}</b><small>问题 · ${item.answers.length} 条回答</small></span>${icon('chev',14)}</a>`),...topics.map(t=>`<a class="picker" ${routeAttr('topic/'+t.id)}><span><b>${safe(t.name)}</b><small>话题</small></span>${icon('chev',14)}</a>`),...matches].join('');
}
function showSearch(text) {$('#search-results').innerHTML=searchList(text)||'<p class="dlg-hint">没有找到相关内容，换个关键词试试。</p>';}
function openSite(mode) {
  const titles={index:'回答目录',search:current.type==='q'?'查找本页回答':'搜索问题和回答',about:'演示与来源说明'};
  $('#site-title').textContent=titles[mode];
  if(mode==='index') $('#site-body').innerHTML=q.answers.map(a=>answerRow(a,q)).join('');
  if(mode==='search') $('#site-body').innerHTML=`<label class="search-field">${icon('search',16)}<input type="search" id="query" placeholder="输入关键词" aria-label="搜索关键词"></label><div id="search-results"></div>`;
  if(mode==='about') $('#site-body').innerHTML=`<p class="dlg-hint">${SNAPSHOT_DATE} 通过知乎开放平台收录了 ${CATALOG.length} 个问题、${CATALOG_TOTAL} 条回答摘要。每条摘要都可以打开知乎原文。列表里的数字是本次收录数。</p><p class="dlg-hint">看山用当前问题的摘要和你允许的线索做匹配。线索只从你授权的知乎个人资料（一句话介绍、个人简介）中提取，每道题只显示回答里真正出现的条件；资料没写的一律留空，按「待核实」处理。</p><p class="dlg-hint">没有连接账号时不会用任何示例资料代替你。GitHub Pages 是纯静态页面，只能手动粘贴简介；完整版另带一个本地授权服务，由它保存 OAuth 令牌，令牌不会进入网页。</p>`;
  if(!dialog.open)dialog.showModal();document.documentElement.classList.add('site-lock');
  if(mode==='search'){showSearch('');$('#query').focus();}else dialog.querySelector('header button').focus({preventScroll:true});
}
function editClues() {
  if(!guide){guide=createGuide(current.type !== 'q');guide.start(q,clues,{quiet:true,instant:true});}
  guide.goClues();
}
function pageClick(e) {
  const link=e.target.closest('a[data-route]');
  if(link&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&e.button===0){e.preventDefault();navigate(link.dataset.route);return;}
  const button=e.target.closest('button[data-act]');if(!button)return;
  const act=button.dataset.act,id=button.dataset.id;
  if(act==='compare-question'){navigate('q/'+id);guide.open('compare');return;}
  if(['index','about','search'].includes(act)){openSite(act);return;}
  if(act==='dialog-close'){closeSite();return;}
  if(act==='back'){goBack();return;}
  if(act==='clues'){editClues();return;}
  if(act==='show-all'){listingFilter='all';squareTab='feed';repaintDestination();return;}
  if(act==='square-tab'){
    squareTab=button.dataset.tab;repaintDestination();
    document.querySelector('[data-tab='+squareTab+']').focus({preventScroll:true});return;
  }
  if(act==='row-follow'){
    toggle(followed,id);repaintDestination();
    const target=document.querySelector('[data-act=row-follow][data-id="'+id+'"]') || document.querySelector('.stream-tabs [aria-pressed=true]');
    target?.focus({preventScroll:true});tell(followed.has(id)?'已关注这个问题':'已取消关注');return;
  }
  if(act==='listing-filter'){listingFilter=button.dataset.value;repaintDestination();$(`[data-value="${listingFilter}"]`).focus({preventScroll:true});return;}
  if(act==='sort'){reverse=!reverse;renderAnswers();return;}
  if(act==='follow'){toggle(followed,q.id);renderQuestion();$('[data-act="follow"]').focus({preventScroll:true});tell(followed.has(q.id)?'已关注这个问题':'已取消关注');return;}
  if(act==='bookmark'||act==='expand'){
    const key=answerKey(q.id,id);toggle(act==='bookmark'?bookmarks:expanded,key);renderAnswers();
    $(`[data-act="${act}"][data-id="${id}"]`).focus({preventScroll:true});
    if(act==='bookmark')tell(bookmarks.has(key)?'已加入我的收藏':'已移出我的收藏');
  }
}
document.addEventListener('click',pageClick);
$('#skip-main').addEventListener('click',e=>{e.preventDefault();$('#content').focus();});
document.addEventListener('input',e=>{if(e.target.id==='query')showSearch(e.target.value);});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&dialog.open){e.preventDefault();closeSite();return;}
  if(e.key==='/'&&!dialog.open&&!$('#guide-host dialog')?.open&&!e.ctrlKey&&!e.metaKey&&!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)){e.preventDefault();openSite('search');}
});
dialog.addEventListener('close',()=>document.documentElement.classList.remove('site-lock'));
dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSite();});
if('scrollRestoration' in history)history.scrollRestoration='manual';
window.addEventListener('scroll', () => positions.set(activeIndex, window.scrollY), {passive:true});
window.addEventListener('popstate', () => applyLocation());
window.addEventListener('hashchange', () => applyLocation());
window.kanshanHandleBack=goBack;
account=createReaderAccount(transform=>{
  clues=transform(clues);
  if(guide)guide.replaceAccountRecords(clues);
  if(current?.type==='me')repaintDestination();
});
void account.load();
putIcons();applyLocation(true);
