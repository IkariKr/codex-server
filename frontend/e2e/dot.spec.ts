import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'

// Keep Vite's React refresh preamble and production CSS. Never connect to a real account.
async function openChat(page: Page, count = 1, delayed = false, stayClosed=false) {
  let sessions = 0
  const commands: {op:string, text?:string}[] = []
  const sockets: WebSocketRoute[] = []
  const messages = Array.from({length: count}, (_,i) => ({
    Role:'dot', Text:'消息 ' + (i+1), Time:'10:00',
  }))
  const update = (History = false, Messages = messages) => {
    sockets.at(-1)!.send(JSON.stringify({Name:'EVA', Status:'idle', History, Messages}))
  }
  await page.route('**/api/dot/session', route => {
    sessions++
    return route.fulfill({json:{ticket:'test-ticket'}})
  })
  await page.route('**/api/dot/status', route => route.fulfill({json:{configured:true,busy:false}}))
  await page.route('**/api/dot/activity', route => route.fulfill({json:{name:'EVA',items:[]}}))
  await page.route('**/api/dot/automations', route => route.fulfill({json:{name:'EVA',items:[]}}))
  await page.routeWebSocket('**/ws/dot', ws => {
    sockets.push(ws)
    ws.onMessage(raw => {
      const command = JSON.parse(raw.toString())
      if(command === 'test-ticket') return delayed ? undefined : update()
      commands.push(command)
      if(command.op === 'history') update(true)
      if(command.op === 'older') update(true, [
        {Role:'dot',Text:'›_ 历史任务  Done',Time:'09:51'},
        {Role:'you', Text:'更早的对话', Time:'09:52'}, ...messages.slice(0, 12),
      ])
      if(command.op === 'live') update()
    })
  })
  await page.route('**/src/App.tsx*', route => route.fulfill({
    contentType:'application/javascript',
    body: "export {DotEntry as default} from '/src/components/DotEntry.tsx'",
  }))
  await page.goto('/')
  const entry = page.locator('button').filter({hasText:/^(你的 dot|EVA)$/}).first()
  if(!stayClosed) await entry.click()
  const list = page.getByTestId('dot-list')
  if(!delayed&&!stayClosed) await expect(list.getByText('消息 '+count,{exact:true})).toBeVisible()
  return {commands, sessions:()=>sessions, sockets, messages, update, list, entry}
}

test('automation list is on demand and isolates refresh errors',async({page})=>{
  let requests=0
  page.on('request',r=>{if(r.url().endsWith('/api/dot/automations'))requests++})
  const {update}=await openChat(page)
  expect(requests).toBe(0)
  const items=[{id:'1',title:'每日简报',status:'Scheduled',enabled:true,schedule:'07:00'}]
  await page.route('**/api/dot/automations',route=>{
    if(requests===2)return route.fulfill({status:403})
    if(requests===3)return route.fulfill({status:503})
    return route.fulfill({json:{name:requests===4?'Other':'EVA',items}})
  })
  await page.getByTestId('dot-avatar').click()
  const tasks=page.getByRole('region',{name:'自动化任务'})
  const refresh=tasks.getByRole('button',{name:'刷新任务'})
  await expect(tasks).toContainText('每日简报')
  await expect(tasks).toContainText('已安排 · 07:00')
  update()
  await refresh.click()
  await expect(tasks).toContainText('访问权限')
  await refresh.click()
  await expect(tasks).toContainText('无法读取')
  await refresh.click()
  await expect(tasks).toContainText('不一致')
  await expect(tasks).not.toContainText('每日简报')
  await refresh.click()
  await expect(tasks).toContainText('每日简报')
  expect(requests).toBe(5)
})

