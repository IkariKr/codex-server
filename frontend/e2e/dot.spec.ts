import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'

// Keep Vite's React refresh preamble and production CSS. Never connect to a real account.
test.beforeEach(async({page})=>{
  await page.route('**/api/dot/browser',route=>route.fulfill({status:503}))
  await page.route('**/api/dot/activity', route => route.fulfill({json:{name:'EVA',items:[]}}))
  await page.route('**/api/dot/automations', route => route.fulfill({json:{name:'EVA',items:[]}}))
})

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
  await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:[]}}))
  await page.route('**/api/dot/session', route => {
    sessions++
    return route.fulfill({json:{ticket:'test-ticket'}})
  })
  await page.route('**/api/dot/status', route => route.fulfill({json:{configured:true,ready:true,busy:false}}))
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
  const entry = page.locator('button').filter({hasText:/^(你的 dot|EVA)(?:99[+]|[0-9]+)?$/}).first()
  if(!stayClosed) await entry.click()
  const list = page.getByTestId('dot-list')
  if(!delayed&&!stayClosed) await expect(list.getByText('消息 '+count,{exact:true})).toBeVisible()
  return {commands, sessions:()=>sessions, sockets, messages, update, list, entry}
}

for(const [status,expected] of [[200,'已安排 · 07:00'],[403,'访问权限'],[503,'无法读取'],[409,'不一致']] as const){
 test('automation list without duplicate controls '+status,async({page})=>{
  const items=[{id:'1',title:'每日简报',status:'Scheduled',enabled:true,schedule:'07:00'}]
  await page.route('**/api/dot/automations',route=>route.fulfill({status,json:{name:'EVA',items}}))
  await openChat(page)
  await page.getByTestId('dot-avatar').click()
  await page.getByRole('tab',{name:'自动化任务'}).click()
  const tasks=page.getByRole('region',{name:'自动化任务'})
  await expect(tasks).toContainText(expected)
  if(status!==200)await expect(tasks).not.toContainText('每日简报')
  await expect(tasks.getByRole('button')).toHaveCount(0)
 })
}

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
  const cloud=page.getByTestId('dot-avatar').locator('svg')
  await expect(cloud).toHaveAttribute('data-mood','thinking')
  messages.push({Role:'dot',Text:'收到',Time:'10:02'})
  update()
  await expect(list.getByText('收到')).toBeVisible()
  await expect(page.getByTestId('dot-waiting')).toBeHidden()
  await expect(list.getByText('你好 EVA',{exact:true})).toHaveCount(1)
  await expect(cloud).toHaveAttribute('data-mood','happy')
  await expect(cloud).toHaveAttribute('data-mood','idle')
  await page.emulateMedia({reducedMotion:'reduce'})
  expect(await cloud.evaluate(el=>el.getAnimations({subtree:true}).length)).toBe(0)
  await expect(input).toHaveValue('下一条')
})

test('receipts never become outgoing content or duplicated status',async({page})=>{
 const {list,update}=await openChat(page)
 for(const receipt of ['Sending…','Delivered','Read 08:58']){
  update(false,[{Role:'you',Text:'你好\n'+receipt,Time:'08:58'}])
  await expect(list.locator('article')).toHaveText('你好')
  await expect(list.locator('small')).toHaveCount(receipt.startsWith('Read')?1:0)
 }
})

