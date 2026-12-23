import test from 'node:test'
import assert from 'node:assert/strict'
import {selectModel,emptySelection,fastTier} from './src/modelSelection.ts'

const model = {model:'a',defaultReasoningEffort:'high',serviceTiers:[{id:'priority'}],
  supportedReasoningEfforts:['low','medium','high','xhigh'].map(reasoningEffort=>({reasoningEffort}))}
test('catalog refresh preserves supported effort and speed only',()=>{
  const initial=selectModel(model,emptySelection)
  assert.equal(initial.effort,'high')
  const chosen={...initial,effort:'low',fast:true}
  assert.deepEqual(selectModel(model,chosen),chosen)
  assert.equal(selectModel({...model,serviceTiers:[]},chosen).fast,false)
  assert.equal(fastTier({additionalSpeedTiers:['fast']}),'priority')
  assert.equal(fastTier({serviceTiers:[{id:'flex'}]}),undefined)
})
test('switching resets speed and uses medium or the lower midpoint',()=>{
  const other={model:'b',effort:'high',fast:true}
  assert.deepEqual(selectModel(model,other),{model:'a',effort:'medium',fast:false})
  assert.equal(selectModel({...model,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]},other).effort,'low')
  assert.equal(selectModel({model:'a'},other).effort,'')
})
