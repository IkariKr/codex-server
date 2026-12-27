import test from 'node:test';
import assert from 'node:assert/strict';
import { collaboration, completedPlan, mergeFinalItems } from './src/planMode.ts';

const item = { id: 'p', type: 'plan', text: '# Plan' };
const turn = { id: 'r', status: 'completed', items: [item] };
test('only the tracked latest successful turn with a formal plan qualifies', () => {
  assert.equal(completedPlan([turn], 'r'), item.text);
  assert.equal(completedPlan([turn]), '');
  assert.equal(completedPlan([turn, {...turn, id: 'other'}], 'r'), '');
  for (const status of ['failed', 'interrupted', 'inProgress'])
    assert.equal(completedPlan([{...turn, status}], 'r'), '');
  for (const part of [{...item, type:'agentMessage'}, {...item, text:' '}])
    assert.equal(completedPlan([{...turn, items:[part]}], 'r'), '');
});
test('prefer completed plan without dropping live items or duplicating deltas', () => {
  const user = {id:'u', type:'userMessage'};
  assert.deepEqual(mergeFinalItems([user,{...item,text:'#'}],[item]),[user,item]);
  assert.deepEqual(mergeFinalItems([user],[item]),[user,item]);
  assert.deepEqual(mergeFinalItems([user,item],[]),[user,item]);
});
test('implementation explicitly resets collaboration mode while retaining model and effort', () => {
  assert.deepEqual(collaboration('default','test','low'),{mode:'default',settings:{model:'test',reasoning_effort:'low',developer_instructions:null}});
});

test('implementation is a local question scoped to the completed turn', async () => {
  const { planRequest, implementOption } = await import('./src/planMode.ts');
  const request = planRequest('thread', 'turn', '# Plan');
  assert.equal(request.id, 'implement-plan:turn');
  assert.equal(request.params.threadId, 'thread');
  assert.equal(request.params.planContent, '# Plan');
  assert.equal(request.params.questions[0].options[0].label, implementOption);
  assert.equal(request.params.questions[0].options.length, 2);
});

test('Plan waits for explicit answers and rejects premature proposals after reload', () => {
  const question = {type:'agentMessage', delivery:'async', questions:[{title:'Which project?'}]}
  const reply = {type:'userMessage'}
  const resolve = (...items) => completedPlan([{...turn, items}], 'r')
  assert.equal(resolve(question,item), '')
  assert.equal(resolve(question,item,reply), '')
  assert.equal(resolve(question,reply,item), item.text)
  assert.equal(resolve(question,reply,question,item), '')
  assert.equal(collaboration('plan','test','high').settings.developer_instructions, null)
})