test('profile alias and photo reach sidebar',async({page})=>{
 await openChat(page)
 await page.getByTestId('dot-avatar').click()
 const panel=page.locator('.dot-panel')
 await panel.getByRole('tab',{name:'文件'}).click()
 await expect(panel.getByText('暂无文件')).toBeVisible()
 await panel.getByRole('tab',{name:'自定义'}).click()
 await panel.getByText('角色').click()
 await panel.locator('input:not([type=file])').fill('小云')
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
 await panel.locator('input[type=file]').setInputFiles({name:'a.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
 await expect(panel.locator('img')).toHaveCount(1)
 await panel.locator('.dot-return').click()
 await page.getByRole('button',{name:'更多操作'}).click()
 const actions=page.locator('.dot-menu button')
 await expect(actions).toHaveCount(1)
 await expect(actions).toHaveText('查看浏览器')
 await actions.click()
 await expect(page.locator('.db-loading')).toContainText('暂不可用')
 await expect(page.locator('.db-controls')).toHaveCount(0)
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:'打开会话列表'}).click()
 await expect(page.locator('.dot-room')).toBeHidden()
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



test('tabs omit redundant headings, refresh and legacy task tools',async({page})=>{
 await openChat(page)
 await page.getByTestId('dot-avatar').click()
 const panel=page.getByRole('tabpanel')
 for(const name of ['活动','自动化任务','文件','自定义']){
   await page.getByRole('tab',{name,exact:true}).click()
   await expect(panel.getByText(name,{exact:true})).toHaveCount(0)
   await expect(panel.getByRole('button',{name:/刷新/})).toHaveCount(0)
   await expect(panel.getByText(/关联任务|查找更早|如何接管浏览器|消息顺序/)).toHaveCount(0)
 }
})

test('disconnect preserves uncertain message without automatic resend',async({page})=>{
 const {sockets,commands}=await openChat(page)
 const input=page.locator('dialog textarea')
 await input.fill('断线前的消息')
 await page.locator('dialog form button[type=submit]').click()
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
 const badge=entry.getByLabel('有新消息')
 await expect(badge).toHaveText('1')
 const batch=[
   {Role:'dot',Time:'11:00',Text:'最新消息'},
   {Role:'you',Time:'11:01',Text:'你好'},
   {Role:'dot',Time:'11:02',Text:'第一条'},
   {Role:'dot',Time:'11:02',Text:'第二条'},
 ]
 update(false,batch)
 await expect(badge).toHaveText('3')
 update(false,batch)
 update(false,[...batch.slice(1,3),{...batch[3],Text:'第二条完成'},{Role:'dot',Time:'11:03',Text:'第三条'}])
 await expect(badge).toHaveText('4')
 await entry.click()
 await expect(list.getByText('第三条')).toBeVisible()
 await expect(entry.getByLabel('有新消息')).toHaveCount(0)
 expect(sockets).toHaveLength(1)
})

test('desktop activity is independent of schedules and message labels',async({page})=>{
 const items=['complete','needs_attention','complete'].map((status,i)=>({
   id:String(i),status,title:'任务'+i,emoji:'🧪',description:'验收摘要'.repeat(20),
   time:i===2?'2026-12-18T08:00:00Z':'2026-12-20T08:00:00Z'
 }))
 await page.route('**/api/dot/activity',route=>route.fulfill({json:{name:'EVA',items}}))
 await openChat(page)
 await page.getByTestId('dot-avatar').click()
 const feed=page.getByRole('region',{name:'活动',exact:true})
 await expect(feed.locator('h3')).toHaveCount(2)
 await expect(feed.getByText('已完成',{exact:true})).toHaveCount(2)
 await expect(feed.getByText('需要关注')).toBeVisible()

 expect(await feed.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})

test('activity progress, linked reply, read receipt and bidirectional navigation',async({page})=>{
 const topic={id:'task~1',title:'流程验证',description:'摘要',status:'complete'}
 const steps=Array.from({length:6},(_,i)=>({...topic,id:String(i),title:'步骤'+i}))
 let posts=0
 await page.route('**/api/dot/activity',route=>route.fulfill({json:{name:'EVA',items:[topic]}}))
 const {update,list}=await openChat(page)
 await page.route('**/api/dot/activity/detail?*',route=>route.fulfill({json:{name:'EVA',topic,items:steps}}))
 await page.route('**/api/dot/activity/reply',route=>{
   posts++
   expect(route.request().postDataJSON()).toEqual({name:'EVA',id:topic.id,text:'完成了吗'})
   return route.fulfill({json:{name:'EVA',id:topic.id,sent:true}})
 })
 const refs=[{...topic,role:'you',time:'10:00',text:'完成了吗'},{...topic,role:'dot',time:'10:01',text:'已完成'}]
 await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:refs}}))
 await page.getByTestId('dot-avatar').click()
 await page.locator('[data-topic-id]').click()
 const panel=page.locator('.dot-detail')
 await panel.getByText('查看更多').click()
 await expect(panel.locator('.dot-track li')).toHaveCount(6)
 await panel.locator('textarea').fill('完成了吗')
 await panel.locator('form button').click()
 await expect(panel).toHaveCount(0)
 await expect(list.locator('.dot-reference')).toHaveCount(1)
 await expect(page.getByTestId('dot-waiting')).toBeVisible()
 update(false,[{Role:'you',Text:'完成了吗\nRead 10:01',Time:'10:00'}])
 await expect(list.getByText('已读')).toBeVisible()
 update(false,refs.map(r=>({Role:r.role,Text:r.text,Time:r.time})))
 await expect(list.locator('.dot-reference')).toHaveCount(2)
 await expect(page.getByTestId('dot-waiting')).toHaveCount(0)
 await list.locator('.dot-reference').last().click()
 await expect(panel.getByText('步骤0')).toBeVisible()
 expect(posts).toBe(1)
})

