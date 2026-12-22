import test from 'node:test'
import assert from 'node:assert/strict'
import {echoed,joinPages} from './src/dotMessages.ts'
const m=(Text,Time='09:00',Role='you')=>({Text,Time,Role})
test('dot keeps repeated messages and merges overlapping history',()=>{
 const a=m('a'),b=m('b')
 assert.deepEqual(joinPages([a,b,b],[b,b,a]),[a,b,b,a])
 assert.deepEqual(joinPages([a,b],[a,b]),[a,b])
})
test('dot rejects stale echoes and recognizes wrapped Chinese',()=>{
 const a=m('你好')
 assert.equal(echoed([a],[a,m('你好','09:01','dot')],'你好'),-1)
 assert.equal(echoed([a],[a,m('你\n好')],'你好'),1)
})
