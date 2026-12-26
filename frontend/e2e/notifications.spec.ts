import { expect, test } from '@playwright/test'

test('push notifications are opt-in and can be changed and disabled per device', async ({page}) => {
  const writes: Array<{op:string,prefs?:{failed:boolean}}> = []
  await page.addInitScript(() => {
    localStorage.setItem('codex-server.last-thread','test')
    Object.defineProperty(window,'Notification',{value:{permission:'granted'}})
    Object.defineProperty(window,'PushManager',{value:{}})
    let sub:unknown=null
    const reg={pushManager:{
      getSubscription:async()=>sub,
      subscribe:async()=>sub={options:{},endpoint:'test',unsubscribe:async()=>{sub=null;return true}},
    }}
    Object.defineProperty(navigator,'serviceWorker',{value:{
      register:async()=>reg, getRegistration:async()=>reg, ready:Promise.resolve(reg)
    }})
  })
  await page.route(/^https?:\/\/[^/]+\/api\//, route => {
    if(route.request().url().endsWith('/api/push')){
      writes.push(route.request().postDataJSON())
      return route.fulfill({json:{publicKey:'AQID'}})
    }
    return route.fulfill({json:{authEnabled:false, configured:false,projects:[],assignments:{}}})
  })
  await page.routeWebSocket('**/api/ws', ws => {
    const thread={id:'test',preview:'Topic',cwd:'/demo',updatedAt:1700000000,status:{type:'idle'},turns:[]}
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw.toString())
      const result=method==='thread/list'?{data:params.archived?[]:[thread]}:{data:[],thread}
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1}}))
  })
  await page.goto('/')
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  await page.getByRole('dialog').getByRole('button',{name:'通知',exact:true}).click()
  const toggle=page.getByRole('switch',{name:'此设备接收通知'})
  await expect(toggle).toBeEnabled()
  await expect(toggle).not.toBeChecked()
  expect(writes.map(r=>r.op)).toEqual(['read'])
  await toggle.click()
  await expect(toggle).toBeChecked()
  await page.getByRole('switch',{name:'任务失败'}).click()
  await expect(page.getByRole('switch',{name:'任务失败'})).not.toBeChecked()
  expect(writes.at(-1)?.prefs?.failed).toBe(false)
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  expect(writes.at(-1)?.op).toBe('remove')
})