test('mobile avatar, draft during send, echo reconciliation and live reply', async ({page}) => {
  const {commands, messages, update, list} = await openChat(page)
  await expect(page.getByTestId('dot-avatar')).toBeVisible()
  expect(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  const input = page.locator('textarea')
  await input.fill('你好 EVA')
  await page.locator('form button[type=submit], form button:not([type])').last().click()
  await expect(input).toHaveValue('')
  await expect(list.getByText('你好 EVA',{exact:true})).toHaveCount(1)
  await input.fill('下一条')
  await expect.poll(()=>commands.filter(c=>c.op==='send').map(c=>c.text)).toEqual(['你好 EVA'])
  messages.push({Role:'you',Text:'你好 EVA',Time:'10:01'})
  update()
  await expect(page.getByTestId('dot-waiting')).toBeVisible()
  messages.push({Role:'dot',Text:'收到',Time:'10:02'})
  update()
  await expect(list.getByText('收到')).toBeVisible()
  await expect(page.getByTestId('dot-waiting')).toBeHidden()
  await expect(list.getByText('你好 EVA',{exact:true})).toHaveCount(1)
  await expect(input).toHaveValue('下一条')
})

test('receipts never become outgoing content or duplicated status',async({page})=>{
 const {list,update}=await openChat(page)
 for(const receipt of ['Sending…','Delivered','Read 08:58']){
  update(false,[{Role:'you',Text:'你好\n'+receipt,Time:'08:58'}])
  await expect(list.locator('article')).toHaveText('你好')
  await expect(list.locator('small')).toHaveCount(0)
 }
})

test('profile alias and photo reach sidebar, earlier task scan returns to live',async({page})=>{
 const {commands}=await openChat(page)
 await page.getByTestId('dot-avatar').click()
 const panel=page.locator('.dot-panel')
 await panel.getByText('本机名称和头像').click()
 await panel.locator('input:not([type=file])').fill('小云')
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
 await panel.locator('input[type=file]').setInputFiles({name:'a.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
 await expect(panel.locator('img')).toHaveCount(1)
 await panel.getByText(/查找更早/).click()
 await expect(panel.locator('.dot-task')).toContainText('历史任务')
 expect(commands.at(-1)?.op).toBe('live')
 await panel.locator('.dot-return').click()
 await page.getByTestId('dot-close').click()
 await page.reload()
 await expect(page.getByRole('button',{name:'小云'}).locator('img')).toHaveCount(1)
})

test('closing and reopening keeps the session warm', async ({page}) => {
  const {entry,sessions,sockets,list} = await openChat(page)
  // StrictMode may abort a preliminary session request during mount.
  const before = sessions()
  expect(before).toBeGreaterThan(0)
  await page.getByTestId('dot-close').click()
  await expect(page.locator('dialog')).toBeHidden()
  await entry.click()
  await expect(list).toBeVisible()
  expect(sessions()).toBe(before)
  expect(sockets).toHaveLength(1)
})

test('scrolling up loads older messages and returning restores the live tail', async ({page}) => {
  const {commands,list} = await openChat(page,80)
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(0)
  await list.evaluate(el=>el.scrollTop=0)
  await expect.poll(()=>commands.map(c=>c.op)).toContain('older')
  await expect(list.getByText('更早的对话')).toHaveCount(1)
  await page.getByTestId('dot-latest').click()
  await expect.poll(()=>commands.map(c=>c.op)).toContain('live')
  await expect(list.getByText('消息 80')).toBeInViewport()
})



test('linked task labels and browser handoff guidance',async({page})=>{
 const {update}=await openChat(page)
 update(false,[{Role:'dot',Text:'进度说明\n›_ 项目验收  Running',Time:'10:01'}])
 await page.getByTestId('dot-avatar').click()
 const panel=page.locator('.dot-panel')
 await expect(panel.getByText('进行中')).toBeVisible()
 await panel.locator('.dot-task summary').click()
 await expect(panel.getByText(/进度说明/)).toBeVisible()
 await panel.getByRole('button',{name:'如何接管浏览器'}).click()
 await expect(panel.locator('a')).toHaveAttribute('href','https://chatgpt.com/dots')
})

test('disconnect preserves uncertain message without automatic resend',async({page})=>{
 const {sockets,commands}=await openChat(page)
 const input=page.locator('dialog textarea')
 await input.fill('断线前的消息')
 await page.locator('dialog form button').click()
 await expect.poll(()=>commands.filter(c=>c.op==='send').length).toBe(1)
 await sockets[0].close()
 await page.getByText('恢复草稿').click()
 await expect(input).toHaveValue('断线前的消息')
 await expect.poll(()=>sockets.length).toBe(2)
 expect(commands.filter(c=>c.op==='send')).toHaveLength(1)
})

test('cold open shows the centered cloud until ready',async({page})=>{
 const {update,sockets,list}=await openChat(page,1,true)
 await expect(page.locator('.dot-loading svg')).toBeVisible()
 await expect(page.locator('.dot-loading')).toHaveText('正在连接')
 await expect.poll(()=>sockets.length).toBe(1)
 update()
 await expect(list).toBeVisible()
 await expect(page.locator('.dot-loading')).toHaveCount(0)
})

test('preloads before first click and keeps receiving while closed',async({page})=>{
 await page.clock.install()
 const {entry,list,sockets,update}=await openChat(page,1,false,true)
 await expect.poll(()=>sockets.length).toBe(1)
 await expect(entry).toContainText('EVA')
 await entry.click()
 await expect(list.getByText('消息 1')).toBeVisible()
 await page.getByTestId('dot-close').click()
 await page.clock.fastForward(660000)
 update(false,[{Role:'dot',Time:'11:00',Text:'最新消息'}])
 await expect(entry.getByLabel('有新消息')).toBeVisible()
 await entry.click()
 await expect(list.getByText('最新消息')).toBeVisible()
 await expect(entry.getByLabel('有新消息')).toHaveCount(0)
 expect(sockets).toHaveLength(1)
})

test('desktop activity is independent of schedules and message labels',async({page})=>{
 await openChat(page)
 const items=['complete','needs_attention','complete'].map((status,i)=>({
   id:String(i),status,title:'任务'+i,emoji:'🧪',description:'验收摘要'.repeat(20),
   time:i===2?'2026-12-18T08:00:00Z':'2026-12-20T08:00:00Z'
 }))
 await page.route('**/api/dot/activity',route=>route.fulfill({json:{name:'EVA',items}}))
 await page.getByTestId('dot-avatar').click()
 const feed=page.getByRole('region',{name:'活动',exact:true})
 await expect(feed.locator('h3')).toHaveCount(2)
 await expect(feed.getByText('已完成',{exact:true})).toHaveCount(2)
 await expect(feed.getByText('需要关注')).toBeVisible()
 await feed.getByText('任务1').click()
 await expect(feed.locator('details[open]')).toHaveCount(1)
 expect(await feed.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})
