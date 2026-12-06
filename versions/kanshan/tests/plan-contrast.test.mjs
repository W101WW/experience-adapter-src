import {freshDemoClues} from './reader-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {FIELDS, assess, checkedClues} from '../engine.mjs';
import {readPlan, planSignals, resolvePlan} from '../plan.mjs';
import {fieldsForQuestion} from '../profile.mjs';
import {findContrasts} from '../contrasts.mjs';
import {CATALOG} from '../catalog.mjs';

const study = CATALOG.find(q=>q.id==='2010399492957024968');
const travel = CATALOG.find(q=>q.id==='1961591733495273297');
const withPlan = (text, skipped=[]) => ({...freshDemoClues(), customPlan:{text,skipped}});
const matches = records => study.answers.filter(a=>assess(a,records).verdict==='similar').map(a=>a.number);

test('同题替换、清空或停用自定义条件后，推荐跟随有效线索', () => {
  assert.deepEqual(matches(freshDemoClues()), []);
  assert.deepEqual(matches(withPlan('我的计划是能独立安排复习。')), ['03']);
  assert.deepEqual(matches(withPlan('我准备考国网，需要有人督促。')), ['12']);
  assert.deepEqual(matches(withPlan('需要外部督促',['study_independence:structured'])), []);
  assert.deepEqual(matches(withPlan('')), []);
  assert.deepEqual(matches(withPlan('我明年五月参加考试。')), []);
  const override = withPlan('可以全职准备');
  assert.equal(checkedClues(override).study_time, 'fulltime');
  assert.equal(override.study_time.value, 'evening');
  assert.equal(checkedClues({...override,customPlan:undefined}).study_time, 'evening');
});

test('保留原文，只解析当前表单支持且明确的条件', () => {
  const p = '我打算独自旅行，喜欢自由行。';
  assert.equal(readPlan(withPlan(p)).text, p);
  assert.deepEqual(planSignals(p,FIELDS).map(s=>s.token), ['travel_party:solo','travel_style:independent']);
  assert.equal(fieldsForQuestion(study).some(f=>f.key==='travel_party'), false);
  assert.equal(fieldsForQuestion(travel).some(f=>f.key==='travel_party'), true);
  assert.deepEqual(planSignals('我能独立安排复习，也需要外部督促。',FIELDS), []);
  for (const text of ['朋友说需要有人督促。','我不需要有人督促。','如果准备国网，我需要有人督促。','我能独立安排复习吗？','“我能独立安排复习。”']) {
    assert.deepEqual(planSignals(text,FIELDS), [], text);
  }
});

test('对照的两条经历与感受均能逐字回到各自的同题原文', () => {
  const pairs = findContrasts(travel,freshDemoClues());
  assert.deepEqual(pairs[0].entries.map(side=>side.answer.number), ['05','07']);
  assert.equal(pairs[0].personal,true);
  assert.equal(findContrasts(travel,withPlan('我打算和家人一起旅行。'))[0].personal,false);
  for (const q of CATALOG) for (const pair of findContrasts(q)) {
    assert.notEqual(pair.entries[0].answer.id, pair.entries[1].answer.id);
    for (const entry of pair.entries) {
      assert.ok(q.answers.includes(entry.answer));
      assert.ok(entry.answer.summary.includes(entry.context));
      assert.ok(entry.answer.summary.includes(entry.feeling));
    }
  }
  assert.deepEqual(findContrasts(study),[]);
});

test('不会把无共同经历、同一作者、同向或缺少原话的回答当作对照', () => {
  const positive = {id:'x',name:'甲',summary:'我上次独自旅行。我觉得独自旅行很自在。'};
  const negative = {id:'y',name:'乙',summary:'我上次独自旅行。我感觉独自旅行很孤独。'};
  const pair = b => findContrasts({kind:'live',answers:[positive,b]});
  assert.equal(pair(negative).length,1);
  for (const b of [{...negative,id:'x'},{...negative,name:'甲'},{...negative,summary:positive.summary},
    {...negative,summary:'我感觉独自旅行很孤独。'},{...negative,summary:'我上次独自旅行。'},
    {...negative,summary:'她说：“我上次独自旅行。我感觉独自旅行很孤独。”'},
    {...negative,summary:negative.summary+'我觉得独自旅行很自在。'}]) assert.deepEqual(pair(b),[]);
});