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
  assert.equal(workLabel(turn), '用时 1分2秒');
  assert.equal(workLabel({ ...turn, status: 'inProgress' }, 22000), '已用时 12秒');
  assert.equal(workLabel({}), '执行过程');
});
