import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

function model(model: string, displayName: string, efforts: string[]) {
  return { id: model, model, displayName, defaultReasoningEffort: efforts.at(-1),
    supportedReasoningEfforts: efforts.map(reasoningEffort => ({ reasoningEffort })) }
}

async function openApp(page: Page, long = false, multi = false, branch?: () => string, historyGate?: Promise<void>, projects: Array<{name:string;rootPaths:string[]}> = [], savedUsage?:unknown) {
  const models = [
    { ...model('one', 'Model with a very long display name for mobile screens', ['low','medium','high']), isDefault: true },
    { ...model('two', 'Fast model', ['low','medium','high','xhigh']), additionalSpeedTiers:['fast'], serviceTiers:[{id:'priority',name:'Fast'}] },
    model('three', 'Even model', ['minimal','low','high','xhigh']),
    model('four', 'Fixed model', ['high']),
    model('five', 'Plain model', []),
  ]
  const thread = { id:'test', preview:'History', cwd:'/demo', status:{type:'idle'}, turns:long?[{id:'a',status:'inProgress',items:[{type:'agentMessage',id:'b',text:'Long history '.repeat(500)}]}]:[], updatedAt:1700000000 }
  const other={...thread,id:'other',preview:'Other'}
  const resetsAt = Math.floor(Date.now()/1000)+3600
  const rateLimits = {limitId:'codex', primary:{windowDurationMins:10080,usedPercent:35,resetsAt},
    secondary:{windowDurationMins:300,usedPercent:18,resetsAt}}
  const turns: unknown[] = []
  const started: unknown[] = []
  let pinMode = 0, pinReads = 0
  let reads = 0
  const config:Record<string,string>={model:'one',model_reasoning_effort:'high'}
  const edits:unknown[]=[]
  let socket: WebSocketRoute
  let connections=0, probes=0, silent=false
  await page.addInitScript(() => localStorage.setItem('codex-server.last-thread','test'))
  await page.route(/^https?:\/\/[^/]+\/api\//, route => route.fulfill({json:{authEnabled:false, configured:false,projects,assignments:{}}}))
  if (branch) await page.route('**/api/git/branch?*', route => {
    const id = new URL(route.request().url()).searchParams.get('threadId')
    return route.fulfill({json:{branch:id === 'test' ? branch() : ''}})
  })
  await page.route('**/api/dot/status',route=>route.fulfill({json:{configured:true,ready:true}}))
  await page.routeWebSocket('**/ws/dot', ws => ws.close())
  await page.routeWebSocket('**/api/ws', ws => {
    socket = ws
    connections++
    ws.onMessage(async raw => {
      if (JSON.parse(raw.toString()).kind === 'ping') {
        probes++
        if (!silent) ws.send(JSON.stringify({kind:'pong'}))
        return
      }
      if (silent && connections===1) return
      const {id,method,params} = JSON.parse(raw.toString())
      let result: unknown = {data:[]}
      switch (method) {
        case 'account/read': result={account:{email:'demo@example.org',planType:'plus'}}; break
        case 'config/read': result={config,origins:{}}; break
        case 'config/value/write': config[params.keyPath]=params.value; edits.push(params); break
        case 'config/batchWrite': edits.push(params); for(const edit of params.edits) config[edit.keyPath]=edit.value; break
        case 'model/list': result={data:models}; break
        case 'thread/list':
          if (params.sectionId && pinMode) {
            if (pinMode === 1) {
              result={data:[{...thread,section:{id:params.sectionId}}]}
              break
            }
            pinReads++
            ws.send(JSON.stringify({kind:'rpc_result',id,error:{code:-1,message:'temporary'}}))
            return
          }
          result={data:params.archived || params.attachedToThreadId ? [] : multi ? [thread,other] : [thread]}; break
        case 'thread/resume':
        case 'thread/read':
          if (params.threadId === 'other' && historyGate) await historyGate
          result={thread:params.threadId==='other'?other:thread,savedUsage}; break
        case 'account/rateLimits/read': reads++; result={rateLimits}; break
        case 'thread/start': {
          started.push(params)
          const created = { id: 'created-' + started.length, preview: '', cwd: params.cwd, status: { type: 'idle' }, turns: [], updatedAt: Math.floor(Date.now() / 1000) }
          result = { thread: created }
          break
        }
        case 'turn/start':
          turns.push(params)
          result={turn:{id:String(turns.length),status:'completed',items:[]}}
      }
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1,deviceName:'Test-PC'}}))
  })
  await page.goto('/')
  const trigger = page.getByTestId('model-picker-trigger')
  const sheet = page.getByTestId('model-picker-sheet')
  await expect(trigger).toBeVisible()
  return {trigger,sheet,turns,started,edits, setPinMode:(mode:number)=>{pinMode=mode}, pinReads:()=>pinReads,
    connections:()=>connections, probes:()=>probes, mute:()=>{silent=true},
    disconnect:()=>socket.close(),
    status:(connected:boolean)=>socket.send(JSON.stringify({kind:'status',status:{connected,epoch:1}})),
    notify:(method:string,params:unknown)=>socket.send(JSON.stringify({kind:'notification',method,params})),delta:()=>socket.send(JSON.stringify({kind:"notification",method:"item/agentMessage/delta",params:{threadId:"test",turnId:"a",itemId:"b",delta:" resumed"}})),reads:()=>reads, update:(weeklyOnly=false)=>socket.send(JSON.stringify({
    kind:'notification', method:'account/rateLimits/updated',
    params:{rateLimits:{...rateLimits,secondary:weeklyOnly?null:{...rateLimits.secondary,usedPercent:59}}}
  }))}
}

test('dismiss returns to dot, selecting a thread leaves dot', async ({page}) => {
  await openApp(page)
  const menu=page.getByRole('button',{name:'打开会话列表'})
  await menu.click()
  const side=page.locator('aside').first()
  const header=side.locator(':scope > div').first()
  await expect(header.getByRole('button')).toHaveCount(2)
  await expect(header.getByRole('button',{name:'连接状态'})).toBeEnabled()
  await expect(header.getByTitle('刷新会话')).toBeEnabled()
  const footer=side.locator('footer')
  await expect(footer.getByRole('button',{name:'设置'})).toBeEnabled()
  await expect(footer).toContainText('Test-PC')
  await expect(footer).toContainText('WS · 127.0.0.1:19752')
  await side.locator('button:has(.lucide-chevron-right)').first().click()
  const room=page.locator('.dot-room')
  await room.getByTestId('dot-close').click()
  await page.mouse.click(380,350)
  await expect(room).toBeVisible()
  await room.getByTestId('dot-close').click()
  await page.getByRole('button',{name:'关闭会话列表'}).click({position:{x:380,y:350}})
  await expect(room).toBeVisible()
  await room.getByTestId('dot-close').click()
  await side.locator('[data-thread-id]').first().click()
  await expect(room).toBeHidden()
  await menu.click()
  await page.getByRole('button',{name:'关闭会话列表'}).click({position:{x:380,y:350}})
  await expect(room).toBeHidden()
})

