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

test('desktop image headers stay out of the bubble but survive editing', () => {
  const prefix = '\n# Files mentioned by the user:\n\n## a.jpg: D:/a.jpg\nImage attachment: true\n\n## My request:\n';
  const image = {type:'localImage',path:'D:/a.jpg'};
  const parts = messageParts({id:'u',content:[{type:'text',text:prefix+'hello'},image]});
  assert.equal(parts.text,'hello');
  assert.equal(parts.images[0].src,'/api/message-images/u/1');
  assert.equal(parts.input('edited')[1].text,prefix+'edited');
  assert.deepEqual(parts.fileLabels,[]);
});

test('uploaded images and inline data can be previewed without loading remote URLs', () => {
  const id='a'.repeat(24);
  const parts=messageParts({content:[{type:'localImage',path:'D:/uploads/'+id+'/a b.jpg'},
    {type:'image',url:'data:image/png;base64,AAAA'}, {type:'image',url:'https://example.com'}]});
  assert.deepEqual(parts.images.map(i=>i.src),['/api/uploads/'+id+'/a%20b.jpg','data:image/png;base64,AAAA','']);
});
