import {freshDemoClues} from './reader-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import snapshot from '../catalog.json' with {type:'json'};
import {CATALOG,CATALOG_TOTAL} from '../catalog.mjs';
import {assess} from '../engine.mjs';
import {readRoute,questionsForTopic,TOPICS} from '../navigation.mjs';

test('广场实际条目达到下限；每个来源和题内编号唯一，摘要为对应接口字段',()=>{
  assert.ok(CATALOG.length >= 14);
  assert.equal(readRoute('').type,'square');
  assert.equal(readRoute('#invalid').type,'square');
  const answerIds=new Set(), questionIds=new Set();
  for(const q of CATALOG){
    assert.ok(!questionIds.has(q.id));questionIds.add(q.id);
    assert.ok(q.answers.length>=14);assert.equal(q.kind,'platform');
    assert.ok(questionsForTopic(TOPICS.find(t=>t.name===q.label)).includes(q));
    const source=snapshot.questions.find(record=>record.id===q.id);
    assert.equal(source.title,q.title);
    assert.equal(new Set(q.answers.map(a=>a.summary)).size,q.answers.length);
    q.answers.forEach((a,i)=>{
      assert.equal(a.summary,source.answers[i].summary);
      assert.equal(a.url,`https://www.zhihu.com/question/${q.id}/answer/${a.id}`);
      assert.ok(!answerIds.has(a.id));answerIds.add(a.id);
      const found=readRoute(`#q/${q.id}/a/${a.id}`);
      assert.equal(found.answerId,a.id);
      if (a.rules.length) for(const proof of a.quote.split(' / ')) assert.ok(a.summary.includes(proof));
      assert.equal(assess(a,{}).verdict,'unknown');
    });
  }
  assert.equal(CATALOG_TOTAL,answerIds.size);
});

test('改动一条相关线索会改变真实回答的推荐结果',()=>{
  const topic=CATALOG.find(q=>q.id==='2047993016112174454');
  const answer=topic.answers.find(a=>a.summary.includes('边上班边备考'));
  const before=freshDemoClues();
  assert.equal(assess(answer,before).verdict,'similar');
  assert.equal(assess(answer,{...before,study_time:{value:'fulltime',allowed:true}}).verdict,'different');
  assert.equal(assess(answer,{...before,study_time:{value:'fulltime',allowed:false}}).verdict,'unknown');
});