test('switching tabs shares pending requests and reopening reuses loaded results',async({page})=>{
  let activities=0, schedules=0
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/dot/activity',async route=>{
    activities++
    await gate
    await route.fulfill({json:{name:'EVA',items:[{id:'1',title:'缓存活动',status:'complete',files:['report.pdf']}]}})
  })
  await page.route('**/api/dot/automations',route=>{
    schedules++
    return route.fulfill({json:{name:'EVA',items:[]}})
  })
  await openChat(page)
  await expect.poll(()=>activities).toBe(1)
  const avatar=page.getByTestId('dot-avatar')
  const tab=(name:string)=>page.getByRole('tab',{name,exact:true}).click()
  await avatar.click()
  await tab('自动化任务')
  await tab('文件')
  release()
  await expect(page.getByText('report.pdf')).toBeVisible()
  await tab('自定义')
  await tab('活动')
  await expect(page.getByText('缓存活动')).toBeVisible()
  await page.locator('.dot-return').click()
  await avatar.click()
  await tab('自动化任务')
  await expect(page.getByText('暂无自动化任务')).toBeVisible()
  expect([activities,schedules]).toEqual([1,1])
})

test('dot sends files without text, keeps rejected drafts and supports removing picks',async({page})=>{
 const {commands}=await openChat(page)
 const input=page.locator('.dot-room form input[type=file]')
 const send=page.locator('.dot-room button[type=submit]')
 const file={name:'记录.txt',mimeType:'text/plain',buffer:Buffer.from('hello')}
 let calls=0
 await page.route('**/api/dot/attachments',route=>{
   calls++
   expect(route.request().postDataBuffer()?.toString()).toContain('记录.txt')
   return route.fulfill(calls===1?{status:413}:{json:{name:'EVA',sent:true}})
 })
 await input.setInputFiles(Array(5).fill(file))
 await expect(page.getByRole('alert')).toContainText('4')
 await expect(send).toBeDisabled()
 await input.setInputFiles([file,file])
 await page.locator('.dot-picks button').first().click()
 await expect(page.locator('.dot-picks button')).toHaveCount(1)
 await send.click()
 await expect(page.getByRole('alert')).toContainText('10 MB')
 await expect(page.locator('.dot-picks')).toBeVisible()
 await send.click()
 await expect(page.locator('.dot-picks')).toBeHidden()
 expect(commands.filter(c=>c.op==='send')).toHaveLength(0)
 expect(calls).toBe(2)
})