test('effort and Fast reach the next normal and Plan turns', async ({page}) => {
  const {trigger,sheet,turns,reads,update} = await openApp(page)
  await expect.poll(reads).toBe(1)
  await trigger.click()
  await expect(sheet).toContainText('5 小时额度')
  await expect(sheet).toContainText('周额度')
  await expect(sheet).toContainText('剩余 82%')
  await expect(sheet).toContainText('剩余 65%')
  update()
  await expect(sheet).toContainText('剩余 41%')
  update(true)
  await expect(sheet).not.toContainText('5 小时额度')
  await expect(sheet).toContainText('剩余 65%')
  const slider = sheet.locator('.mp-fold:not([inert])').getByRole('slider')
  const fast = sheet.locator('.mp-fold:not([inert])').getByRole('switch')
  await expect(slider).toHaveValue('2')
  await expect(fast).toHaveCount(0)
  await sheet.getByText('Fast model').click()
  await expect(slider).toHaveValue('1')
  await slider.press('ArrowRight')
  await fast.click()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(trigger).toContainText('高')
  async function send() {
    await page.locator('textarea:visible').fill('测试')
    await page.getByTitle('发送',{exact:true}).click()
  }
  await send()
  await expect.poll(()=>turns[0]).toMatchObject({model:'two', effort:'high',serviceTier:'priority'})
  await trigger.click()
  await expect(slider).toHaveValue('2')
  await expect(fast).toBeChecked()
  await sheet.getByText('Even model').click()
  await expect(slider).toHaveValue('1')
  await expect(fast).toHaveCount(0)
  await sheet.getByText('Fixed model').click()
  await expect(slider).toHaveCount(0)
  await sheet.getByText('Plain model').click()
  await expect(slider).toHaveCount(0)
  await sheet.getByText('Fast model').click()
  await expect(fast).not.toBeChecked()
  await expect(slider).toHaveValue('1')
  await page.mouse.click(4,4)
  await expect(sheet).toBeHidden()
  await trigger.click()
  const header = sheet.locator('header')
  await header.hover()
  const handle = (await header.boundingBox())!
  await page.mouse.move(handle.x + handle.width/2,handle.y+8)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width/2,handle.y+95,{steps:8})
  await page.mouse.up()
  await expect(sheet).toBeHidden()
  expect(reads()).toBe(1)
  await page.getByRole('button',{name:/默认/}).click()
  await send()
  await expect.poll(()=>turns[1]).toMatchObject({model:'two',effort:'medium',serviceTier:'default',
    collaborationMode:{mode:'plan',settings:{model:'two',reasoning_effort:'medium'}}})
})

for(const [width,height] of [[320,568],[390,844],[844,390],[390,360]]) {
  test('picker fits '+width+'x'+height, async ({page})=>{
    await page.setViewportSize({width,height})
    const {trigger,sheet} = await openApp(page)
    const clip = await page.locator('svg.lucide-paperclip').first().boundingBox()
    const name = await trigger.locator('span').first().boundingBox()
    expect(name!.x).toBeGreaterThan(clip!.x + clip!.width)
    expect(name!.y + name!.height/2).toBeCloseTo(clip!.y + clip!.height/2, 0)
    await expect(trigger).toBeInViewport({ratio:0.99})
    await expect(page.getByRole('button',{name:/默认/})).toBeInViewport({ratio:0.99})
    await trigger.click()
    await expect(sheet).toBeInViewport({ratio:0.99})
    await sheet.getByText('Fast model').click()
    const slider = sheet.locator('.mp-fold:not([inert])').getByRole('slider')
    await slider.press('Home')
    await expect(slider).toHaveValue('0')
    await slider.scrollIntoViewIfNeeded()
    const bounds = (await slider.boundingBox())!
    await page.mouse.move(bounds.x+5,bounds.y+bounds.height/2)
    await page.mouse.down()
    await page.mouse.move(bounds.x+bounds.width-5,bounds.y+bounds.height/2,{steps:8})
    await page.mouse.up()
    await expect(slider).toHaveValue('3')
    const week = sheet.getByText('剩余 65%')
    await week.scrollIntoViewIfNeeded()
    await expect(week).toBeInViewport()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.goBack()
    await expect(sheet).toBeHidden()
    await expect(trigger).toBeVisible()
  })
}

test('short upward scroll survives foreground stream updates', async ({page})=>{
  const {delta}=await openApp(page,true)
  const list=page.locator('.overflow-y-auto').filter({hasText:'Long history'}).last()
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState',{state:'frozen'})
  await cdp.send('Page.setWebLifecycleState',{state:'active'})
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(200)
  await list.evaluate(el=>{
    el.scrollTop-=36
    el.dispatchEvent(new Event('scroll'))
  })
  const before=await list.evaluate(el=>el.scrollTop)
  delta()
  await expect(list).toContainText('resumed')
  expect(await list.evaluate(el=>el.scrollTop)).toBe(before)
})

for (const action of ['reload','switch']) {
  test('effort survives '+action, async ({page})=>{
    const {trigger,sheet,turns}=await openApp(page,false,true)
    const slider=sheet.locator('.mp-fold:not([inert])').getByRole('slider')
    await trigger.click()
    await sheet.getByText('Fast model').click()
    await slider.press('ArrowLeft')
    if(action==='reload') await sheet.getByRole('switch').click()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    async function select(id:string){
      await page.getByRole('button',{name:'打开会话列表'}).click()
      await page.locator('[data-thread-id="'+id+'"]:visible').first().click()
    }
    if(action==='reload') await page.reload()
    else {
      await select('other')
      await trigger.click()
      await sheet.getByText('Even model').click()
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
      await select('test')
    }
    await expect(trigger).toContainText('Fast model',{timeout:2500})
    await expect(trigger).toContainText('低')
    await page.locator('textarea:visible').fill('test')
    await page.getByTitle('发送',{exact:true}).click()
    await expect.poll(()=>turns[0]).toMatchObject({threadId:'test',model:'two',effort:'low',serviceTier:'default'})
  })
}

