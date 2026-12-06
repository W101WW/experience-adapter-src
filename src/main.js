/**
 * 单页装配。
 *
 * 形态说明：产品的真实设想是附在知乎答案页上的一个组件，
 * 所以这里用模拟问题页作为外壳，五步流程收在抽屉里，不打断阅读。
 *
 * 领域包可切换：同一套判定内核服务不同场景，字段表完全不同。
 * 本文件没有任何网络请求（除了加载静态 JSON），也没有任何模型调用。
 */

import { STATUS, STATUS_LABEL, KIND_LABEL, DISPLAY_ONLY } from './core/types.js';
import {
  buildFieldIndex, status, diffProfile, classifyChanges, corpusBlindSpots,
} from './core/judge.js';
import {
  renderCard, buildCache, explainChange, explainIgnored,
} from './core/render.js';

import studyPack from './packs/study.js';
import housingPack from './packs/housing.js';

// 手写包：字段表经人工校对，质量基准
const BUILTIN_PACKS = { study: studyPack, housing: housingPack };
// 生成包：由 scripts/gen_pack.js 现场生成，运行时加载
let GENERATED_PACKS = {};
const allPacks = () => ({ ...BUILTIN_PACKS, ...GENERATED_PACKS });
const STEPS = [
  { id: 'overview', label: '① 建议概览' },
  { id: 'probe', label: '② 关键条件' },
  { id: 'cards', label: '③ 逐条核对' },
  { id: 'switch', label: '④ 条件切换' },
  { id: 'next', label: '⑤ 下一步' },
];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ── 运行状态 ──────────────────────────────────────────────────
let pack = null;
let fieldIndex = {};
let cards = [];
let profile = {};
let cache = {};
let prevProfile = {};
let stage = 'overview';
let reached = new Set(['overview']);
let lastFocus = null;

// ══ 启动 ═════════════════════════════════════════════════════
async function boot() {
  bindGlobal();
  await loadGeneratedIndex();
  renderPackSwitch();

  // 小窗模式：URL 带 ?q= 时现场生成检查器，不再落在预置场景
  const q = new URLSearchParams(location.search).get('q');
  if (q && q.trim()) {
    await startLiveGenerate(q.trim());
    return;
  }
  await loadPack('study');
}

