import test from 'node:test'
import assert from 'node:assert/strict'
import {canInstall, configEdit, readShared} from './src/sharedSettings.ts'

test('permission changes target the user layer with a version guard and one key', () => {
  const origins = {one:{name:{type:'system'},version:'admin'},two:{name:{type:'user'},version:'mine'}}
  assert.deepEqual(configEdit({origins},'sandbox_workspace_write.network_access',false),
    {keyPath:'sandbox_workspace_write.network_access',value:false,mergeStrategy:'replace',expectedVersion:'mine'})
})

test('policy read errors retain permission visibility but lock editing', async () => {
  const rpc = async method => {
    if(method==='config/read') return {config:{sandbox_mode:'read-only'}}
    throw Error()
  }
  const {permissions} = await readShared(rpc,'permissions')
  assert.equal(permissions.readable,false)
  assert.equal(permissions.config.config.sandbox_mode,'read-only')
})

test('MCP paginates with thread scope and rejects repeated cursors', async () => {
  const rpc = async (method,params) => {
    assert.equal(method,'mcpServerStatus/list')
    assert.equal(params.threadId,'active')
    return params.cursor ? {data:[2]} : {data:[1],nextCursor:'next'}
  }
  assert.deepEqual(await readShared(rpc,'mcp',undefined,'active'),{mcp:[1,2]})
  await assert.rejects(readShared(async()=>({data:[],nextCursor:'next'}),'mcp'),/Repeated/)
})

test('local plugin search never requests a remote catalog or bypasses policy', async () => {
  await readShared(async(method,params)=>{
    assert.equal(method,'plugin/installed')
    assert.deepEqual(params,{cwds:['folder'],installSuggestionPluginNames:['example']})
    return {marketplaces:[]}
  },'plugins','folder',undefined,'example')
  const plugin={installed:false,availability:'AVAILABLE',installPolicy:'AVAILABLE'}
  const market={path:'market'}
  assert.equal(canInstall(plugin,market),true)
  assert.equal(canInstall({...plugin,mustShowInstallationInterstitial:true},market),false)
  assert.equal(canInstall({...plugin,availability:'DISABLED_BY_ADMIN'},market),false)
  assert.equal(canInstall(plugin,{}),false)
})