test('settings navigation, device preferences and verified shared defaults',async({page})=>{
  const {edits,trigger}=await openApp(page)
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  const sheet=page.getByRole('dialog',{name:'设置'})
  await expect(sheet).toContainText('demo@example.org')
  const button=(name:string)=>sheet.getByRole('button',{name,exact:true})
  for(const name of ['常规','外观','用量','语言']) {
    await sheet.getByRole('button',{name:new RegExp('^'+name)}).click()
    await expect(sheet.locator('.pref-body h3').filter({hasText:'偏好设置'})).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sheet.getByText('偏好设置')).toBeVisible()
  }
  await button('外观').click()
  await sheet.getByRole('button',{name:'浅色',exact:true}).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.keyboard.press('Escape')
  await button('常规').click()
  await sheet.getByRole('switch',{name:/Enter/}).click()
  await page.goBack()
  await button('模型').click()
  await sheet.getByRole('button',{name:/默认模型/}).click()
  await sheet.locator('.pref-popup:popover-open').getByText('Fast model').click()
  await sheet.getByRole('switch').click()
  page.once('dialog',d=>d.accept())
  await button('保存默认设置').click()
  await expect(sheet.getByRole('status')).toHaveText('已保存')
  expect(edits).toHaveLength(1)
  expect(JSON.stringify(edits)).toContain('priority')
  await button('关闭菜单').click()
  await expect(sheet).toBeHidden()
  await expect(trigger).toContainText('Model with')
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/light/)
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('codex-server.preferences.v1')!).enter)).toBe(false)
})

test('general menus filter effort locally and confirm shared web search',async({page})=>{
  const {edits,trigger}=await openApp(page)
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  const sheet=page.locator('.pref-sheet')
  await sheet.getByRole('button',{name:'常规'}).click()
  await sheet.getByRole('button',{name:/起始页面/}).click()
  await sheet.locator('.pref-popup:popover-open').getByText('会话列表').click()
  await sheet.getByRole('button',{name:/可用推理强度/}).click()
  const menu=sheet.locator('.pref-popup:popover-open')
  await menu.getByRole('button',{name:'低',exact:true}).click()
  await expect(menu.getByRole('button',{name:'高',exact:true})).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  expect(edits).toHaveLength(0)
  await sheet.getByRole('button',{name:/网络搜索/}).click()
  page.once('dialog',d=>d.accept())
  await menu.getByText('实时搜索').click()
  await expect(sheet.getByRole('button',{name:/网络搜索/})).toContainText('实时搜索')
  expect(edits).toMatchObject([{keyPath:'web_search',value:'live'}])
  await sheet.getByRole('button',{name:'关闭菜单'}).click()
  await page.mouse.click(380,350)
  await trigger.click()
  await expect(page.locator('.mp-row[aria-expanded=true] + div input[type=range]')).toHaveAttribute('max','1')
})

test('branch stays below toolbar, refreshes and clears on thread change', async ({page})=>{
  let branch = 'feat/' + 'long-name-'.repeat(15)
  const {trigger} = await openApp(page,false,true,()=>branch)
  const label = page.getByTestId('git-branch')
  await expect(label).toHaveText(branch)
  const text = page.locator('textarea:visible')
  await text.fill('First line\nSecond line')
  for (const [width,height] of [[320,568],[390,844],[430,932],[844,390],[1280,800],[390,360]]) {
    await page.setViewportSize({width,height})
    const mode = page.getByRole('button',{name:/默认/})
    await expect(mode).toBeInViewport({ratio:0.99})
    const box = (await label.boundingBox())!
    const modeBox = (await mode.boundingBox())!
    expect(box.x).toBeGreaterThan(modeBox.x + modeBox.width)
    expect(box.y).toBeGreaterThan((await trigger.boundingBox())!.y)
    expect((await text.boundingBox())!.height).toBeGreaterThan(38)
    await expect(page.locator('svg.lucide-send').first()).toBeInViewport({ratio:0.99})
  }
  branch = 'main'
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await expect(label).toHaveText(branch)
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'打开会话列表'}).click()
  branch = 'feat/updated'
  await page.getByTitle('刷新会话').click()
  await expect(label).toHaveText(branch)
  await page.locator('[data-thread-id="other"]:visible').first().click()
  await expect(label).toHaveCount(0)
})

test('Plan withholds a premature proposal until the user responds', async ({page})=>{
  const {notify,turns}=await openApp(page)
  await page.getByRole('button',{name:/默认/}).click()
  await page.locator('textarea:visible').fill('Plan this')
  await page.locator('svg.lucide-send').first().click()
  await expect.poll(()=>turns.length).toBe(1)
  const question={type:'agentMessage',id:'q',delivery:'async',questions:[{title:'Choose layout?',options:['Compact','Wide']}]}
  const early={type:'plan',id:'p',text:'Premature proposal'}
  notify('turn/completed',{threadId:'test',turn:{id:'1',status:'completed',items:[question,early]}})
  await expect(page.getByText('Choose layout?').first()).toBeVisible()
  await expect(page.getByText('Premature proposal')).toHaveCount(0)
  await page.getByText('Compact',{exact:true}).first().click()
  await page.getByRole('button',{name:/提交/}).click()
  await expect.poll(()=>turns[1]).toMatchObject({collaborationMode:{mode:'plan',settings:{developer_instructions:null}},input:[{text:'Choose layout?\nCompact'}]})
  notify('turn/completed',{threadId:'test',turn:{id:'2',status:'completed',items:[{...early,id:'final',text:'Compact proposal'}]}})
  await expect(page.getByText('Compact proposal').first()).toBeVisible()
  await expect(page.getByText('Premature proposal')).toHaveCount(0)
})

test('composer expands above keyboard and briefly shows its own scroll thumb', async ({page})=>{
  await openApp(page)
  const field = page.locator('textarea:visible')
  const bar = page.locator('[data-composer] textarea + span')
  const card = page.locator('[data-composer]')
  await expect.poll(()=>field.evaluate(el=>el.clientHeight)).toBeGreaterThanOrEqual(34)
  await expect.poll(()=>card.evaluate(el=>el.offsetHeight)).toBeLessThanOrEqual(116)
  await field.fill('Long draft\n'.repeat(120))
  for (const height of [844,460,360,844]) {
    await page.setViewportSize({width:390,height})
    await expect.poll(()=>page.locator('[data-chat-history]').evaluate(el=>el.clientHeight)).toBeLessThan(36)
    await expect(page.locator('[data-composer]')).toBeInViewport({ratio:0.99})
    await expect.poll(()=>field.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true)
  }
  await field.evaluate(el=>{el.scrollTop=100})
  await expect(bar).toHaveCSS('opacity','1')
  await expect(bar).toHaveCSS('opacity','0')
  await field.fill('')
  await expect.poll(()=>field.evaluate(el=>el.clientHeight)).toBeLessThan(44)
})

