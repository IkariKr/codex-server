import test from 'node:test';
import assert from 'node:assert/strict';
import { workItems, workLabel } from './src/workSummary.ts';

test('group calls and completed progress while keeping questions and replies visible', () => {
  const items = [{ type: 'userMessage' }, { type: 'agentMessage', phase: 'commentary' },
    { type: 'commandExecution' }, { type: 'mcpToolCall' },
    { type: 'agentMessage', delivery: 'async', phase: 'commentary' },
    { type: 'agentMessage', phase: 'final_answer' }];
  assert.deepEqual(workItems({ items, status: 'completed' }), items.slice(1, 4));
  assert.deepEqual(workItems({ items, status: 'inProgress' }), items.slice(2, 4));
  assert.deepEqual(workItems({ items: items.slice(0, 2) }), []);
});

test('use server duration, timestamp fallback, live elapsed or no estimate', () => {
  const turn = { startedAt: 10, completedAt: 72, status: 'completed' };
  assert.equal(workLabel({ ...turn, durationMs: 39400 }), '用时 39秒');
  assert.equal(workLabel(turn), '用时 1分钟 2秒');
  assert.equal(workLabel({ ...turn, status: 'inProgress' }, 22000), '已用时 12秒');
  assert.equal(workLabel({}), '执行过程');
});

test('missing start uses first observed event and late start corrects the clock', async () => {
  const { ensureTurn } = await import('./src/timeline.ts');
  const live = ensureTurn([], 't');
  assert.equal(workLabel(live[0], live[0].observedAtMs + 3000), '已用时 3秒');
  const [turn] = ensureTurn(live, 't', {startedAt: 100, status: 'inProgress'});
  assert.equal(workLabel(turn, 597000), '已用时 8分钟 17秒');
  assert.equal(workLabel(turn, 99000), '已用时 0秒');
  assert.equal(workLabel({...turn, status:'completed', durationMs:39500}, 650000), '用时 39秒');
});
