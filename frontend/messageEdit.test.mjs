import test from 'node:test';
import assert from 'node:assert/strict';
import { messageParts, assertHistory } from './src/messageEdit.ts';

test('copy plain text and retain images and file references exactly once', () => {
  const image = {type:'localImage',path:'C:/test/a.png'};
  const files = '[attached file: C:/test/a.txt]\n[attached file: C:/test/b.txt]';
  const parts = messageParts({content:[image,{type:'text',text:'中文\n**hello**\n'+files}]});
  assert.equal(parts.text,'中文\n**hello**');
  assert.deepEqual(parts.labels,['a.png','a.txt','b.txt']);
  assert.deepEqual(parts.input('new'),[image,{type:'text',text:'new\n'+files,text_elements:[]}]);
  assert.equal(messageParts({content:[image]}).text,'');
});

test('reject active, replaced, appended or missing history', () => {
  const a = {id:'t',status:'completed',items:[]};
  assertHistory([a],[a]);
  for (const history of [undefined, [], [a,a], [{...a,id:'other'}], [{...a,status:'inProgress'}],
    [{...a,items:[{type:'userMessage',id:'u'}]}]]) {
    assert.throws(()=>assertHistory([a],history));
  }
});
