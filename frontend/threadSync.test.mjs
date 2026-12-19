import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileTurns } from './src/threadSync.ts';

const done = id => ({ id, status: 'completed', items: [{ id }] });
const a = done('a'), b = done('b'), c = done('c');

test('unchanged history only reads headers and preserves identity', async () => {
  const local = [a,b];
  assert.equal(await reconcileTurns(local, async (view, limit) => {
    assert.equal(view, 'notLoaded');
    assert.equal(limit, 8);
    return {data:[b,a]};
  }), local);
});

test('repair a running turn and a missing turn without fetching the prefix', async () => {
  const result = await reconcileTurns([a,{...b,status:'inProgress'}], async (view, limit) => {
    if (view === 'notLoaded') return {data:[c,b,a]};
    assert.equal(limit, 2);
    return {data:[c,b]};
  });
  assert.deepEqual(result, [a,b,c]);
  assert.equal(result[0], a);
});

test('rollback, missing anchor and page races request a fresh snapshot', async () => {
  assert.equal(await reconcileTurns([a,b], async () => ({data:[a]})), null);
  assert.equal(await reconcileTurns([a], async () => ({data:[c],nextCursor:'older'})), null);
  assert.equal(await reconcileTurns([a], async view => ({data:view === 'full' ? [c] : [b,a]})), null);
});

test('resume racing streamed items keeps the user message and live text', async () => {
  const { hydrateLive } = await import('./src/threadSync.ts');
  const snapshot = [{...a,items:[{id:'u'},{id:'reply',text:'old'}]}];
  const stream = [{...a,items:[{id:'reply',text:'new'}]},b];
  assert.deepEqual(hydrateLive(snapshot,stream), [{...a,items:[{id:'u'},{id:'reply',text:'new'}]},b]);
});
