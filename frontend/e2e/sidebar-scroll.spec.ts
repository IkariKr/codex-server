import { expect, test } from '@playwright/test'

test('refresh during project long press releases the list for the next swipe', async ({page}) => {
  let generation = 0
  await page.route(/^https?:\/\/[^/]+\/api\//, route => route.fulfill({json:{authEnabled:false, configured:false,
    assignments:{}, projects:Array.from({length:30},(_,i)=>({name:'Project '+i,rootPaths:['/p'+generation+'-'+i]}))}}))
  await page.routeWebSocket('**/api/ws', ws => {
    ws.onMessage(raw => {
      const {id,method} = JSON.parse(String(raw))
      const data = method==='thread/list' ? [{id:'demo',preview:'Test',cwd:'/demo',updatedAt:1700000000}] : []
      ws.send(JSON.stringify({kind:'rpc_result',id,result:{data}}))
    })
    ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1}}))
  })
  await page.goto('/')
  const row = page.locator('[data-project]').first()
  await expect(row).toBeInViewport()
  const list = row.locator('xpath=ancestor::div[contains(@class,"overflow-y-auto")][1]')
  const box = (await row.boundingBox())!
  const session = await page.context().newCDPSession(page)
  const touch = (type:'touchStart'|'touchMove'|'touchEnd',y=0) =>
    session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:90,y}]})
  await touch('touchStart',box.y+box.height/2)
  const ghost = page.locator('[data-project-ghost]')
  await expect(ghost).toBeVisible()
  generation++
  await page.getByTitle('刷新会话').evaluate(el=>el.click())
  await expect(row).toHaveAttribute('data-project',/^\/p1-/)
  await touch('touchEnd')
  await expect(ghost).toHaveCount(0,{timeout:1500})
  await touch('touchStart',690)
  for(let y=670;y>380;y-=25) await touch('touchMove',y)
  await touch('touchEnd')
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(50)
})
