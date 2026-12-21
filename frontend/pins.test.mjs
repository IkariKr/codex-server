import test from 'node:test';
import assert from 'node:assert/strict';
import { readPins, changePin, pinnedSection } from './src/pins.ts';

const pinned = id => ({id,section:{id:pinnedSection}});
test('read native pins in server order across pages, ignoring unrelated rows', async () => {
  const client = {async rpc(method, args) {
    assert.equal(method, 'thread/list');
    assert.equal(args.sortKey,'section_position');
    assert.equal(args.sectionId,pinnedSection);
    assert.equal(args.archived,false);
    return args.cursor ? {data:[pinned('b'),pinned('c')]} :
      {data:[pinned('a'),{id:'other',section:null},pinned('b')],nextCursor:'next'};
  }};
  assert.deepEqual((await readPins(client)).map(t=>t.id), ['a','b','c']);
});

test('native pin inserts before first and unpin leaves section, both idempotent', async () => {
  const rows = [pinned('a')];
  const changes = [];
  const client = {async rpc(method,args) {
    if (method === 'thread/list') return {data:rows};
    if (method === 'thread/read') return {thread:rows.find(t=>t.id===args.threadId) ?? {section:null}};
    assert.equal(method,'thread/section/move');
    changes.push(args);
    if (args.sectionId) rows.unshift(pinned(args.threadId));
    else rows.shift();
  }};
  for (const pin of [true,true,false,false]) await changePin(client,'b',pin);
  assert.deepEqual(changes,[
    {threadId:'b',sectionId:pinnedSection,beforeThreadId:'a'},
    {threadId:'b',sectionId:null,beforeThreadId:null},
  ]);
});

test('never overwrite a custom section or swallow a failed write', async () => {
  for (const section of [{id:'custom'},null]) {
    let writes=0;
    const client={async rpc(method) {
      if (method==='thread/list') return {data:[]};
      if (method==='thread/read') return {thread:{section}};
      writes++;
      throw new Error('offline');
    }};
    await assert.rejects(changePin(client,'a',true));
    assert.equal(writes,section ? 0 : 1);
  }
});
