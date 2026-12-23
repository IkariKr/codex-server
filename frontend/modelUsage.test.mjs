import test from 'node:test'
import assert from 'node:assert/strict'
import {getWindow,selectPool} from './src/modelUsage.ts'

test('use exact model pool before a unique alias, otherwise account quota',()=>{
  const account={limitId:'codex'}
  const alias={normalModelSlug:'a'}
  const pool={rateLimits:account,rateLimitsByLimitId:{custom:alias}}
  assert.equal(selectPool(pool,'a'),alias)
  assert.equal(selectPool(pool,'b'),account)
  pool.rateLimitsByLimitId.other={normalModelSlug:'a'}
  assert.equal(selectPool(pool,'a'),account)
  pool.rateLimitsByLimitId.a={limitId:'a'}
  assert.equal(selectPool(pool,'a'),pool.rateLimitsByLimitId.a)
})

test('use durations in either order, seconds for reset and do not invent unknown quotas',()=>{
  const pool={secondary:{usedPercent:18,windowDurationMins:300,resetsAt:127*60+2},primary:{usedPercent:100,windowDurationMins:10080}}
  assert.deepEqual(getWindow(pool,300,2000),{left:82,remaining:127})
  assert.deepEqual(getWindow(pool,10080,2000),{left:0,remaining:undefined})
  assert.equal(getWindow(pool,300,8000000),undefined)
  assert.equal(getWindow({},300,0),undefined)
  assert.equal(getWindow({primary:{windowDurationMins:300}},300,0),undefined)
})