test('context sheet shows tokens and live quota and dismisses on back', async ({page})=>{
  const {notify}=await openApp(page)
  const trigger=page.locator('[data-composer] button[aria-label^="上下文窗口"]')
  await trigger.click()
  const sheet=page.getByRole('dialog',{name:'上下文窗口'})
  await expect(sheet).toContainText('暂无用量数据')
  await expect(sheet).toContainText('82%')
  notify('thread/tokenUsage/updated',{threadId:'test',tokenUsage:{last:{totalTokens:195000},modelContextWindow:260000}})
  await expect(sheet.getByRole('progressbar')).toHaveAttribute('aria-valuenow','75')
  await expect(sheet).toContainText('65k')
  await page.goBack()
  await expect(sheet).toBeHidden()
  await page.setViewportSize({width:320,height:360})
  await trigger.click()
  await expect(sheet.locator('.model-limit').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

test('resume events keep thread titles stable and explicit renames still apply', async ({page})=>{
  const {notify}=await openApp(page)
  const header=page.locator('[data-chat-column] > header')
  await expect(header).toContainText('History')
  notify('thread/started',{thread:{id:'test',preview:'Submit',cwd:'/demo',updatedAt:1800000000,status:{type:'idle'}}})
  await page.getByRole('button',{name:'打开会话列表'}).click()
  const row=page.locator('[data-thread-id="test"]').first()
  await expect(row).toContainText('History')
  await expect(header).toContainText('History')
  notify('thread/name/updated',{threadId:'test',threadName:'Renamed'})
  await expect(row).toContainText('Renamed')
  await expect(header).toContainText('Renamed')
})

test('composer shows first visible text latency and streamed text speed per turn', async ({page})=>{
  await page.clock.install()
  const {notify,delta}=await openApp(page)
  const speed=page.getByTestId('reply-speed')
  await page.setViewportSize({width:320,height:568})
  notify('turn/started',{threadId:'test',turn:{id:'a',status:'inProgress',items:[]}})
  await expect(speed).toContainText('首字 —')
  delta()
  await expect(speed).toHaveText(/首字 [\d.]+s · 正文 — token\/s/)
  await page.clock.fastForward(200)
  delta()
  await expect(speed).toHaveText(/首字 [\d.]+s · 正文 [\d.]+ token\/s/)
  await expect(speed).toBeInViewport({ratio:0.99})
  const previous = await speed.innerText()
  notify('turn/completed',{threadId:'test',turn:{id:'a',status:'completed',items:[]}})
  notify('turn/started',{threadId:'test',turn:{id:'next',status:'inProgress',items:[]}})
  const rate = previous.split('正文 ')[1]
  await page.clock.fastForward(1200)
  await expect(speed).toHaveText(previous)
  const next = (delta:string) => notify('item/agentMessage/delta',{
    threadId:'test',turnId:'next',itemId:'second',delta,
  })
  next('hello')
  await expect(speed).not.toHaveText(previous)
  await expect(speed).toContainText('正文 '+rate)
  await page.clock.fastForward(500)
  next(' more'.repeat(100))
  await page.clock.fastForward(1500)
  next(' text'.repeat(200))
  await expect(speed).toContainText('正文 '+rate)
  await page.clock.fastForward(1200)
  await expect(speed).not.toContainText('正文 '+rate)
  const updated = await speed.innerText()
  next(' end')
  notify('turn/completed',{threadId:'test',turn:{id:'next',status:'completed',items:[]}})
  await page.clock.fastForward(1500)
  await expect(speed).toHaveText(updated)
  await page.clock.fastForward(1700)
  await expect(speed).not.toHaveText(updated)
})

test('composer status switches default on, collapse the row and persist', async ({page})=>{
  await openApp(page,false,true,()=> 'main')
  const row=page.getByTestId('composer-status')
  await expect(row.getByTestId('git-branch')).toHaveText('main')
  const card=page.locator('[data-composer]')
  const height=await card.evaluate(el=>el.offsetHeight)
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  const sheet=page.getByRole('dialog',{name:'设置'})
  await sheet.getByRole('button',{name:'常规',exact:true}).click()
  for (const name of ['模式切换','首字耗时与正文速度','Git 分支']) {
    const toggle=sheet.getByRole('switch',{name})
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    if (name!=='Git 分支') await expect(row.getByTestId('git-branch')).toHaveText('main')
  }
  await expect(row).toBeHidden()
  await expect.poll(()=>card.evaluate(el=>el.offsetHeight)).toBeLessThanOrEqual(height-28)
  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(row).toBeHidden()
})

test('brief socket loss silently resumes without blurring or moving the caret',async({page})=>{
  const {disconnect,reads}=await openApp(page)
  const field=page.locator('[data-composer] textarea')
  await field.fill('正在输入')
  await field.evaluate((el:HTMLTextAreaElement)=>{
    el.setSelectionRange(2,2)
    el.addEventListener('blur',()=>el.dataset.blurred='yes')
    new MutationObserver(()=>{
      if(document.body.textContent?.includes('重新连接中')) el.dataset.warned='yes'
    }).observe(document.body,{childList:true,subtree:true})
  })
  const before=reads()
  await disconnect()
  await expect.poll(reads).toBeGreaterThan(before)
  await expect(field).toBeFocused()
  await expect(field).not.toHaveAttribute('data-blurred','yes')
  await expect(field).not.toHaveAttribute('data-warned','yes')
  await page.keyboard.insertText('继续')
  await expect(field).toHaveValue('正在继续输入')
})

test('sustained upstream loss warns late, allows editing and never replays sends',async({page})=>{
  await page.clock.install()
  const {status,turns}=await openApp(page)
  const field=page.locator('[data-composer] textarea')
  const warning=page.locator('[data-connection]:visible')
  const send=page.locator('button:has(svg.lucide-send)').first()
  await field.fill('draft')
  status(false)
  await expect(send).toBeDisabled()
  await expect(warning).toBeHidden()
  await expect(field).toBeFocused()
  await field.press('Enter')
  await page.keyboard.insertText(' edited')
  await page.clock.fastForward(9000)
  await expect(warning).toHaveCount(0)
  await page.clock.fastForward(1500)
  await expect(warning).toHaveAttribute('data-connection','retrying')
  await expect(page.getByText('连接中断',{exact:true})).toHaveCount(0)
  await page.clock.fastForward(20500)
  await expect(warning).toHaveAttribute('data-connection','lost')
  await expect(warning).toHaveText('连接中断')
  await expect(field).toBeFocused()
  status(true)
  await expect(warning).toBeHidden()
  await expect(send).toBeEnabled()
  await expect(field).toHaveValue('draft edited')
  expect(turns).toHaveLength(0)
})

test('idle heartbeat recovers a silent open socket without losing input',async({page})=>{
  await page.clock.install()
  const {connections,probes,mute}=await openApp(page)
  const field=page.locator('[data-composer] textarea')
  await field.fill('keep me')
  mute()
  await page.clock.fastForward(22000)
  await expect.poll(probes).toBeGreaterThan(0)
  await page.clock.fastForward(12500)
  await expect.poll(connections).toBe(2)
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('keep me')
})

test('OLED surfaces use graphite without blue accents',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('codex-server.preferences.v1',JSON.stringify({
    dark:{preset:'oled'},motion:false,
  })))
  const {trigger,notify}=await openApp(page,true)
  notify('item/completed',{threadId:'test',turnId:'a',item:{type:'userMessage',id:'graphite',content:[{type:'text',text:'Test bubble'}]}})
  await expect(page.locator('.user-bubble')).toHaveCSS('background-color','rgb(22, 21, 26)')
  const card=page.locator('.composer-card')
  await expect(card).toHaveCSS('background-color','rgb(22, 21, 26)')
  await expect(card).toHaveCSS('border-top-color','rgb(41, 40, 45)')
  const check=async()=> {
    const blues=await page.evaluate(()=>{
      const ctx=document.createElement('canvas').getContext('2d')!
      const found=new Set<string>()
      for(const el of document.querySelectorAll('body *')){
        if (!el.getClientRects().length) continue
        const css=getComputedStyle(el)
        for(const value of [css.color,css.backgroundColor,css.borderTopWidth==='0px'?'':css.borderTopColor]){
          if(!value)continue
          ctx.clearRect(0,0,1,1)
          ctx.fillStyle=value
          ctx.fillRect(0,0,1,1)
          const [r,g,b,a]=ctx.getImageData(0,0,1,1).data
          if(a>0 && b>r+5 && b>=g) found.add(value+' '+el.tagName+'.'+el.getAttribute('class')?.slice(0,45))
        }
      }
      return [...found]
    })
    expect(blues).toEqual([])
  }
  await page.getByTestId('composer-status').getByRole('button').click()
  await check()
  await trigger.click()
  await check()
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await check()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  await page.getByRole('button',{name:'常规',exact:true}).click()
  const track=page.getByRole('switch',{name:'模式切换'}).locator('i')
  await expect(track).toHaveCSS('background-color','rgb(255, 255, 255)')
  expect(await track.evaluate(el=>getComputedStyle(el,'::after').backgroundColor)).toBe('rgb(17, 17, 17)')
  await check()
})

test('chat tools shows only side chat and dismisses without leaving chat', async ({ page }) => {
  await openApp(page)
  const trigger = page.getByRole('button', { name: '会话工具', exact: true })
  const dialog = page.getByRole('dialog', { name: '会话工具' })
  for (const width of [320, 390, 900]) {
    await page.setViewportSize({ width, height: 720 })
    await trigger.click()
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '支线提问', exact: true })).toBeEnabled()
    // Focusing the handle must not scroll the dialog during the slide-in.
    const offsets = await dialog.evaluate(async el => {
      const samples = [el.scrollTop]
      while (el.getAnimations({ subtree: true }).some(a => a.playState === 'running')) {
        await new Promise(requestAnimationFrame)
        samples.push(el.scrollTop)
      }
      return samples
    })
    expect(Math.max(...offsets)).toBe(0)
    const sheet = await dialog.locator('section').boundingBox()
    const header = await page.locator('[data-chat-column] > header').boundingBox()
    expect(sheet!.y).toBeCloseTo(header!.y + header!.height, 0)
    expect(sheet!.y + sheet!.height).toBeCloseTo(720, 0)
    if (width === 320) await page.keyboard.press('Escape')
    else if (width === 390) await page.goBack()
    else await page.mouse.click(10, 10)
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeVisible()
  }
})