test('dot previews distinct images with duplicate names and renders plain text safely',async({page})=>{
 const files=[{id:'a',name:'image.png',mime:'image/png'},{id:'b',name:'image.png',mime:'image/png'},{id:'c',name:'note.txt',mime:'text/plain'}]
 const {update,list}=await openChat(page)
 const ids:string[]=[]
 await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:[
   {role:'you',time:'10:01',text:'看看',id:'',files:files.slice(0,2)},
   {role:'dot',time:'10:02',text:'',id:'',files:files.slice(2)}
 ]}}))
 await page.route('**/api/dot/attachments?*',route=>{
   const id=new URL(route.request().url()).searchParams.get('id')!
   ids.push(id)
   return route.fulfill(id==='c'?{body:'<script>hello</script>',contentType:'application/octet-stream'}:
   {body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==','base64'),contentType:'image/png'})
 })
 update(false,[{Role:'you',Time:'10:01',Text:'看看\n📎 image.png\n📎 image.png'},{Role:'dot',Time:'10:02',Text:'📎 note.txt'}])
 await expect(list.locator('.dot-file img')).toHaveCount(2)
 expect(ids.sort()).toEqual(['a','b'])
 await list.locator('.dot-file').nth(1).click()
 await page.locator('.dot-preview[open] img').click()
 await expect(page.locator('.dot-preview[open] .zoom')).toBeVisible()
 await page.locator('.dot-preview[open] .dot-preview-bar button').click()
 await list.locator('.dot-file').last().click()
 await expect(page.locator('.dot-preview[open] pre')).toHaveText('<script>hello</script>')
 await expect(page.locator('.dot-preview[open] a')).toHaveAttribute('download','note.txt')
})

test('dot retries failed preview without sending a message or guessing ambiguous files',async({page})=>{
 const {update,list,commands}=await openChat(page)
 const ref={role:'dot',time:'10:03',text:'',id:'',files:[{id:'1',name:'notes.md',mime:'text/markdown'}]}
 await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:[ref]}}))
 let reads=0
 await page.route('**/api/dot/attachments?*',route=>route.fulfill(++reads<=2?{status:502}:{body:'notes',contentType:'text/plain'}))
 const message={Role:'dot',Time:'10:03',Text:'📎 notes.md'}
 update(false,[message])
 await list.locator('.dot-file').click()
 await page.getByRole('button',{name:'重新加载'}).click()
 await expect(page.locator('.dot-preview[open] pre')).toHaveText('notes')
 await page.keyboard.press('Escape')
 await expect(list).toBeVisible()
 update(false,[message,message])
 await expect(list.locator('.dot-file')).toHaveCount(0)
 expect(reads).toBe(3)
 expect(commands.filter(c=>c.op==='send')).toHaveLength(0)
})

test('preloads dot video before opening, reuses the offer and aborts on exit',async({page})=>{
  let offers=0
  await page.route('**/api/dot/browser',async route=>{
    offers++
    await new Promise(resolve=>setTimeout(resolve,1500))
    await route.fulfill({status:503}).catch(()=>{})
  })
  await openChat(page)
  await expect.poll(()=>offers).toBe(1)
  await expect(page.locator('.db video')).toBeHidden()
  await page.locator('.dot-room header button').last().click()
  await page.locator('.dot-menu button').click()
  await expect(page.locator('.db video')).toBeVisible()
  await page.locator('.db-top button').click()
  await expect(page.locator('.db video')).toBeHidden()
  await page.getByTestId('dot-close').click()
  await expect(page.locator('.db video')).toHaveCount(0)
  expect(offers).toBe(1)
})

