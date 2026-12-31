import test from 'node:test';
import assert from 'node:assert/strict';
import { findLastThread, lastDraftCwd, lastThread, rememberDraftCwd, rememberThread } from './src/startup.ts';

test('first visit, archived and visible threads need no lookup', async () => {
  const t = {id:'a'};
  const unused = () => assert.fail('unexpected lookup');
  assert.equal(await findLastThread(null,[t],[],unused),undefined);
  assert.equal(await findLastThread('a',[],[t],unused),undefined);
  assert.equal(await findLastThread('a',[t],[],unused),t);
});
test('restore beyond first page only on exact active match', async () => {
  const t = {id:'old'};
  assert.equal(await findLastThread('old',[],[],async()=>[t]),t);
  assert.equal(await findLastThread('gone',[],[],async()=>[t]),undefined);
  await assert.rejects(findLastThread('old',[],[],async()=>{throw Error('offline')}));
});
test('storage unavailable still allows startup', () => {
  assert.equal(lastThread(),null);
  rememberThread('a');
  assert.equal(lastDraftCwd(),null);
  rememberDraftCwd('/demo');
  rememberDraftCwd(null);
});