test('opening a thread waits for history before showing the first-message hint', async ({page}) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await openApp(page, false, true, undefined, gate)
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.locator('[data-thread-id="other"]:visible').first().click()
  const history = page.locator('[data-chat-history]')
  await expect(history).toContainText('正在加载会话')
  await expect(history).not.toContainText('发送第一条消息')
  release()
  await expect(history).toContainText('发送第一条消息')
})

test('long user bubbles fade, expand on tap and copy the full source', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{
    writeText: async (text:string) => sessionStorage.setItem('bubble-copy',text),
  }}))
  const {notify} = await openApp(page,true)
  const text = '第一行\n' + '换行的长消息\n'.repeat(40) + '最后一行'
  notify('item/completed',{threadId:'test',turnId:'a',item:{type:'userMessage',id:'long',content:[{type:'text',text}]}})
  const bubble = page.locator('.user-bubble')
  const body = bubble.locator('.bubble-window')
  await expect(bubble).toHaveAttribute('aria-expanded','false')
  await expect(body).not.toHaveCSS('mask-image','none')
  expect(await body.evaluate(el => el.clientHeight <= innerHeight * .55 + 1)).toBe(true)
  await page.getByRole('button',{name:'复制消息',exact:true}).click()
  expect(await page.evaluate(() => sessionStorage.getItem('bubble-copy'))).toBe(text)
  await bubble.tap()
  await expect(bubble).toHaveAttribute('aria-expanded','true')
  await expect(body).toHaveCSS('mask-image','none')
  expect(await body.evaluate(el => el.clientHeight === el.scrollHeight)).toBe(true)
  await bubble.tap()
  await expect(bubble).toHaveAttribute('aria-expanded','false')
})

test('desktop has a single connection indicator and manual reconnect restores the session', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {status,connections}=await openApp(page)
  const indicator=page.locator('[data-connection]')
  await expect(indicator).toHaveCount(1)
  const before=connections()
  status(false)
  await expect(page.locator('button:has(svg.lucide-send)').first()).toBeDisabled()
  await indicator.click()
  await page.getByRole('button',{name:'立即重连'}).click()
  await expect.poll(connections).toBeGreaterThan(before)
  await expect(indicator).toHaveAttribute('data-connection','quiet')
  await expect(page.getByRole('dialog',{name:'连接状态'})).toHaveCount(0)
})