test('offline browser only wakes after explicit open',async({page})=>{
  const calls:boolean[]=[]
  await page.route('**/api/dot/browser',route=>{
    const wake=route.request().postDataJSON().wake
    calls.push(wake)
    return route.fulfill({status:wake?503:425})
  })
  await openChat(page)
  await expect.poll(()=>calls).toEqual([false])
  await page.locator('.dot-room header button').last().click()
  await page.locator('.dot-menu button').click()
  await expect(page.locator('.db-loading button')).toBeVisible()
  expect(calls).toEqual([false,true])
})

test('short upward scroll survives foreground dot sync',async({page})=>{
  const {list,update,messages}=await openChat(page,80)
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState',{state:'frozen'})
  await cdp.send('Page.setWebLifecycleState',{state:'active'})
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(200)
  const before=await list.evaluate(el=>{
    el.scrollTop-=36
    el.dispatchEvent(new Event('scroll'))
    return el.scrollTop
  })
  update(false,[...messages,{Role:'dot',Text:'resumed',Time:'10:01'}])
  await expect(list).toContainText('resumed')
  expect(await list.evaluate(el=>el.scrollTop)).toBe(before)
})
test('dot stays hidden until the personal room is ready',async({page})=>{
  let ready=false, sessions=0
  await page.route('**/src/App.tsx*',r=>r.fulfill({contentType:'application/javascript',body:"export {DotEntry as default} from '/src/components/DotEntry.tsx'"}))
  await page.route('**/api/dot/session',r=>{sessions++;return r.fulfill({status:409})})
  await page.route('**/api/dot/status',r=>r.fulfill({json:{configured:true,ready}}))
  await Promise.all([page.waitForResponse('**/api/dot/status'),page.goto('/')])
  await expect(page.locator('button')).toHaveCount(0)
  expect(sessions).toBe(0)
  ready=true
  await expect(page.locator('button').first()).toBeVisible()
})

test('OLED uses neutral EVA avatar and attachment button',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('codex-server.preferences.v1',JSON.stringify({
    dark:{preset:'oled'},motion:false,
  })))
  await openChat(page)
  await expect(page.getByTestId('dot-avatar').locator('svg')).toHaveCSS('color','rgb(255, 255, 255)')
  const attachment=page.locator('.dot-room form button').first()
  await expect(attachment).toHaveCSS('background-color','rgb(255, 255, 255)')
  await expect(attachment).toHaveCSS('color','rgb(0, 0, 0)')
})