/** 现场生成：消费 SSE，落成一个 pack */
async function startLiveGenerate(question) {
  const live = $('liveGen');
  const bar = $('liveGenBar');
  const text = $('liveGenText');
  live.hidden = false;

  try {
    const res = await fetch(`/api/generate?q=${encodeURIComponent(question)}`);
    if (!res.ok || !res.body) throw new Error(`生成接口 ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let done = null;

    for (;;) {
      const { value, done: fin } = await reader.read();
      if (fin) break;
      buf += dec.decode(value, { stream: true });
      // SSE 帧以空行分隔
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
        let ev = 'message', data = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;
        let msg; try { msg = JSON.parse(data); } catch { continue; }

        if (ev === 'step') {
          bar.style.width = `${(msg.step / 4) * 100}%`;
          text.textContent = msg.text;
        } else if (ev === 'error') {
          text.innerHTML = `<b>生成失败：</b>${esc(msg.message)}<br>已回退到预置场景。`;
          bar.style.width = '100%';
          setTimeout(async () => { live.hidden = true; await loadPack('study'); }, 1200);
          return;
        } else if (ev === 'done') {
          done = msg;
        }
      }
    }

    if (!done || !done.pack || !done.cards?.length) throw new Error('生成结果为空');
    bar.style.width = '100%';
    text.textContent = `生成完成：${done.cards.length} 条建议 · ${done.totalMs}ms`;
    await applyLivePack(done.pack, done.cards);
    live.hidden = true;
  } catch (e) {
    // 单文件 / 无后端环境：没有 /api/generate，回退预置场景
    text.textContent = `现场生成不可用（${e.message}），已加载预置场景。`;
    bar.style.width = '100%';
    setTimeout(async () => { live.hidden = true; await loadPack('study'); }, 1200);
  }
}

/** 把现场生成的 pack + cards 装进当前会话 */
async function applyLivePack(p, cs) {
  // 预置生成包里可能已有同题目的（如演示用的"要不要考公务员"）。
  // 不清掉会在场景栏并列出两个同名按钮 —— 真实点击时发现的。
  for (const [k, v] of Object.entries(GENERATED_PACKS)) {
    if (k !== p.id && v.question === p.question) delete GENERATED_PACKS[k];
  }

  GENERATED_PACKS[p.id] = { ...p, _cards: cs, _meta: {
    cardCount: cs.length,
    fieldCount: p.fields.length,
    timing: { totalMs: p.generatedMs },
    note: '由当前问题现场检索生成',
  } };
  pack = GENERATED_PACKS[p.id];
  fieldIndex = buildFieldIndex(pack);
  cards = cs;
  resetSession();
  renderMockPage();
  renderOverview();
  renderProbe();
  renderPackSwitch();
}

/**
 * 加载生成包。失败不阻塞主流程 ——
 * 手写包是基准，生成包是增量，没有也要能用。
 */
async function loadGeneratedIndex() {
  try {
    const res = await fetch('./data/generated/index.json');
    if (!res.ok) return;
    const idx = await res.json();
    for (const meta of idx.packs || []) {
      const r = await fetch(`./data/generated/${meta.file}`);
      if (!r.ok) continue;
      const d = await r.json();
      GENERATED_PACKS[d.pack.id] = { ...d.pack, _cards: d.cards, _meta: d.meta };
    }
  } catch {
    // 静态托管下没有生成包目录是正常情况
  }
}

async function loadPack(id) {
  pack = allPacks()[id];
  if (!pack) throw new Error(`未知领域包 ${id}`);
  fieldIndex = buildFieldIndex(pack);

  if (pack._cards) {
    // 生成包：卡片已随索引一起加载
    cards = pack._cards;
  } else {
    const res = await fetch(`./data/packs/${id}.json`);
    if (!res.ok) throw new Error(`领域包 ${id} 加载失败`);
    cards = (await res.json()).cards;
  }

  resetSession();
  renderMockPage();
  renderOverview();
  renderProbe();
  renderPackSwitch();
}

function resetSession() {
  profile = {}; cache = {}; prevProfile = {};
  reached = new Set(['overview']);
  show('overview');
}

// ══ 外壳：模拟知乎问题页 ═════════════════════════════════════
function renderPackSwitch() {
  const builtin = Object.values(BUILTIN_PACKS);
  const generated = Object.values(GENERATED_PACKS);

  const btn = (p, isGen) => `
    <button class="pack-btn${isGen ? ' is-generated' : ''}" type="button" data-pack="${p.id}"
      aria-pressed="${pack && p.id === pack.id ? 'true' : 'false'}"
      title="${isGen ? '由检索结果现场生成' : '字段表经人工校对'}">${esc(p.name)}${isGen ? '<span class="gen-dot">自动</span>' : ''}</button>`;

  $('packSwitch').innerHTML =
    builtin.map((p) => btn(p, false)).join('')
    + (generated.length
      ? `<span class="pack-sep">现场生成</span>${generated.map((p) => btn(p, true)).join('')}`
      : '');
}

function renderMockPage() {
  const m = pack.mockPage;
  $('qTitle').textContent = m.questionTitle;
  $('qMeta').textContent = m.questionMeta;
  $('qBody').textContent = m.questionBody;

  // 生成包必须明示来源与抽取方式，不能让人以为是人工整理的
  const banner = $('genBanner');
  if (pack._meta) {
    const t = pack._meta.timing || {};
    banner.hidden = false;
    banner.innerHTML = `
      <strong>这个检查器是现场生成的</strong>
      输入「${esc(pack.question)}」后检索 ${pack._meta.cardCount} 条回答，
      反推出 ${pack._meta.fieldCount} 个判定条件，耗时 ${t.totalMs ?? '—'}ms。
      <span class="gen-note">${esc(pack._meta.note || '')}</span>`;
  } else {
    banner.hidden = true;
  }
  $('drawerTitle').textContent = '这条回答适合你吗';

  // 页脚措辞必须跟着包类型走：
  // 对现场生成的包说"经人工校对"是假话，实测时发现过这个问题。
  const foot = $('footNote');
  if (foot) {
    foot.textContent = pack._meta
      ? '材料来自知乎公开内容，均附原文链接；前提由规则自动抽取，未经人工校对。本工具只做前提核对，不替你做决定。'
      : '材料来自知乎公开内容，均附原文链接；抽取结果经人工校对。本工具只做前提核对，不替你做决定。';
  }

  // 挑两条主张相反的卡片作为答案流
  const shown = pickContrastPair();
  $('answerList').innerHTML = shown.map((c) => `
    <article class="zh-answer">
      <div class="zh-a-author">
        <div class="zh-avatar">${esc((c.source.author || '知').slice(0, 1).toUpperCase())}</div>
        <div>
   <div class="zh-a-name">@${esc(c.source.author || '匿名用户')}</div>
   <div class="zh-a-bio">${esc(c.authorSelfStated || '知乎用户')}</div>
 </div>
      </div>
      <div class="zh-a-text">${esc(cut(c.evidence[0]?.text ?? c.claim, 190))}<span class="fold"> 　阅读全文 ▾</span></div>
      <div class="zh-a-foot">
        <span>赞同</span><span>评论</span><span>收藏</span>
      </div>
      <button class="adapt-entry" type="button" data-entry="${c.id}">
        <span class="ae-mark">◑</span>
        <span class="ae-main">这条回答适合你吗？它依赖 ${c.preconditions.length || '若干'} 个前提</span>
        <span class="ae-sub">核对 →</span>
      </button>
    </article>
  `).join('');
}

/** 找一对主张相反的卡片：优先 tradeoffAxis 不同、且样本类型不同 */
function pickContrastPair() {
  const withAxis = cards.filter((c) => c.tradeoffAxis && c.evidence.length);
  for (const a of withAxis) {
    const b = withAxis.find((x) => x.tradeoffAxis !== a.tradeoffAxis && x.sampleKind !== a.sampleKind);
    if (b) return [a, b];
  }
  return cards.slice(0, 2);
}

// ══ ① 概览 ═══════════════════════════════════════════════════
function renderOverview() {
  const [a, b] = pickContrastPair();
  $('conflictPair').innerHTML = [
    { c: a, q: '有人说' },
    { c: b, q: '也有人说' },
  ].map(({ c, q }) => c ? `
    <div class="conflict-item">
      <div class="q">${q}</div>
      <div class="a">${esc(c.claim)}</div>
      <div class="who">— @${esc(c.source.author || '匿名用户')}</div>
    </div>` : '').join('');

  $('cardCount').textContent = String(cards.length);

  $('pathList').innerHTML = cards.map((c) => {
    const prem = c.preconditions.length
      ? c.preconditions.map((p) => fieldIndex[p.field]?.label || p.field).join('；')
      : '（未声明明确前提）';
    return `
      <div class="path-item">
        <div class="claim">${esc(c.claim)}</div>
        <div class="path-field">
   <div class="k">最有力依据</div>
          <div class="v">${esc(cut(c.evidence[0]?.text ?? '', 110))}</div>
        </div>
 <div class="path-field">
   <div class="k">所需前提</div>
   <div class="v">${esc(prem)}</div>
        </div>
        ${c.counterexample ? `
          <div class="path-field">
     <div class="k">最难回应的反例</div>
     <div class="v">${esc(cut(c.counterexample.text, 110))}</div>
   </div>` : ''}
        <div class="path-src">
          <a href="${esc(c.source.url)}" target="_blank" rel="noopener">${esc(c.source.title)} — @${esc(c.source.author || '匿名')}</a>
          ${c.coverage === 'summary_only' ? '<span class="coverage-tag">（基于摘要分析）</span>' : ''}
        </div>
      </div>`;
  }).join('');

  const spots = corpusBlindSpots(cards);
  const box = $('blindspot');
  box.hidden = spots.length === 0;
  box.innerHTML = spots.map((s) => `<div><strong>样本盲区</strong>　${esc(s.text)}</div>`).join('');
}

// ══ ② 追问 ═══════════════════════════════════════════════════
function probeItemHTML(f) {
  const tag = KIND_LABEL[f.kind] || '背景';
  const head = `
    <div class="q-row">
      <span class="q-text">${esc(f.question)}</span>
      <span class="kind-tag ${f.kind}">${esc(tag)}</span>
    </div>
    ${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}`;

  if (f.input === 'number') {
    return `<div class="probe-item" data-field="${f.key}">${head}
      <div class="num-input">
        <input type="number" min="0" max="999" data-num="${f.key}"
          placeholder="不填即待核实" aria-label="${esc(f.label)}" />
 <span>${esc(f.unit || '')}</span>
      </div></div>`;
  }

  return `<div class="probe-item" data-field="${f.key}" data-kind="${f.kind}">${head}
    <div class="opts" role="group" aria-label="${esc(f.label)}">
      ${(f.options || []).map((o) => `
        <button class="opt" type="button" role="radio" aria-checked="false" aria-pressed="false"
   data-field="${f.key}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}
      <button class="opt opt-skip" type="button" aria-pressed="true"
        data-field="${f.key}" data-value="">不确定，跳过</button>
    </div></div>`;
}

function renderProbe() {
  // 仅展示字段不进入追问：它们不参与判定，问了也不会影响结果
  const askable = pack.fields.filter((f) => f.kind !== DISPLAY_ONLY);
  const core = pack.coreFields.map((k) => askable.find((f) => f.key === k)).filter(Boolean);
  const extra = askable.filter((f) => !pack.coreFields.includes(f.key));

  $('probeForm').innerHTML = core.map(probeItemHTML).join('')
    + (extra.length ? `
      <details class="more-probe">
        <summary>还有 ${extra.length} 个补充条件（可选，不答按"待核实"处理）</summary>
        <div class="more-body">${extra.map(probeItemHTML).join('')}</div>
      </details>` : '');
}

// ══ ③ 卡片 ═══════════════════════════════════════════════════
function renderCards() {
  cache = buildCache(cards, profile, fieldIndex);

  $('legend').innerHTML = Object.values(STATUS).map((s) => {
    const m = { partial: ['--ok-soft', '--ok'], conflict: ['--conflict-soft', '--conflict'],
      insufficient: ['--warn-soft', '--warn'] }[s];
    return `<span style="background:var(${m[0]});color:var(${m[1]})">${STATUS_LABEL[s]}</span>`;
  }).join('');

  const order = { conflict: 0, partial: 1, insufficient: 2 };
  const sorted = [...cards].sort((a, b) => order[status(a, profile)] - order[status(b, profile)]);
  $('cardList').innerHTML = sorted.map((c) => cardHTML(renderCard(c, profile, fieldIndex))).join('');
}

function chip(x, bad) {
  return `<span class="chip${bad ? ' bad' : ''}">${esc(x.label || x.text)}<span class="kl">${esc(x.kindLabel || '')}</span></span>`;
}

function cardHTML(r) {
  const p = [`
    <div class="card" data-status="${r.status}" data-id="${r.id}">
      <div class="card-top">
        <div class="card-claim">${esc(r.claim)}</div>
 <span class="status-pill" data-s="${r.status}">${r.statusLabel}</span>
      </div>
      <div class="card-headline">${esc(r.headline)}</div>`];

  if (r.satisfied.length) {
    p.push(`<div class="card-field"><div class="k">可以借鉴的部分</div>
      <div class="v">${r.satisfied.map((x) => chip(x, false)).join('')}</div></div>`);
  }
  if (r.conflicted.length) {
    p.push(`<div class="card-field"><div class="k">与你冲突的前提</div>
      <div class="v">${r.conflicted.map((x) => `<span class="chip bad">${esc(x.text)}</span>`).join('')}</div></div>`);
  }
  if (r.unknown.length) {
    p.push(`<div class="card-field"><div class="k">尚待核实</div>
      <div class="v">${r.unknown.map((x) => chip(x, false)).join('')}</div></div>`);
  }
  if (r.unmappedPreconditions?.length) {
    p.push(`<div class="card-field"><div class="k">无法核对的前提</div>
      ${r.unmappedPreconditions.map((u) => `<div class="quote">${esc(u)}</div>`).join('')}</div>`);
  }

  p.push(`<div class="card-field"><div class="k">原文依据</div>
    ${r.evidence.map((e) => `<div class="quote">${esc(e)}</div>`).join('')}</div>`);

  if (r.costs.length) {
    p.push(`<div class="card-field"><div class="k">选择它的代价</div>
      <div class="v">${r.costs.map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div></div>`);
  }
  if (r.factualClaims.length) {
    const label = { valid: '仍然有效', stale: '可能已失效，建议核对', unverified: '存疑待核' };
    p.push(`<div class="card-field"><div class="k">关键事实核查</div>
      <div class="v">${r.factualClaims.map((f) =>
 `<div>${esc(f.text)}<span class="claim-status ${f.status}">${label[f.status]}</span></div>`).join('')}</div></div>`);
  }
  if (r.counterexampleVisible && r.counterexampleText) {
    p.push(`<div class="counter">
      <div class="k">${r.counterexampleUrgent
        ? '最强反例 · 这条越适合你，越需要看它'
        : '最强反例 · 判断尚未完成，先看看反面'}</div>
      <div>${esc(r.counterexampleText)}</div></div>`);
  }
  if (r.authorSelfStated) {
    p.push(`<div class="card-field" style="margin-top:11px">
      <div class="v" style="font-size:12px;color:var(--muted)">${esc(r.authorSelfStated)}</div></div>`);
  }

  p.push(`<div class="path-src">
    <a href="${esc(r.source.url)}" target="_blank" rel="noopener">原文：${esc(r.source.title)}</a>
    ${r.coverage === 'summary_only' ? '<span class="coverage-tag">（基于摘要分析）</span>' : ''}
  </div></div>`);
  return p.join('');
}

// ══ ④ 条件切换 ═══════════════════════════════════════════════
function renderSwitch() {
  prevProfile = { ...profile };
  $('switchButtons').innerHTML = (pack.switches || []).map((s, i) => `
    <button class="switch-btn" type="button" aria-pressed="false" data-idx="${i}">${esc(s.label)}</button>
  `).join('');
  $('ignoredNote').hidden = true;
  applySwitch(prevProfile, prevProfile);
}

function applySwitch(from, to) {
  const cls = classifyChanges(cards, from, to, fieldIndex);
  const diffs = diffProfile(cards, from, to, fieldIndex, cache);
  const touched = diffs.filter((d) => d.touched);
  const untouched = diffs.filter((d) => !d.touched);

  const sum = $('changeSummary');
  sum.hidden = false;
  if (touched.length === 0) {
    sum.innerHTML = `
      <div class="change-block">
        <div class="k">判断结果</div>
        <div class="v"><b>没有任何一张卡片改判。</b>你提供的信息不属于任何一条建议的成立前提，所以它没有进入判断。</div>
      </div>
      <div class="change-block">
        <div class="k">这意味着什么</div>
 <div class="v">这个工具不会因为你多说了一句话就顺着你改结论。</div>
      </div>`;
  } else {
    const first = (arr, fn, empty) => (arr.length ? fn(arr) : empty);
    sum.innerHTML = `
      <div class="change-block">
        <div class="k">失去依据（${cls.lostBasis.length}）</div>
        <div class="v">${first(cls.lostBasis,
          (a) => a.map((d) => `<b>${esc(cut(d.card.claim, 30))}</b>`).join('<br>'), '暂无')}</div>
      </div>
      <div class="change-block">
        <div class="k">成本仍然存在（${cls.costRemains.length}）</div>
 <div class="v">${first(cls.costRemains,
          (a) => `这些建议的前提没变，代价也照旧：${esc(a[0].card.costs[0] ?? '')}`, '暂无')}</div>
      </div>
      <div class="change-block">
        <div class="k">取舍更重要（${cls.tradeoffSharper.length}）</div>
        <div class="v">${cls.tradeoffSharper.length
   ? '两个相反方向的建议同时成立，需要你自己排序' : '暂无'}</div>
      </div>
      <div class="change-block">
        <div class="k">仍不确定（${cls.stillUncertain.length}）</div>
 <div class="v">还有 ${cls.stillUncertain.length} 条卡片的判断依赖尚未核实的事实</div>
      </div>`;
  }

  const flipped = touched.filter((d) => d.status !== d.statusNext);
  const same = touched.filter((d) => d.status === d.statusNext);

  const note = touched.length
    ? `<p class="diff-note">这是一次<b>试算</b>，不会改掉你前面的回答。
 ${flipped.length} 条判断发生变化，${same.length} 条前提翻转但结论未变，
        其余 ${untouched.length} 条<b>完全没有被重新计算</b>。</p>`
    : `<p class="diff-note">全部 ${untouched.length} 条保持不变，没有一张卡片进入重算流程。</p>`;

  const item = (d) => {
    const ex = explainChange(d, fieldIndex);
    const eq = d.status === d.statusNext;
    return `
      <div class="diff-item">
        <div class="diff-head">
          <span class="claim">${esc(d.card.claim)}</span>
          <span class="transition">
     <span class="status-pill" data-s="${d.status}">${STATUS_LABEL[d.status]}</span>
     <span class="arrow">${eq ? '＝' : '→'}</span>
            <span class="status-pill" data-s="${d.statusNext}">${STATUS_LABEL[d.statusNext]}</span>
          </span>
 </div>
        <div class="explain-line">${esc(ex.detail)}${eq ? '；但该卡片还有其他前提支撑，结论维持原状' : ''}
   <span class="reason">${esc(ex.reasoning)}</span></div>
      </div>`;
  };

  $('diffCards').innerHTML = note
    + flipped.map(item).join('') + same.map(item).join('')
    + untouched.slice(0, 4).map((d) => `
      <div class="diff-item untouched">
 <div class="diff-head"><span class="claim">${esc(d.card.claim)}</span>
   <span class="untouched-tag">未进入重算</span></div>
      </div>`).join('')
    + (untouched.length > 4
      ? `<p class="diff-note">另有 ${untouched.length - 4} 条同样未进入重算。</p>` : '');
}

// ══ ⑤ 下一步 ═════════════════════════════════════════════════
function renderNext() {
  // 两种 nextTasks 形态要都支持：
  //   手写包用 match(profile) 函数，表达力强；
  //   生成包是 JSON，只能用 matchField 字段（JSON 里放不了函数）。
  const hit = (t) => {
    if (typeof t.match === 'function') return t.match(profile);
    if (t.matchField === null || t.matchField === undefined) return true;
    return profile[t.matchField] !== undefined;
  };
  const task = pack.nextTasks.find(hit) || pack.nextTasks[pack.nextTasks.length - 1];
  $('nextTask').innerHTML = `
    <div class="task-title">${esc(task.title)}</div>
    <div class="task-body">${esc(task.body)}</div>
    <ul>${task.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`;

  const unverified = cards.flatMap((c) => c.factualClaims.filter((f) => f.status === 'unverified'));
  $('caveat').innerHTML = `<b>需要说明的是：</b>${esc(pack.caveat)}决定权始终在你手上。`
    + (unverified.length
      ? `<br><br>当前还有 ${unverified.length} 条关键事实未经核实，界面上标为「存疑待核」。` : '');
}

// ══ 导航 ═════════════════════════════════════════════════════
function renderSteps() {
  $('steps').innerHTML = STEPS.map((s) => `
    <button class="step" type="button" data-step="${s.id}"
      aria-current="${s.id === stage ? 'true' : 'false'}"
      data-done="${reached.has(s.id) && s.id !== stage ? '1' : '0'}"
      ${reached.has(s.id) ? '' : 'disabled'}>${s.label}</button>
  `).join('');
}

function show(next) {
  stage = next;
  reached.add(next);
  STEPS.forEach((s) => {
    const el = $(`stage-${s.id}`);
    if (el) el.hidden = s.id !== next;
  });
  renderSteps();
  const body = document.querySelector('.drawer-body');
  if (body) body.scrollTo({ top: 0, behavior: 'smooth' });
}

function goto(next) {
  if (next === 'cards') renderCards();
  if (next === 'switch') renderSwitch();
  if (next === 'next') renderNext();
  show(next);
}

function openDrawer() {
  lastFocus = document.activeElement;
  const d = $('drawer');
  $('drawerMask').hidden = false;
  d.hidden = false;
  // 入场动画用一次性 class 触发；元素从 display:none 恢复时
  // 直接依赖 animation 会卡在起始帧，必须重新挂载 class。
  d.classList.remove('is-entering');
  void d.offsetWidth;     // 强制回流，让动画重新开始
  d.classList.add('is-entering');
  // 动画是纯装饰：播完立即摘掉 class，让元素回到基础规则的终态。
  // 某些环境（无头浏览器、省电模式）动画时钟不推进，
  // 不兜底就会永远停在起始位移上，导致抽屉偏移、右侧溢出。
  const drop = () => d.classList.remove('is-entering');
  d.addEventListener('animationend', drop, { once: true });
  setTimeout(drop, 400);
  document.body.style.overflow = 'hidden';
  $('closeDrawer').focus();
}

function closeDrawer() {
  $('drawerMask').hidden = true;
  $('drawer').classList.remove('is-entering');
  $('drawer').hidden = true;
  document.body.style.overflow = '';
  if (lastFocus && lastFocus.isConnected) lastFocus.focus();
}

// ══ 事件（全部用委托，绑定一次） ═══════════════════════════════
function bindGlobal() {
  // 领域包切换
  $('packSwitch').addEventListener('click', async (e) => {
    const btn = e.target.closest('.pack-btn');
    if (!btn || btn.dataset.pack === pack?.id) return;
    await loadPack(btn.dataset.pack);
  });

  // 答案页入口条
  $('answerList').addEventListener('click', (e) => {
    if (!e.target.closest('.adapt-entry')) return;
    openDrawer();
  });

  $('drawerMask').addEventListener('click', closeDrawer);
  $('closeDrawer').addEventListener('click', closeDrawer);
  $('closeDrawer2').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer();
  });

  // 步骤导航：只能回到已到达的步骤
  $('steps').addEventListener('click', (e) => {
    const b = e.target.closest('.step');
    if (!b || b.disabled) return;
    goto(b.dataset.step);
  });

  $('toProbe').addEventListener('click', () => goto('probe'));
  $('toCards').addEventListener('click', () => goto('cards'));
  $('toSwitch').addEventListener('click', () => goto('switch'));
  $('toNext').addEventListener('click', () => goto('next'));

  const restart = () => { resetSession(); renderProbe(); };
  $('restartBtn').addEventListener('click', restart);
  $('restartBtn2').addEventListener('click', restart);

  // 追问表单
  const form = $('probeForm');
  form.addEventListener('click', (e) => {
    const btn = e.target.closest('.opt');
    if (!btn) return;
    const f = btn.dataset.field;
    form.querySelectorAll(`.opt[data-field="${f}"]`).forEach((b) => {
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-checked', 'false');
    });
    btn.setAttribute('aria-pressed', 'true');
    btn.setAttribute('aria-checked', 'true');
    if (btn.dataset.value === '') delete profile[f];
    else profile[f] = btn.dataset.value;
  });
  form.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-num]');
    if (!inp) return;
    const k = inp.dataset.num;
    if (inp.value === '') delete profile[k];
    else profile[k] = Number(inp.value);
  });

  // 条件切换
  $('switchButtons').addEventListener('click', (e) => {
    const btn = e.target.closest('.switch-btn');
    if (!btn) return;
    $('switchButtons').querySelectorAll('.switch-btn')
      .forEach((b) => b.setAttribute('aria-pressed', 'false'));
    btn.setAttribute('aria-pressed', 'true');
    applySwitch(prevProfile, { ...prevProfile, ...pack.switches[Number(btn.dataset.idx)].patch });
  });

  const submitIrrelevant = () => {
    const v = $('irrelevantInput').value.trim();
    if (!v) return;
    // 关键：这段文字根本不写进 profile。
    // "不改判"不是模型自觉，而是这里没有写入路径。
    const ignored = explainIgnored(v, cards, fieldIndex);
    const note = $('ignoredNote');
    note.hidden = false;
    note.innerHTML = ignored
      ? `「${esc(v)}」<br>${esc(ignored.note)}`
      : `「${esc(v)}」提到了某个已有前提字段，请改用上方的条件按钮。`;

    $('switchButtons').querySelectorAll('.switch-btn')
      .forEach((b) => b.setAttribute('aria-pressed', 'false'));
    applySwitch(prevProfile, prevProfile);
  };
  $('irrelevantBtn').addEventListener('click', submitIrrelevant);
  $('irrelevantInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitIrrelevant(); }
  });
}

boot();