test('background pin sync failure leaves the pin section unchanged',async({page})=>{
  await page.setViewportSize({width:1280,height:800})
  const {setPinMode,pinReads}=await openApp(page)
  const empty=page.getByText('暂无置顶会话',{exact:true})
  await expect(empty).toBeVisible()
  setPinMode(1)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(empty).toHaveCount(0)
  const pins=page.locator('aside [aria-label="已置顶"]')
  await expect(pins.first()).toBeVisible()
  const before=await pins.count()
  setPinMode(2)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect.poll(pinReads).toBeGreaterThan(0)
  await expect(pins).toHaveCount(before)
  await expect(page.getByText(/置顶同步失败/)).toHaveCount(0)
})

test('desktop sidebar collapses, remembers its state and expands into search', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  await openApp(page)
  const side = page.locator('#thread-sidebar')
  const chat = page.locator('[data-chat-column]')
  const header = chat.locator(':scope > header')
  const title = header.locator('[data-thread-title]')
  await expect(header).toHaveCSS('height','40px')
  await expect(header).toHaveCSS('background-color',await side.evaluate(el=>getComputedStyle(el).backgroundColor))
  await expect(header).toHaveCSS('width','1280px')
  const settings = side.getByRole('button',{name:'设置',exact:true})
  await expect(settings).toHaveText('设置')
  await expect(side.locator('footer')).toContainText('Test-PC')
  await expect(header.getByRole('button',{name:'设置',exact:true})).toHaveCount(0)
  const box = (await settings.boundingBox())!
  expect(box.y + box.height).toBe(792)
  await settings.click()
  const sheet = page.getByRole('dialog',{name:'设置'})
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  const titleBox = await title.boundingBox()
  const before = await chat.evaluate(el=>el.clientWidth)
  const entries = side.locator('button').filter({has:page.locator('.dot-cloud, .lucide-clock-3')})
  await expect(entries).toHaveCount(2)
  for (const entry of await entries.all()) {
    await expect(entry).toHaveCSS('font-size','13px')
    await expect(entry).toHaveCSS('height','32px')
  }
  await chat.locator('button[aria-controls=thread-sidebar]').click()
  await expect(side).toBeHidden()
  expect((await title.boundingBox())!.x).toBeLessThan(titleBox!.x)
  expect((await title.boundingBox())!.y).toBe(titleBox!.y)
  expect((await title.boundingBox())!.height).toBe(titleBox!.height)
  await expect(chat.locator('[data-connection]')).toHaveCount(1)
  expect(await chat.evaluate(el=>el.clientWidth)).toBeGreaterThan(before)
  await page.reload()
  const expand = chat.locator('[aria-controls=thread-sidebar]')
  await expect(expand).toBeVisible()
  await expect(side).toBeHidden()
  await chat.getByRole('button',{name:'搜索项目或会话'}).click()
  await expect(side.locator('#thread-search')).toBeFocused()
  await chat.locator('button[aria-controls=thread-sidebar]').click()
  await expand.click()
  await expect(side).toBeVisible()
  await page.setViewportSize({width:390,height:844})
  await chat.getByRole('button',{name:'打开会话列表'}).click()
  await expect(entries.first()).toHaveCSS('height','40px')
})