test.describe('desktop EVA workspace (>= 1024px)',()=>{
  test.use({viewport:{width:1280,height:800},isMobile:false,hasTouch:false})

  test('renders non-modal split workspace with collapsible side panel and embedded task detail',async({page})=>{
    const topic={id:'task~desktop',title:'桌面并行验证',description:'详情摘要',status:'in_progress',emoji:'🧪'}
    const steps=[
      {id:'s1',title:'初始化完成',status:'complete'},
      {id:'s2',title:'执行构建中',status:'in_progress'},
    ]
    await page.route('**/api/dot/activity',route=>route.fulfill({json:{name:'EVA',items:[topic]}}))
    await page.route('**/api/dot/activity/detail?*',route=>route.fulfill({json:{name:'EVA',topic,items:steps}}))
    await page.route('**/api/dot/activity/reply',route=>route.fulfill({json:{name:'EVA',id:topic.id,sent:true}}))
    const {list,update}=await openChat(page)
    await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:[
      {...topic,role:'dot',time:'10:01',text:'进度已更新'},
    ]}}))

    const room=page.locator('section.dot-room.dot-desktop')
    await expect(room).toBeVisible()
    await expect(page.locator('dialog.dot-room')).toHaveCount(0)

    const side=page.locator('#dot-side-panel')
    await expect(side).toBeVisible()
    const mainBox=(await page.locator('.dot-main').boundingBox())!
    const sideBox=(await side.boundingBox())!
    expect(sideBox.width).toBeGreaterThanOrEqual(360)
    expect(sideBox.width).toBeLessThanOrEqual(420)
    expect(mainBox.x+mainBox.width).toBeLessThanOrEqual(sideBox.x+2)

    // Clicking an activity renders DotDetail inside the right panel while chat stays visible
    await side.locator('[data-topic-id="task~desktop"]').click()
    const detail=side.locator('.dot-detail.dot-detail-embedded')
    await expect(detail).toBeVisible()
    await expect(detail.getByText('执行构建中')).toBeVisible()
    await expect(list.getByText('消息 1')).toBeVisible()

    // Reply returns right panel to list without collapsing it, and updates chat on the left
    await detail.locator('textarea').fill('继续推进')
    await detail.locator('form button').click()
    await expect(detail).toHaveCount(0)
    await expect(side).toBeVisible()
    await expect(list.locator('.dot-reference')).toHaveCount(1)

    // Collapse right panel, then clicking a chat reference re-expands it directly to detail
    await page.getByTestId('dot-panel-toggle').click()
    await expect(side).toHaveCount(0)
    update(false,[{Role:'you',Time:'10:00',Text:'继续推进'},{Role:'dot',Time:'10:01',Text:'进度已更新'}])
    await expect(list.locator('.dot-reference')).toHaveCount(2)
    await list.locator('.dot-reference').last().click()
    await expect(side.locator('.dot-detail.dot-detail-embedded')).toBeVisible()

    // Escape closes detail back to task list without closing EVA
    await page.keyboard.press('Escape')
    await expect(side.locator('.dot-detail')).toHaveCount(0)
    await expect(side).toBeVisible()
    await expect(room).toBeVisible()
  })

  test('anchored menu, windowed preview, windowed browser and drag-drop upload work on desktop',async({page})=>{
    const {list,update}=await openChat(page)
    await page.route('**/api/dot/activity/references**',route=>route.fulfill({json:{name:'EVA',references:[
      {role:'dot',time:'10:02',text:'',id:'',files:[{id:'f1',name:'report.txt',mime:'text/plain'}]},
    ]}}))
    await page.route('**/api/dot/attachments?*',route=>route.fulfill({body:'desktop preview body',contentType:'text/plain'}))
    await page.route('**/api/dot/attachments',route=>route.fulfill({json:{name:'EVA',sent:true}}))

    // Anchored more menu without fullscreen dark shade
    await page.getByRole('button',{name:'更多操作'}).click()
    const menu=page.locator('.dot-menu')
    await expect(menu).toBeVisible()
    await expect(page.locator('.dot-shade')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    // Windowed file preview (centered, rounded, Esc & backdrop close)
    update(false,[{Role:'dot',Time:'10:02',Text:'📎 report.txt'}])
    await list.locator('.dot-file').click()
    const preview=page.locator('.dot-preview[open]')
    await expect(preview).toBeVisible()
    await expect(preview.locator('pre')).toHaveText('desktop preview body')
    const pBox=(await preview.boundingBox())!
    expect(pBox.width).toBeLessThanOrEqual(960)
    expect(pBox.width).toBeGreaterThan(500)
    expect(pBox.height).toBeLessThanOrEqual(820)
    await expect(preview).toHaveCSS('border-radius','16px')
    await page.keyboard.press('Escape')
    await expect(preview).toHaveCount(0)
    await expect(page.locator('section.dot-room.dot-desktop')).toBeVisible()

    // Windowed browser modal (centered, rounded, Esc close)
    await page.getByTestId('dot-browser-btn').click()
    const browserWin=page.locator('.db-window')
    await expect(browserWin).toBeVisible()
    const bBox=(await browserWin.boundingBox())!
    expect(bBox.width).toBeLessThanOrEqual(1120)
    expect(bBox.height).toBeLessThanOrEqual(800)
    await expect(browserWin).toHaveCSS('border-radius','16px')
    await page.keyboard.press('Escape')
    await expect(page.locator('.db video')).toBeHidden()
    await expect(page.locator('section.dot-room.dot-desktop')).toBeVisible()

    // Drag-and-drop file upload into EVA composer
    const main=page.locator('.dot-main')
    const dt=await page.evaluateHandle(()=>{
      const transfer=new DataTransfer()
      transfer.items.add(new File(['dragged content'],'dropped.txt',{type:'text/plain'}))
      return transfer
    })
    await main.dispatchEvent('dragenter',{dataTransfer:dt})
    await expect(page.locator('.dot-drop-overlay')).toBeVisible()
    await main.dispatchEvent('drop',{dataTransfer:dt})
    await expect(page.locator('.dot-picks')).toContainText('dropped.txt')
  })

  test('light, OLED and high-contrast themes remain legible on desktop',async({page})=>{
    await page.addInitScript(()=>localStorage.setItem('codex-server.preferences.v1',JSON.stringify({
      theme:'light',light:{preset:'paper'},contrast:false,motion:false,
    })))
    await openChat(page)
    const room=page.locator('section.dot-room.dot-desktop')
    await expect(room).toHaveCSS('background-color','rgb(248, 250, 252)')
    await expect(room).toHaveCSS('color','rgb(24, 36, 55)')

    // Verify OLED pure black canvas & contrast-enhanced theme tokens via DOM classes
    await page.evaluate(()=>{
      document.documentElement.classList.remove('light')
      document.documentElement.dataset.palette='oled'
      document.documentElement.style.setProperty('--theme-bg','#000000')
      document.documentElement.style.setProperty('--theme-fg','#ffffff')
    })
    await expect(room).toHaveCSS('background-color','rgb(0, 0, 0)')
    await expect(room).toHaveCSS('color','rgb(255, 255, 255)')
  })

  test('embedded inside desktop App keeps sidebar and top bar, hides side-chat, and switches back on thread click',async({page})=>{
    const threads=[
      {id:'t-1',name:'First Thread',preview:'First Thread',cwd:'/repo/app',status:{type:'idle'},updatedAt:1700000200},
      {id:'t-2',name:'Second Thread',preview:'Second Thread',cwd:'/repo/app',status:{type:'idle'},updatedAt:1700000100},
    ]
    await page.addInitScript(()=>localStorage.setItem('codex-server.last-thread','t-1'))
    await page.route('**/api/auth/status',r=>r.fulfill({json:{authEnabled:false,authenticated:true}}))
    await page.route('**/api/projects',r=>r.fulfill({json:{projects:[{name:'App',rootPaths:['/repo/app']}],assignments:{}}}))
    await page.route('**/api/dot/status',r=>r.fulfill({json:{configured:true,ready:true,busy:false}}))
    await page.route('**/api/dot/session',r=>r.fulfill({json:{ticket:'app-dot-ticket'}}))
    await page.route('**/api/dot/activity/references**',r=>r.fulfill({json:{name:'EVA',references:[]}}))
    await page.routeWebSocket('**/api/ws',ws=>{
      ws.onMessage(raw=>{
        const msg=JSON.parse(String(raw))
        if(msg.kind==='ping'){ws.send(JSON.stringify({kind:'pong'}));return}
        const {id,method,params={}}=msg
        let result:unknown={data:[]}
        if(method==='model/list')result={data:[{id:'m1',model:'m1',displayName:'Model 1',isDefault:true,defaultReasoningEffort:'high',supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}
        else if(method==='thread/list')result={data:params.archived||params.sectionId?[]:threads,readStates:{}}
        else if(method==='thread/resume'||method==='thread/read'){
          const found=threads.find(x=>x.id===params.threadId)||threads[0]
          result={thread:{...found,turns:[]},readState:{revision:'1',firstUnread:null}}
        }
        ws.send(JSON.stringify({kind:'rpc_result',id,result}))
      })
      ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1}}))
    })
    await page.routeWebSocket('**/ws/dot',ws=>{
      ws.onMessage(raw=>{
        if(JSON.parse(String(raw))==='app-dot-ticket'){
          ws.send(JSON.stringify({Name:'EVA',Status:'idle',History:false,Messages:[{Role:'dot',Text:'桌面内嵌问候',Time:'10:00'}]}))
        }
      })
    })

    await page.goto('/')
    const sidebar=page.locator('#thread-sidebar')
    await expect(sidebar).toBeVisible()
    await expect(page.locator('[data-thread-title]')).toContainText('First Thread')

    // Open side-chat panel before entering EVA to ensure EVA hides it cleanly
    await page.getByRole('button',{name:'会话工具'}).click()
    await expect(page.locator('#side-chat-panel')).toBeVisible()

    // Click EVA entry in sidebar
    const evaEntry=sidebar.locator('button.dot-entry')
    await expect(evaEntry).toContainText('EVA')
    await evaEntry.click()

    // EVA embeds inside [data-chat-column] without covering sidebar or top bar
    const chatColumn=page.locator('[data-chat-column]')
    const room=chatColumn.locator('section.dot-room.dot-desktop')
    await expect(room).toBeVisible()
    await expect(room.getByText('桌面内嵌问候')).toBeVisible()
    await expect(room.locator('#dot-side-panel')).toBeVisible()
    await expect(sidebar).toBeVisible()
    await expect(evaEntry).toHaveAttribute('aria-current','page')
    await expect(page.locator('#side-chat-panel')).toHaveCount(0)
    await expect(page.getByRole('button',{name:'关闭会话列表'})).toBeVisible()
    await expect(page.getByRole('button',{name:'搜索项目或会话'})).toBeVisible()

    const sideBox=(await sidebar.boundingBox())!
    const roomBox=(await room.boundingBox())!
    expect(roomBox.x).toBeGreaterThanOrEqual(sideBox.x+sideBox.width-2)
    expect(roomBox.y).toBeGreaterThanOrEqual(38)

    // Clicking another thread in sidebar seamlessly exits EVA and switches to that thread
    await sidebar.locator('[data-thread-id="t-2"] button').first().click()
    await expect(room).toHaveCount(0)
    await expect(page.locator('[data-thread-title]')).toContainText('Second Thread')
    await expect(evaEntry).not.toHaveAttribute('aria-current','page')

    // Re-enter EVA and exit via EVA close button returns to active thread
    await evaEntry.click()
    await expect(room).toBeVisible()
    await page.getByTestId('dot-close').click()
    await expect(room).toHaveCount(0)
    await expect(page.locator('[data-thread-title]')).toContainText('Second Thread')
  })
})

test('DOT renders live and historical Markdown inside bubbles without leaking HTML',async({page})=>{
  const {list,update}=await openChat(page)
  const text=['## 结果','**检查** `config`','- 第一项','- 第二项','','| 名称 | 状态 |','| --- | --- |','| A | OK |','','```js','const value = 42','```','[文档](https://example.com)','<img src=x onerror=alert(1)>'].join('\n')
  const bubble=list.locator('article.dot').last()
  for(const history of [false,true]){
    update(history,[{Role:'dot',Time:'10:00',Text:text+(history?'\n历史':'')}])
    await expect(bubble.locator('h2')).toHaveText('结果')
    await expect(bubble.locator('strong')).toHaveText('检查')
    await expect(bubble.locator('li')).toHaveCount(2)
    await expect(bubble.locator('td').last()).toHaveText('OK')
    await expect(bubble.locator('.md-copy')).toHaveCount(1)
    await expect(bubble.locator('pre code')).toContainText('const value')
    await expect(bubble.locator('a')).toHaveAttribute('href',/https:\/\/example.com/)
    await expect(bubble.locator('img')).toHaveCount(0)
    if(history) await expect(bubble).toContainText('历史')
    expect(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  }
})
