import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeThreads, refreshThreads } from './src/threadList.ts';

const old = { id: 'a', name: '你好', updatedAt: 1 };
const latest = { ...old, updatedAt: 3 };
const other = { ...old, id: 'b' };

test('edited snapshots share one row while identical titles with distinct IDs remain', () => {
  assert.deepEqual(mergeThreads([], [latest, latest, other, old]), [latest, other]);
  assert.deepEqual(mergeThreads([], [old, other, latest]), [latest, other]);
});

test('deduplicate across and within pages without replacing live state on a tie', () => {
  const live = { ...latest, status: { type: 'active' } };
  const page = [old, latest, other, other];
  const result = mergeThreads([live], page);
  assert.deepEqual(result, [live, other]);
  assert.deepEqual(mergeThreads(result, page), result);
});

test('newest activity leads each project independently of manual project order', async () => {
  const { sortProjects, moveProject } = await import('./src/threadList.ts');
  const groups = new Map([['A',[old,{...latest,id:'new'}]],['B',[other]]]);
  const order = moveProject([], ['A','B'], 'A','B');
  assert.deepEqual(order,['B','A']);
  assert.equal(sortProjects(groups,order)[1][1][0].id,'new');
  assert.equal(sortProjects(groups,[])[0][0],'A');
  assert.deepEqual(moveProject(['B','A'], ['B','A','C'], 'C','B'),['C','B','A']);
});
const {projectGroups,otherThreads} = await import('./src/threadList.ts');
const catalog = { projects:[{name:'Main',rootPaths:['D:/Main']},{name:'B',rootPaths:['D:/B']}],assignments:{b:'D:/B',c:''} };
const rows=[{...old,cwd:'d:/MAIN/'},{...other,cwd:'D:/temp'}, {...latest,id:'c',cwd:'D:/Main'}, {...latest,id:'d',cwd:'D:/Main/tmp'}];
test('desktop assignments, order and explicit projectless threads survive pagination',()=>{
 const view=projectGroups(rows,catalog,[],[],[],'',false);
 assert.deepEqual(view.rows.map(([dir,ts])=>[dir,ts.map(t=>t.id)]),[['D:/Main',['a']],['D:/B',['b']]]);
 assert.deepEqual(view.recent.map(t=>t.id),['c','d','a','b']);
});
test('hidden and temporary projects remain searchable without exposing more folders',()=>{
 const view=projectGroups(rows,catalog,[],['D:/Main'],[],'main',false);
 assert.equal(view.rows.length,0);
 assert.deepEqual(view.recent.map(t=>t.id),['c','d','a']);
});
test('local additions, empty projects and manual order',()=>{
 const view=projectGroups(rows.slice(3),catalog,['D:/Main/tmp'],[],['D:/B'],'',false);
 assert.deepEqual(view.rows.map(([dir])=>dir),['D:/B','D:/Main','D:/Main/tmp']);
 assert.equal(view.rows[2][1].length,1);
});

test('pins use desktop pin order, preserving project and recent order and identity',()=>{
 const list=[rows[0],{...rows[0],id:'new',updatedAt:9},{...rows[0],id:'mid',updatedAt:5}];
 const view=projectGroups(list,catalog,[],[],[],'',false,['a','gone','mid']);
 assert.deepEqual(view.pinned.map(t=>t.id),['a','mid']);
 assert.deepEqual(view.rows[0][1].map(t=>t.id),['new','mid','a']);
 assert.deepEqual(view.recent,view.rows[0][1]);
 assert.equal(view.pinned[0],view.recent[2]);
 assert.equal(view.pinned[0],view.rows[0][1][2]);
});
test('archive retains other folder, without active sections',()=>{
 const view=projectGroups(rows,catalog,[],[],[],'',true,['a']);
 assert.deepEqual(view.rows.at(-1)[0],otherThreads);
 assert.deepEqual(view.recent,[]);
 assert.deepEqual(view.pinned,[]);
});
test('project search filters recent and pinned, including hidden matches',()=>{
 const view=projectGroups(rows,catalog,[],['D:/Main'],[],'main',false,['b','a']);
 assert.deepEqual(view.pinned.map(t=>t.id),['a']);
 assert.deepEqual(view.recent.map(t=>t.id),['c','d','a']);
});

test('refresh and pagination keep original previews while accepting renames and new activity', () => {
  const first = {id:'one', preview:'Original', updatedAt:1}
  const update = {...first, preview:'Submit', updatedAt:2}
  const [merged] = mergeThreads([first], [update])
  assert.deepEqual(merged, {...first,updatedAt:2})
  const [renamed] = refreshThreads([merged,other],[{...update,name:'Project'}])
  assert.equal(renamed.name,'Project')
  assert.equal(refreshThreads([renamed],[{...update,name:null}])[0].name,'Project')
  assert.equal(mergeThreads([{...first,preview:''}],[first])[0].preview,'Original')
})