test('desktop sidebar drag is bounded, persistent and resettable',async ({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await openApp(page)
  const side=page.locator('#thread-sidebar')
  const grip=side.getByRole('separator',{name:'侧栏宽度'})
  async function drag(dx:number) {
    const box=(await grip.boundingBox())!
    const x=box.x+box.width/2
    await page.mouse.move(x,300)
    await page.mouse.down()
    await page.mouse.move(x+dx,300,{steps:6})
    await page.mouse.up()
  }
  await expect(side).toHaveCSS('width','320px')
  const title=page.locator('[data-thread-title]')
  await expect(title).toContainText('demo')
  const aligned = async () => {
    const box=(await side.boundingBox())!
    expect((await title.boundingBox())!.x).toBeCloseTo(box.x+box.width+12,0)
    expect(box.y).toBe(40)
  }
  await aligned()
  await drag(-150)
  await expect(side).toHaveCSS('width','260px')
  await aligned()
  await drag(420)
  await expect(side).toHaveCSS('width','520px')
  await aligned()
  await page.setViewportSize({width:1024,height:800})
  await expect(side).toHaveCSS('width','460px')
  await aligned()
  await page.setViewportSize({width:1280,height:800})
  await expect(side).toHaveCSS('width','520px')
  await drag(-100)
  await page.reload()
  await expect(side).toHaveCSS('width','420px')
  await page.locator('[data-chat-column] [aria-controls=thread-sidebar]').click()
  await page.locator('[data-chat-column] [aria-controls=thread-sidebar]').click()
  await expect(side).toHaveCSS('width','420px')
  await grip.dblclick()
  await expect(side).toHaveCSS('width','320px')
  await grip.press('ArrowLeft')
  await expect(side).toHaveCSS('width','310px')
  await page.setViewportSize({width:390,height:844})
  await expect(grip).toBeHidden()
})

test('conversation actions anchor to desktop trigger and retain the mobile sheet', async ({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await openApp(page)
  const trigger=page.getByRole('button',{name:'会话操作'})
  const menu=page.getByRole('dialog',{name:'会话操作'})
  await trigger.click()
  const button=await page.locator('[aria-haspopup=dialog][aria-label="会话操作"]').boundingBox()
  const box=(await menu.boundingBox())!
  expect(box.width).toBe(184)
  expect(box.y).toBeCloseTo(button!.y+button!.height+5,0)
  expect(box.x+box.width).toBeCloseTo(button!.x+button!.width,0)
  expect(await menu.evaluate(el=>getComputedStyle(el,'::backdrop').backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  await expect(menu.locator('.thread-action').first()).toHaveCSS('height','31px')
  await expect(menu.locator('.thread-action').last()).toHaveText('删除')
  await menu.getByRole('button',{name:'复制',exact:true}).click()
  await expect(menu.getByText('复制标题')).toBeVisible()
  await page.keyboard.press('Escape')
  await menu.locator('.thread-action').first().click()
  await expect(menu.getByRole('textbox')).toBeFocused()
  await page.mouse.click(200,200)
  await expect(menu).toBeHidden()
  await page.setViewportSize({width:390,height:844})
  await trigger.click()
  await menu.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  const mobile=(await menu.boundingBox())!
  expect(mobile.width).toBe(390)
  expect(mobile.y+mobile.height).toBeCloseTo(844,0)
  await expect(menu.locator('.thread-action').nth(1)).toHaveText('删除')
})

test('desktop model picker anchors above composer with collapsible controls',async ({page})=>{
  await page.setViewportSize({width:1280,height:800})
  const {trigger,sheet}=await openApp(page)
  await trigger.click()
  await expect(sheet).toHaveCSS('width','332px')
  const anchor=(await trigger.boundingBox())!
  const menu=(await sheet.boundingBox())!
  expect(Math.abs(menu.x-anchor.x)).toBeLessThan(2)
  expect(menu.y+menu.height).toBeLessThan(anchor.y)
  await expect(sheet.locator('.model-usage')).toHaveCount(0)
  await sheet.locator('.mp-row').filter({has:page.locator('.lucide-check')}).click()
  await expect(sheet.getByRole('slider')).toBeVisible()
  await sheet.getByText('Fast model').click()
  await sheet.getByRole('switch').click()
  await sheet.getByText('查看用量').click()
  await expect(sheet).toContainText('剩余 82%')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

test('clicking + shows welcome screen lazily, reload keeps welcome screen, sending creates thread', async ({page})=>{
  await page.setViewportSize({width:1280,height:800})
  const {started,turns}=await openApp(page, false, false, undefined, undefined, [{name:'demo',rootPaths:['/demo']}])
  const header=page.locator('[data-chat-column] > header')
  await expect(header).toContainText('History')

  const plus=page.locator('button[title="在 /demo 中新建会话"]')
  await plus.click()

  expect(started).toHaveLength(0)
  const welcome=page.locator('[data-welcome-screen]')
  await expect(welcome).toBeVisible()
  await expect(welcome).toContainText('欢迎回来。您想从哪里继续？')
  await expect(welcome).toContainText('demo')
  await expect(header).toContainText('新建会话')
  expect(await page.evaluate(()=>localStorage.getItem('codex-server.last-thread'))).toBe('test')
  expect(await page.evaluate(()=>localStorage.getItem('codex-server.draft-cwd'))).toBe('/demo')

  const input=page.locator('[data-composer] textarea')
  await expect(input).toBeVisible()
  await expect(input).toBeEnabled()

  // Reloading while on the welcome screen stays on the welcome screen (never falls back to "继续对话"),
  // even if last-thread is empty or restore is disabled.
  await page.evaluate(()=>localStorage.removeItem('codex-server.last-thread'))
  await page.reload()
  await expect(welcome).toBeVisible()
  await expect(welcome).toContainText('欢迎回来。您想从哪里继续？')
  await expect(welcome).toContainText('demo')
  await expect(page.getByText('继续对话')).toHaveCount(0)
  expect(started).toHaveLength(0)

  // Selecting an existing thread clears the persisted draft-cwd.
  await page.locator('[data-thread-id="test"]').first().click()
  await expect(header).toContainText('History')
  expect(await page.evaluate(()=>localStorage.getItem('codex-server.draft-cwd'))).toBeNull()

  // Clicking + again and actually sending creates the thread via thread/start then turn/start.
  await plus.click()
  await expect(welcome).toBeVisible()
  await input.fill('Hello from welcome')
  await page.locator('[data-composer] button[title="发送"]').click()
  await expect(welcome).toHaveCount(0)
  expect(started).toHaveLength(1)
  expect((started[0] as {cwd:string}).cwd).toBe('/demo')
  expect(turns).toHaveLength(1)
  expect((turns[0] as {threadId:string}).threadId).toBe('created-1')
  expect(await page.evaluate(()=>localStorage.getItem('codex-server.last-thread'))).toBe('created-1')
  expect(await page.evaluate(()=>localStorage.getItem('codex-server.draft-cwd'))).toBeNull()
})

test('Android notification selects the target and shared text stays in draft', async ({page}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      CodexDevice:{postMessage(){}},
      CodexFiles:{postMessage(){}},
    })
  })
  const {turns} = await openApp(page,false,true)
  await page.waitForFunction(()=>typeof (window as any).CodexDevice.onmessage === 'function')
  await page.evaluate(()=>(window as any).CodexDevice.onmessage({data:'other'}))
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('codex-server.last-thread'))).toBe('other')
  const input = page.locator('textarea:visible').first()
  await input.fill('保留草稿')
  await page.evaluate(()=>{
    const port = (window as any).CodexFiles
    for (const message of [{type:'start'},{type:'end',text:'来自系统分享'}])
      port.onmessage({data:JSON.stringify(message)})
  })
  await expect(input).toHaveValue('保留草稿\n来自系统分享')
  expect(turns).toEqual([])
})

