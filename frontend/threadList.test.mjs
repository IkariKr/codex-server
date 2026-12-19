import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeThreads } from './src/threadList.ts';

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
