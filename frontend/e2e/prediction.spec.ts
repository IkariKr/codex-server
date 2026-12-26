import { test,expect,type Page,type WebSocketRoute } from '@playwright/test'

async function setup(page: Page, enabled=true, unsupported=false) {
  let socket: WebSocketRoute
  const requests: string[]=[]
  const turns: string[]=[]
  await page.addInitScript(enabled=>{
    localStorage.setItem('codex-server.last-thread','test')
    localStorage.setItem('codex-server.preferences.v1',JSON.stringify({predictions:enabled}))
  },enabled)
  await page.route(/^https?:\/\/[^/]+\/api\//,route=>route.fulfill({json:{authEnabled:false,configured:false,projects:[],assignments:{}}}))
  await page.routeWebSocket('**/api/ws', ws=>{
    socket=ws
    const thread={id:'test',preview:'Topic',cwd:'/demo',updatedAt:1700000000,status:{type:'idle'},turns:[{id:'old',status:'completed',items:[]}]}
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw.toString())
      if(method==='thread/prediction/request'){
        requests.push(params.sourceTurnId)
        if(unsupported){
          ws.send(JSON.stringify({kind:'rpc_result',id,error:{code:-32601,message:'not implemented'}}))
          return
        }
      }
      if(method==='turn/start'||method==='turn/steer')turns.push(method)
      const result=method==='thread/list'?{data:params.archived?[]:[thread]}:{data:[],thread}
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1}}))
  })
  await page.goto('/')
  const field=page.locator('textarea[data-thread="test"]')
  await expect(field).toBeEnabled()
  const notify=(method:string,params:unknown)=>socket.send(JSON.stringify({kind:'notification',method,params}))
  const complete=(id:string,status='completed')=>notify('turn/completed',{threadId:'test',turn:{id,status,items:[]}})
  const predict=(sourceTurnId:string,threadId='test')=>notify('thread/prediction/updated',{threadId,sourceTurnId,result:{type:'completed',text:'Follow up'}})
  return {requests,turns,complete,predict,field,suggestion:page.getByTestId('prediction')}
}

test('prediction uses only live successful turns and accepts into the draft on tap or Tab',async({page})=>{
  const {requests,turns,complete,predict,field,suggestion}=await setup(page)
  complete('fail','failed')
  complete('one')
  complete('one')
  await expect.poll(()=>requests).toEqual(['one'])
  predict('old')
  predict('one','other')
  await expect(suggestion).toHaveCount(0)
  predict('one')
  await suggestion.tap()
  await expect(field).toHaveValue('Follow up')
  await field.fill('')
  complete('two')
  await expect.poll(()=>requests).toEqual(['one','two'])
  predict('two')
  await expect(suggestion).toBeVisible()
  await field.press('Tab')
  await expect(field).toHaveValue('Follow up')
  await field.fill('')
  complete('three')
  await expect.poll(()=>requests).toHaveLength(3)
  await field.fill('Draft')
  predict('three')
  await field.fill('')
  await expect(suggestion).toHaveCount(0)
  expect(turns).toEqual([])
})

for (const enabled of [true,false]) test('prediction stays silent when '+(enabled?'unsupported':'disabled'),async({page})=>{
  const {requests,complete,suggestion,field}=await setup(page,enabled,true)
  complete('one')
  if(enabled)await expect.poll(()=>requests).toEqual(['one'])
  await field.fill('Test')
  await field.fill('')
  complete('two')
  await field.fill('Other')
  await expect(suggestion).toHaveCount(0)
  expect(requests).toEqual(enabled?['one']:[])
})