test('device sheet saves normalized origins and removes them without leaving chat',async({page})=>{
  await openApp(page)
  await page.getByRole('button',{name:'打开会话列表'}).click()
  const trigger=page.locator('aside footer').getByRole('button',{name:/Test-PC/})
  await trigger.click()
  const sheet=page.getByRole('dialog',{name:'连接设备'})
  const initialHeight=(await sheet.boundingBox())!.height
  await expect(sheet.getByText('在线',{exact:true})).toBeVisible()
  await sheet.getByText('新增设备').click()
  const add=page.getByRole('dialog',{name:'新增设备'})
  await expect(add.getByRole('heading')).toHaveText('Codex Server')
  await expect(add.getByText(/也可以使用局域网地址/)).toBeVisible()
  await add.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  expect(await add.boundingBox()).toMatchObject({x:0,y:0,...page.viewportSize()})
  await page.goBack()
  await expect(sheet).toBeVisible()
  await sheet.getByText('新增设备').click()
  await add.getByRole('textbox').fill('https://example.com/test')
  await add.getByRole('button',{name:'连接',exact:true}).click()
  await expect(add.getByRole('alert')).toBeVisible()
  await page.context().route('https://example.com/**',route=>route.fulfill({body:'test'}))
  await page.route('https://example.com/api/ping',route=>route.fulfill({
    json:{codexServer:true},headers:{'Access-Control-Allow-Origin':'*'}
  }))
  const opened=page.waitForEvent('popup')
  await add.getByRole('textbox').fill('https://Example.com:443/')
  await add.getByRole('button',{name:'连接',exact:true}).click()
  const other=await opened
  await expect(other).toHaveURL('https://example.com/')
  await other.close()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await trigger.click()
  await expect(sheet.getByRole('link')).toHaveAttribute('href','https://example.com')
  await expect(sheet.getByText('在线',{exact:true})).toHaveCount(2)
  expect((await sheet.boundingBox())!.height).toBeCloseTo(initialHeight,2)
  page.once('dialog',d=>d.accept())
  await sheet.getByRole('button',{name:'删除'}).click()
  await expect(sheet.getByRole('link')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(()=>localStorage.setItem('codex-server.devices.v1',
    JSON.stringify(Array.from({length:12},(_,i)=>'https://host'+i+'.example.com'))))
  await page.route('https://*.example.com/api/ping',route=>route.abort())
  await trigger.click()
  expect((await sheet.boundingBox())!.height).toBeCloseTo(initialHeight,2)
  await expect(sheet.getByText('离线',{exact:true})).toHaveCount(12)
  expect(await sheet.locator('.device-list').evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true)
  await expect(sheet.getByText('新增设备')).toBeInViewport()
})

test('mobile drawer and sheet use shared motion and respect reduced motion',async({page})=>{
  await openApp(page)
  const side=page.locator('#thread-sidebar')
  const trigger=page.getByRole('button',{name:'打开会话列表'})
  await trigger.click()
  await expect(side).toHaveCSS('transition-property','translate')
  await expect(side).toHaveCSS('transition-timing-function','cubic-bezier(0.16, 1, 0.3, 1)')
  const device=side.locator('footer').getByRole('button',{name:/Test-PC/})
  await device.click()
  const sheet=page.getByRole('dialog',{name:'连接设备'})
  await expect(sheet).toHaveCSS('animation-timing-function','cubic-bezier(0.16, 1, 0.3, 1)')
  await sheet.evaluate(el=>{
    el.dispatchEvent(new Event('cancel',{cancelable:true}))
    if (!el.hasAttribute('data-leaving')) throw Error('missing exit')
  })
  await expect(sheet).toHaveCount(0)
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect(side).toHaveCSS('transition-duration','0s')
  await device.click()
  await expect(sheet).toHaveCSS('animation-name','none')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('dismissed bottom sheets stay hidden until unmount without flashing back', async ({ page }) => {
  const { trigger } = await openApp(page)
  const watchNoFlicker = (selector: string) =>
    page.evaluate(async (sel) => {
      const el = document.querySelector<HTMLElement>(sel)
      if (!el) throw new Error('missing element ' + sel)
      const samples: { opacity: number; leaving: boolean }[] = []
      await new Promise<void>((resolve) => {
        const step = () => {
          if (!el.isConnected) { resolve(); return }
          samples.push({ opacity: parseFloat(getComputedStyle(el).opacity), leaving: el.hasAttribute('data-leaving') })
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
      return samples
    }, selector)

  // 1. ModelPicker sheet
  await trigger.click()
  const modelSheet = page.getByTestId('model-picker-sheet')
  await expect(modelSheet).toBeVisible()
  const modelWatch = watchNoFlicker('[data-testid="model-picker-sheet"]')
  await page.keyboard.press('Escape')
  const modelSamples = await modelWatch
  await expect(modelSheet).toHaveCount(0)
  // Once opacity drops below 0.5 during exit, it must never bounce back up before unmount.
  const modelMid = modelSamples.findIndex((s) => s.opacity < 0.5)
  if (modelMid >= 0) {
    expect(modelSamples.slice(modelMid).every((s) => s.opacity <= 0.5 && s.leaving)).toBe(true)
  }

  // 2. SettingsSheet (data-release-focus + data-exiting dialog)
  await page.getByRole('button', { name: '打开会话列表' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const prefs = page.getByRole('dialog', { name: '设置' })
  await expect(prefs).toBeVisible()
  const prefsWatch = watchNoFlicker('dialog.pref-sheet')
  await page.keyboard.press('Escape')
  const prefsSamples = await prefsWatch
  await expect(prefs).toHaveCount(0)
  const prefsMid = prefsSamples.findIndex((s) => s.opacity < 0.5)
  if (prefsMid >= 0) {
    expect(prefsSamples.slice(prefsMid).every((s) => s.opacity <= 0.5 && s.leaving)).toBe(true)
  }

  // 3. ChatTools mobile sheet (data-release-focus dialog + child .mp-sheet)
  await page.getByRole('button', { name: '关闭会话列表' }).click({ position: { x: 380, y: 100 } })
  await page.getByRole('button', { name: '会话工具', exact: true }).click()
  const tools = page.getByRole('dialog', { name: '会话工具' })
  await expect(tools).toBeVisible()
  const toolsWatch = watchNoFlicker('.mp-sheet.chat-tools')
  await page.keyboard.press('Escape')
  const toolsSamples = await toolsWatch
  await expect(tools).toHaveCount(0)
  const toolsMid = toolsSamples.findIndex((s) => s.opacity < 0.5)
  if (toolsMid >= 0) {
    expect(toolsSamples.slice(toolsMid).every((s) => s.opacity <= 0.5 && s.leaving)).toBe(true)
  }

  // 4. ContextMeter mobile sheet
  await page.getByTestId('context-meter-trigger').click()
  const ctxSheet = page.getByTestId('context-meter-sheet')
  await expect(ctxSheet).toBeVisible()
  const ctxWatch = watchNoFlicker('[data-testid="context-meter-sheet"]')
  await page.keyboard.press('Escape')
  const ctxSamples = await ctxWatch
  await expect(ctxSheet).toHaveCount(0)
  const ctxMid = ctxSamples.findIndex((s) => s.opacity < 0.5)
  if (ctxMid >= 0) {
    expect(ctxSamples.slice(ctxMid).every((s) => s.opacity <= 0.5 && s.leaving)).toBe(true)
  }
})


test('Android device sheet receives live status and resolved session colors before opening', async ({page}) => {
  await page.addInitScript(() => {
    const messages:string[] = [];
    Object.assign(window, {messages, CodexHosts:{postMessage:(s:string)=>messages.push(s)}});
  });
  await openApp(page);
  await page.getByRole('button',{name:'打开会话列表'}).click();
  await page.evaluate(() => {
    const root = document.documentElement.style;
    root.setProperty('--theme-panel','color-mix(in srgb, black 100%, white)');
    root.setProperty('--theme-fg','#ffffff');
    root.setProperty('--theme-muted','#aaaaaa');
  });
  await page.locator('aside footer').getByRole('button',{name:/Test-PC/}).click();
  const messages:string[] = await page.evaluate(()=>(window as any).messages);
  expect(messages.some(m=>m.startsWith('socket:'))).toBe(true);
  expect(messages.slice(-2)).toEqual(['colors:0,16777215,11184810','open']);
});


test('restores context on open without sending a turn and accepts live updates', async ({page})=>{
  const {notify,turns}=await openApp(page,false,false,undefined,undefined,[],{last:{totalTokens:130000},modelContextWindow:260000})
  await page.locator('[data-composer] button[aria-label^="上下文窗口"]').click()
  const meter=page.getByRole('dialog',{name:'上下文窗口'}).getByRole('progressbar')
  await expect(meter).toHaveAttribute('aria-valuenow','50')
  expect(turns).toEqual([])
  notify('thread/tokenUsage/updated',{threadId:'test',tokenUsage:{last:{totalTokens:195000},modelContextWindow:260000}})
  await expect(meter).toHaveAttribute('aria-valuenow','75')
})
