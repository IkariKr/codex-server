import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureTurn, upsertTurnItem, appendItemDelta } from './src/timeline.ts';

const first = { id: 'first', status: 'completed', items: [] };
const second = { id: 'second', status: 'inProgress', items: [] };

test('second turn remains visible without turn/started or with late acknowledgement', () => {
  const live = upsertTurnItem([first], second.id, { id: 'u', type: 'userMessage' });
  const turns = ensureTurn(live, second.id, second);
  assert.equal(turns.length, 2);
  assert.equal(turns[0], first);
  assert.equal(turns[1].items[0].id, 'u');
  assert.equal(ensureTurn(turns, second.id), turns);
});

test('early delta creates a turn and completion replaces the partial message', () => {
  const live = appendItemDelta([first], second.id, 'a', 'text', 'hel', 'agentMessage');
  assert.equal(live[1].items[0].text, 'hel');
  const answer = { id: 'a', type: 'agentMessage', text: 'hello' };
  const turns = upsertTurnItem(live, second.id, answer);
  assert.deepEqual(turns[1].items, [answer]);
});

test('local echo survives old identical text and disappears on new server echo', async () => {
  const { remainingDrafts } = await import('./src/timeline.ts');
  const item = { type: 'userMessage', id: 'local', content: [{ type: 'text', text: 'hi' }] };
  const draft = { threadId: 't', turnId: second.id, item, known: new Set(['old']) };
  const turn = { ...second, items: [{ ...item, id: 'old' }] };
  assert.deepEqual(remainingDrafts([draft], { t: [turn] }), [draft]);
  turn.items.push({ ...item, id: 'new' });
  assert.deepEqual(remainingDrafts([draft], { other: [turn] }), [draft]);
  assert.deepEqual(remainingDrafts([draft], { t: [turn] }), []);
});
