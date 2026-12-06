import test from 'node:test';
import assert from 'node:assert/strict';
import {FIELDS} from '../engine.mjs';
import {applyClueEdits, fieldsForOverview, fieldsForQuestion, profileCandidates, withProfile} from '../profile.mjs';
import {CATALOG} from '../catalog.mjs';

const keys = list => list.map(c => c.field).sort();

test('只从本人写下的明确处境提取，不猜昵称、性别或他人', () => {
  const found = profileCandidates({
    headline:'做了三年运营，想转数据分析',
    description:'我是在职备考，平时只能下班后复习。目前租房住，和室友一起。'
  }, 'account');
  assert.deepEqual(keys(found), ['goal_type','housing','study_time']);
  for (const c of found) {
    assert.equal(c.source, 'account');
    assert.equal(c.allowed, false, '候选必须等本人确认');
    assert.match(c.origin, /^知乎账号 · /);
    assert.ok(c.proof.length > 0);
  }
});

test('引语、提问、假设和别人的情况都不算线索', () => {
  const found = profileCandidates({
    headline:'喜欢看别人怎么转行',
    description:'朋友说“我租房住”。如果我能全职备考就好了。我能独立安排复习吗？“我刚开始写作。”同事说需要有人督促。'
  }, 'paste');
  assert.deepEqual(found, []);
});

test('同一字段出现两个不同说法时不下结论', () => {
  const found = profileCandidates({description:'我租房住。我是房东。'}, 'account');
  assert.equal(found.some(c => c.field === 'housing'), false);
  assert.deepEqual(profileCandidates({description:'我租房住。'}, 'account').map(c => c.value), ['rent']);
});

test('重新导入是替换：旧资料不残留，本人改过的值优先', () => {
  const first = profileCandidates({description:'我租房住。我是在职备考。'}, 'account');
  let records = withProfile({}, first);
  assert.deepEqual(Object.keys(records).sort(), ['housing','study_time']);
  records.housing = {...records.housing, allowed:true};
  records.study_time = {...records.study_time, allowed:true};
  records.travel_party = {value:'solo', allowed:true, source:'manual', origin:'你手动填写', proof:''};

  const second = profileCandidates({description:'我是在职备考。'}, 'account');
  records = withProfile(records, second);
  assert.equal(records.housing, undefined, '简介删掉后不能留下旧事实');
  assert.equal(records.travel_party.value, 'solo', '手动填写不受影响');
  assert.equal(records.study_time.allowed, true, '同一句原话的确认可以保留');
  assert.equal(records.travel_party.allowed, true);
});

test('同一字段换了原句要重新确认', () => {
  let records = withProfile({}, profileCandidates({description:'我是在职备考。'}, 'account'));
  records.study_time.allowed = true;
  records = withProfile(records, profileCandidates({description:'在职备考，只能晚上复习。'}, 'account'));
  assert.equal(records.study_time.allowed, false);
});

test('每道题只列回答里真正出现的条件', () => {
  for (const q of CATALOG) {
    const used = new Set(q.answers.flatMap(a => a.rules.map(r => r.field)));
    const shown = fieldsForQuestion(q, FIELDS);
    assert.deepEqual(new Set(shown.map(f => f.key)), used, q.title);
    for (const f of shown) assert.ok(FIELDS.includes(f));
  }
  const study = CATALOG.find(q => q.id === '2010399492957024968');
  assert.deepEqual(fieldsForQuestion(study, FIELDS).map(f => f.key), ['study_independence']);
  assert.deepEqual(fieldsForQuestion(CATALOG[0], FIELDS).map(f => f.key), ['study_time','goal_type']);
});

test('总览只显示有值的线索，不把空字段铺满', () => {
  const records = withProfile({}, profileCandidates({description:'我租房住。'}, 'account'));
  assert.deepEqual(fieldsForOverview(records, FIELDS).map(f => f.key), ['housing']);
  assert.deepEqual(fieldsForOverview({}, FIELDS), []);
});

test('应用时丢掉非法值，保留自定义计划和被跳过的条件', () => {
  const clean = applyClueEdits({
    housing:{value:'rent', allowed:true},
    travel_party:{value:'__proto__', allowed:true},
    customPlan:{text:'我需要有人督促。', skipped:[]}
  }, FIELDS);
  assert.deepEqual(Object.keys(clean).sort(), ['customPlan','housing']);
  assert.equal(clean.housing.allowed, true);
  assert.equal(clean.customPlan.text, '我需要有人督促。');
});

test('示例资料走同一套解析，但来源始终标成示例', () => {
  const sample = profileCandidates({
    headline:'做了三年运营，想转数据分析',
    description:'我是在职备考，平时只能下班后复习。目前租房住，和室友合住。我喜欢一个人旅行，习惯自由行。我刚开始写作。'
  }, 'sample');
  assert.deepEqual(keys(sample), ['goal_type','household','housing','study_time','travel_party','travel_style','writing_stage']);
  for (const c of sample) {
    assert.equal(c.source, 'sample');
    assert.match(c.origin, /^示例资料 · /);
  }
  assert.throws(() => profileCandidates({description:'我租房住。'}, 'unknown'), /未知资料来源/);
});

test('换成本人资料时，示例资料不会残留', () => {
  let records = withProfile({}, profileCandidates({description:'我租房住。我喜欢一个人旅行。'}, 'sample'));
  assert.deepEqual(Object.keys(records).sort(), ['housing','travel_party']);
  records = withProfile(records, profileCandidates({description:'我是在职备考。'}, 'paste'));
  assert.deepEqual(Object.keys(records), ['study_time']);
});
