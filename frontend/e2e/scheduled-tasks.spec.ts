import { expect, test, type Page } from '@playwright/test'
import type { Action, Task } from '../src/components/taskSchedule'

const fixture: Task = {
  id: 'first', name: '每日检查本地工作区的任务标题较长', prompt: '检查构建结果，汇报异常。', status: 'ACTIVE',
  kind: 'heartbeat', rrule:'RRULE:FREQ=DAILY;BYHOUR=2;BYMINUTE=30;BYSECOND=0', targetThreadId: 'parent',
  cwds: [], notificationPolicy:'', model:'', reasoningEffort:'', executionEnvironment:'',
  updatedAt: 12, nextRunAt: 1800000000000, lastRunAt: 1799900000000,
  runs:[{threadId:'parent',status:'MANUAL',createdAt:1799900000000}],
}

async function launch(page:Page, preset = 'oled', beforeClick?: () => Promise<void>, holdBackground = false) {
  let tasks = [fixture, { ...fixture, name:'单次提醒', id:'once', rrule:'FREQ=DAILY;BYHOUR=2;BYMINUTE=1;BYSECOND=45;UNTIL=20281228T000000Z' }]
  const calls: { action:Action, task:Task }[] = []
  await page.addInitScript(preset => {
    localStorage.setItem('codex-server.last-thread','parent')
    localStorage.setItem('codex-server.preferences.v1',JSON.stringify({theme:preset === 'paper' ? 'light' : 'dark',
      dark:{preset},light:{preset},motion:false}))
  },preset)
  await page.route(/^https?:\/\/[^/]+\/api\//, route => {
    if (!route.request().url().endsWith('/api/tasks')) return route.fulfill({json:{authEnabled:false,configured:false,projects:[],assignments:{}}})
    if (route.request().method() === 'GET') return route.fulfill({json:{tasks}})
    const {action,task} = route.request().postDataJSON()
    calls.push({action,task})
    if (task.name === 'conflict') return route.fulfill({status:409,json:{error:'任务已变化，请刷新后重试'}})
    if (action === 'delete') tasks = tasks.filter(t => t.id !== task.id)
    else if (action === 'save' && !task.id) tasks.push({...task,id:'new'})
    else if (action !== 'run') tasks = tasks.map(t => t.id !== task.id ? t : action === 'save' ? task : {...t,status:action === 'pause'?'PAUSED':'ACTIVE'})
    return route.fulfill({json:{message:'ok',threadId:action === 'run'?'parent':''}})
  })
  await page.routeWebSocket('**/api/ws', ws => {
    const thread = { id:'parent', name:'日常对话' + '长会话名称'.repeat(32), preview:'Hello', cwd:'D:/Demo', status:{type:'idle'}, turns:[] }
    ws.onMessage(msg => {
      const { id, method, params,kind } = JSON.parse(msg.toString())
      if (kind === 'ping') return ws.send(JSON.stringify({kind:'pong'}))
      let result:unknown = {data:[]}
      if (holdBackground && (method === 'model/list' || (method === 'thread/list' && params.archived))) return
      if (method === 'thread/list') result = {data:params.archived?[]:[thread]}
      if (method === 'thread/resume' || method === 'thread/read') result = {thread}
      if (method === 'config/read') result = {config:{},origins:{}}
      if (method === 'model/list') result = {data:[{id:'demo',model:'demo',displayName:'Demo',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({ kind:'status', status:{connected:true,epoch:1} }))
  })
  await page.goto('/')
  const entry = page.getByRole('button',{name:'定时任务',exact:true})
  if (page.viewportSize()!.width < 1024) await page.getByRole('button',{name:'打开会话列表'}).click()
  await beforeClick?.()
  await entry.click()
  const panel = page.getByRole('dialog',{name:'定时任务',exact:true})
  await expect(panel.locator('.task-list').getByText(fixture.name,{exact:true})).toBeVisible()
  return {panel,calls}
}

test('scheduled task search, switch, guarded run, restart and delete',async ({page}) => {
  const {panel,calls} = await launch(page)
  await panel.getByRole('searchbox').fill('每日')
  await expect(panel.getByRole('article')).toHaveCount(1)
  await expect(panel.getByText(/每天 02:30/)).toBeVisible()
  const toggle = panel.getByRole('switch')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  for (const label of ['立即运行','重启','删除']) {
    await panel.getByRole('button',{name:'更多操作'}).click()
    const sheet = panel.getByRole('dialog')
    await expect(sheet.getByText('管理权限')).toHaveCount(0)
    await sheet.getByRole('button',{name:label}).click()
    await sheet.getByRole('button',{name:label}).click()
    await expect(sheet).toHaveCount(0)
    if (label === '立即运行') await expect(panel.getByText('查看会话')).toBeVisible()
  }
  await expect(panel.getByText('没有匹配的任务')).toBeVisible()
  expect(calls.map(c => c.action)).toEqual(['pause','resume','run','restart','delete'])
})

test('task details, schedule, new chat settings and retained draft after conflict on narrow phone',async ({page}) => {
  await page.setViewportSize({width:320,height:660})
  const {panel,calls} = await launch(page,'paper')
  await panel.getByText(fixture.name,{exact:true}).click()
  await expect(panel.getByText('手动发起')).toBeVisible()
  await panel.getByRole('button',{name:'更多操作'}).click()
  await panel.getByRole('button',{name:'编辑任务'}).click()
  await panel.getByLabel('任务名称').fill('conflict')
  await panel.getByLabel('重复').selectOption('WEEKLY')
  await panel.getByRole('button',{name:'周三'}).click()
  await panel.getByLabel('通知').selectOption('failed_runs_only')
  await panel.getByRole('switch').click()
  await panel.getByLabel('模型').selectOption('demo')
  await panel.getByLabel('推理强度').selectOption('high')
  expect(await panel.locator('.task-editor').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.getByRole('alert')).toContainText('任务已变化')
  await panel.getByLabel('任务名称').fill('周报')
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.getByRole('heading',{name:'周报',exact:true})).toBeVisible()
  expect(calls.at(-1)?.task).toMatchObject({kind:'cron',targetThreadId:'',cwds:['D:/Demo'],notificationPolicy:'failed_runs_only',
    model:'demo',reasoningEffort:'high',executionEnvironment:'local',updatedAt:12,
    rrule:'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=2;BYMINUTE=30;BYSECOND=0'})
})

test('task edit preserves bounded rules, desktop creates a separate task',async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  let historyBefore = 0
  const {panel,calls} = await launch(page,'codex', async () => {
    historyBefore = await page.evaluate(() => history.length)
  })
  // Desktop auto-selects first task and does not push history state
  await expect(panel.getByRole('heading',{name:fixture.name,exact:true})).toBeVisible()
  expect(await page.evaluate(() => history.state?.scheduledTasks ?? false)).toBe(false)
  expect(await page.evaluate(() => history.length)).toBe(historyBefore)

  await panel.locator('.task-list').getByText('单次提醒',{exact:true}).click()
  await expect(panel.getByRole('heading',{name:'单次提醒',exact:true})).toBeVisible()
  await panel.getByRole('button',{name:'更多操作'}).click()
  await panel.getByRole('button',{name:'编辑任务'}).click()
  await expect(panel.getByLabel('重复')).toHaveValue('DAILY')
  await expect(panel.locator('input[type=date]')).toBeVisible()
  await panel.getByLabel('说明').fill('新说明')
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.getByText('新说明')).toBeVisible()
  expect(calls[0].task.rrule).toContain('BYSECOND=45;UNTIL=')

  await panel.getByRole('button',{name:'新建任务'}).click()
  await panel.getByLabel('任务名称').fill('新的提醒')
  await panel.getByLabel('说明').fill('通知我')
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.locator('.task-list').getByText('新的提醒',{exact:true})).toBeVisible()
  await expect(panel.getByRole('heading',{name:'新的提醒',exact:true})).toBeVisible()
  expect(calls[1].task).toMatchObject({id:'',targetThreadId:'parent',kind:'heartbeat'})

  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button',{name:'定时任务',exact:true})).toBeFocused()
})

test('mobile editor keeps long targets and save inside the viewport', async ({page}) => {
  await page.setViewportSize({width: 360,height: 760})
  const {panel} = await launch(page)
  await panel.getByText(fixture.name,{exact:true}).click()
  await panel.getByRole('button',{name:'更多操作'}).click()
  await panel.getByRole('button',{name:'编辑任务'}).click()
  const form = panel.locator('.task-editor')
  const fits = () => form.evaluate(el => [el,el.parentElement!].every(box => box.scrollWidth <= box.clientWidth))
  await expect.poll(fits).toBe(true)
  await panel.getByLabel('重复').selectOption('MINUTELY')
  await panel.locator('.te-target > button').click()
  await panel.getByRole('searchbox',{name:'搜索'}).fill('日常')
  await panel.locator('.te-results button').click()
  await expect.poll(fits).toBe(true)
  await panel.getByLabel('说明').fill('长说明'.repeat(500))
  await page.setViewportSize({width: 320,height: 350})
  await expect.poll(fits).toBe(true)
  await expect(panel.getByRole('button',{name:'保存'})).toBeInViewport({ratio:1})
  await panel.getByRole('switch').scrollIntoViewIfNeeded()
  await expect(panel.getByRole('switch')).toBeInViewport({ratio:1})
})

test('edit in place on mobile', async ({page}) => {
  await page.setViewportSize({width:320,height:660})
  const {panel,calls} = await launch(page)
  await panel.getByText(fixture.name,{exact:true}).click()
  await panel.getByRole('button',{name:'任务名称'}).click()
  await expect(panel.getByText('保存',{exact:true})).toBeDisabled()
  await panel.getByLabel('任务名称').fill('每日总结')
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.getByRole('heading',{name:'每日总结',exact:true})).toBeVisible()
  const card = panel.locator('.task-fields')
  await card.click()
  await panel.getByLabel('重复').selectOption('WORKDAYS')
  await expect(panel.getByText('保存',{exact:true})).toBeEnabled()
  expect(await panel.locator('.task-detail').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await panel.getByLabel('执行方式').selectOption('cron')
  await panel.locator('.te-model').click()
  await panel.getByRole('button',{name:'Demo',exact:true}).click()
  await expect(panel.locator('.te-model')).toContainText('Demo')
  await panel.getByText('取消',{exact:true}).click()
  await card.click()
  await expect(panel.getByLabel('重复')).toHaveValue('DAILY')
  await card.click()
  await panel.getByRole('button',{name:'编辑',exact:true}).click()
  await panel.getByLabel('说明').fill('新的说明')
  await panel.getByText('保存',{exact:true}).click()
  await expect(panel.getByText('新的说明')).toBeVisible()
  expect(calls).toHaveLength(2)
  expect(calls[1].task).toMatchObject({name:'每日总结',prompt:'新的说明',rrule:fixture.rrule})
})

test('visual deadline preserves seconds and UTC at phone width', async ({page}) => {
  await page.setViewportSize({width:320,height:690})
  const {panel,calls} = await launch(page)
  await panel.getByText('单次提醒',{exact:true}).click()
  await panel.locator('.task-fields').click()
  const form = panel.locator('.te-settings')
  await expect(form.locator('input[type=time]').first()).toHaveValue('02:01:45')
  await expect(form.locator('code')).toBeHidden()
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await form.getByLabel('重复').selectOption('HOURLY')
  await expect(form.locator('input[type=date]')).toBeVisible()
  await form.getByLabel('重复').selectOption('DAILY')
  await form.locator('input[type=time]').first().fill('02:38:56')
  await form.locator('input[type=date]').fill('2029-01-02')
  await form.locator('input[type=time]').last().fill('02:43:56')
  await form.getByText('保存',{exact:true}).click()
  await expect(form).toHaveCount(0)
  const utc = await page.evaluate(() => new Date('2029-01-02T02:43:56').toISOString().replace(/[-:]/g,'').replace('.000',''))
  expect(calls[0].task.rrule).toBe('FREQ=DAILY;BYHOUR=2;BYMINUTE=38;BYSECOND=56;UNTIL='+utc)
})

test('status badges, workdays normalization, invalid schedule guard, and non-blocking inline edit', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const expiredTask: Task = {
    ...fixture,
    id: 'expired',
    name: '已过期续跑任务',
    rrule: 'FREQ=DAILY;BYHOUR=2;BYMINUTE=38;BYSECOND=56;UNTIL=20200101T000000Z',
    nextRunAt: null,
    runs: [
      { threadId: 'parent', status: 'COMPLETED', createdAt: 1799900000000 },
      { threadId: 'parent', status: 'FAILED', createdAt: 1799800000000 },
      { threadId: 'parent', status: 'PENDING_REVIEW', createdAt: 1799700000000 },
    ],
  }
  const pausedTask: Task = {
    ...fixture,
    id: 'paused-cron',
    name: '工作日巡检',
    status: 'PAUSED',
    kind: 'cron',
    targetThreadId: '',
    cwds: ['D:/Demo'],
    executionEnvironment: 'worktree',
    model: 'demo',
    reasoningEffort: 'high',
    rrule: 'FREQ=WEEKLY;BYDAY=FR,MO,WE,TU,TH;BYHOUR=9;BYMINUTE=0;BYSECOND=0',
    nextRunAt: null,
  }
  await page.addInitScript(() => {
    localStorage.setItem('codex-server.last-thread','parent')
    localStorage.setItem('codex-server.preferences.v1',JSON.stringify({theme:'dark',dark:{preset:'oled'},light:{preset:'paper'},motion:false}))
  })
  await page.route(/^https?:\/\/[^/]+\/api\//, route => {
    if (!route.request().url().endsWith('/api/tasks')) return route.fulfill({json:{authEnabled:false,configured:false,projects:[],assignments:{}}})
    if (route.request().method() === 'GET') return route.fulfill({json:{tasks:[expiredTask, pausedTask]}})
    return route.fulfill({json:{message:'ok',threadId:''}})
  })
  await page.routeWebSocket('**/api/ws', ws => {
    const thread = { id:'parent', name:'日常对话', preview:'Hello', cwd:'D:/Demo', status:{type:'idle'}, turns:[] }
    ws.onMessage(msg => {
      const { id, method, params, kind } = JSON.parse(msg.toString())
      if (kind === 'ping') return ws.send(JSON.stringify({kind:'pong'}))
      let result:unknown = {data:[]}
      if (method === 'thread/list') result = {data:params.archived?[]:[thread]}
      if (method === 'thread/resume' || method === 'thread/read') result = {thread}
      if (method === 'config/read') result = {config:{},origins:{}}
      if (method === 'model/list') result = {data:[{id:'demo',model:'demo',displayName:'Demo Model',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({ kind:'status', status:{connected:true,epoch:1} }))
  })
  await page.goto('/')
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'定时任务',exact:true}).click()
  const panel = page.getByRole('dialog',{name:'定时任务',exact:true})
  await expect(panel.getByText('已过期', {exact:true})).toBeVisible()
  await expect(panel.getByText('已暂停', {exact:true})).toBeVisible()
  await expect(panel.getByText(/每个工作日 09:00/)).toBeVisible()

  // Search clear button works
  const search = panel.getByRole('searchbox')
  await search.fill('巡检')
  await expect(panel.getByRole('article')).toHaveCount(1)
  await panel.getByRole('button',{name:'清除搜索'}).click()
  await expect(panel.getByRole('article')).toHaveCount(2)

  // Editing from list menu and pressing Back returns to list, not detail
  await panel.getByRole('article').first().getByRole('button',{name:'更多操作'}).click()
  await panel.getByRole('button',{name:'编辑任务'}).click()
  await expect(panel.getByRole('heading',{name:'编辑任务'})).toBeVisible()
  // Clearing interval prevents saving and never produces NaN/empty interval
  await panel.getByLabel('重复').selectOption('MINUTELY')
  await panel.getByLabel('间隔').fill('')
  await expect(panel.getByRole('button',{name:'保存'})).toBeDisabled()
  await panel.getByLabel('间隔').fill('15')
  await expect(panel.getByRole('button',{name:'保存'})).toBeEnabled()
  // Revert to original so leaving does not prompt confirm, or accept confirm
  page.once('dialog', d => d.accept())
  await panel.getByRole('button',{name:'返回'}).click()
  await expect(panel.getByRole('searchbox')).toBeVisible()

  // Detail view shows localized run statuses and allows opening More menu while inline settings is clean
  await panel.getByText('已过期续跑任务',{exact:true}).click()
  await expect(panel.getByText('已完成',{exact:true})).toBeVisible()
  await expect(panel.getByText('失败',{exact:true})).toBeVisible()
  await expect(panel.getByText('待查看',{exact:true})).toBeVisible()
  await panel.locator('.task-fields').click()
  await expect(panel.locator('.te-settings')).toBeVisible()
  await expect(panel.getByRole('button',{name:'更多操作'})).toBeEnabled()
  await panel.getByRole('button',{name:'更多操作'}).click()
  await expect(panel.getByRole('button',{name:'编辑任务'})).toBeVisible()
  await panel.getByRole('button',{name:'关闭'}).click()

  // Worktree cron detail displays model displayName, environment and desktop-only hint
  await panel.getByRole('button',{name:'返回'}).click()
  await panel.getByText('工作日巡检',{exact:true}).click()
  await expect(panel.locator('.task-fields')).toContainText('Demo Model')
  await expect(panel.locator('.task-fields')).toContainText('Git 工作树')
  await expect(panel.getByText('工作树或多目录任务请在桌面端立即运行。')).toBeVisible()
})

test('preloads before opening, reuses the list and allows explicit refresh', async ({page}) => {
  let reads = 0
  page.on('request', req => {
    if (req.url().endsWith('/api/tasks') && req.method() === 'GET') reads++
  })
  const {panel} = await launch(page, 'oled', async () => {
    await expect.poll(() => reads).toBe(1)
  })
  await panel.getByRole('button',{name:'返回'}).click()
  await expect(panel).toHaveCount(0)
  await page.getByRole('button',{name:'定时任务',exact:true}).click()
  const refresh = panel.getByRole('button',{name:'刷新任务'})
  await expect(refresh).toBeEnabled()
  expect(reads).toBe(1)
  await refresh.click()
  await expect.poll(() => reads).toBe(2)
  await expect(panel.getByText(fixture.name,{exact:true})).toBeVisible()
})

test('restores chat behind tasks without waiting for models or archives', async ({page}) => {
  const {panel} = await launch(page, 'oled', undefined, true)
  await panel.getByRole('button',{name:'返回'}).click()
  await expect(panel).toHaveCount(0)
  const draft = page.locator('[data-composer] textarea')
  await expect(draft).toBeVisible({timeout:3000})
  await page.getByRole('button',{name:'关闭会话列表'}).click({position:{x:370,y:300}})
  await draft.fill('保留草稿')
  await page.getByRole('button',{name:'打开会话列表'}).click()
  await page.getByRole('button',{name:'定时任务',exact:true}).click()
  await panel.getByRole('button',{name:'返回'}).click()
  await expect(draft).toHaveValue('保留草稿')
})

test('desktop two-column layout, draft guard, backdrop close and empty state', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {panel} = await launch(page,'codex')

  // Centered modal geometry and split panes
  const dialogBox = (await panel.boundingBox())!
  const sidebarBox = (await panel.locator('.tasks-sidebar').boundingBox())!
  const mainBox = (await panel.locator('.tasks-main').boundingBox())!
  expect(dialogBox.width).toBeLessThanOrEqual(1080)
  expect(dialogBox.width).toBeGreaterThan(900)
  expect(dialogBox.x).toBeGreaterThan(20)
  expect(dialogBox.y).toBeGreaterThan(10)
  expect(sidebarBox.width).toBeGreaterThanOrEqual(320)
  expect(sidebarBox.width).toBeLessThanOrEqual(360)
  expect(mainBox.x).toBeGreaterThanOrEqual(sidebarBox.x + sidebarBox.width - 2)
  expect(mainBox.width).toBeGreaterThan(500)

  // First item auto-selected
  await expect(panel.locator('.task-item-active .task-info')).toHaveAttribute('aria-current', 'true')
  await expect(panel.getByRole('heading', {name: fixture.name, exact: true})).toBeVisible()

  // Dirty inline draft guards switching tasks and Escape close
  await panel.getByRole('button', {name: '任务名称'}).click()
  await panel.getByLabel('任务名称').fill('未保存修改')
  page.once('dialog', d => d.dismiss())
  await panel.locator('.task-list').getByText('单次提醒', {exact: true}).click()
  await expect(panel.getByLabel('任务名称')).toHaveValue('未保存修改')

  page.once('dialog', d => d.accept())
  await panel.locator('.task-list').getByText('单次提醒', {exact: true}).click()
  await expect(panel.getByRole('heading', {name: '单次提醒', exact: true})).toBeVisible()

  // Clicking backdrop closes window and restores focus to sidebar button
  await page.mouse.click(12, 12)
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button', {name: '定时任务', exact: true})).toBeFocused()

  // Delete all tasks via UI? Test clean empty state directly with empty list
  await page.unroute(/^https?:\/\/[^/]+\/api\//)
  await page.route(/^https?:\/\/[^/]+\/api\//, route => {
    if (!route.request().url().endsWith('/api/tasks')) return route.fulfill({json:{authEnabled:false,configured:false,projects:[],assignments:{}}})
    return route.fulfill({json:{tasks:[]}})
  })
  await page.getByRole('button', {name: '定时任务', exact: true}).click()
  await panel.getByRole('button', {name: '刷新任务'}).click()
  const emptyPane = panel.locator('.tasks-empty-pane')
  await expect(emptyPane).toBeVisible()
  await emptyPane.getByRole('button', {name: '新建任务'}).click()
  await expect(panel.getByRole('heading', {name: '新建任务', exact: true})).toBeVisible()
})

test('desktop anchored action menu, centered confirm modal, and anchored model picker', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {panel} = await launch(page,'paper')

  // 1. Anchored action menu
  const moreBtn = panel.getByRole('button', {name: '更多操作'})
  const moreBox = (await moreBtn.boundingBox())!
  await moreBtn.click()
  const menu = panel.locator('.task-sheet[data-mode="menu"]')
  await expect(menu).toBeVisible()
  await expect(menu.locator('.task-grip')).toBeHidden()
  const menuBox = (await menu.boundingBox())!
  expect(menuBox.width).toBeGreaterThanOrEqual(176)
  expect(menuBox.width).toBeLessThanOrEqual(210)
  expect(menuBox.x).toBeGreaterThanOrEqual(8)
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(1280 - 8)
  expect(menuBox.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height - 2)
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(800 - 8)

  // Keyboard navigation inside menu & Escape restores focus without closing outer dialog
  await expect(menu.getByRole('button', {name: '编辑任务'})).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('button', {name: '立即运行'})).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('button', {name: '编辑任务'})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(moreBtn).toBeFocused()

  // 2. Centered confirm modal via keyboard Enter on Delete
  await moreBtn.click()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('button', {name: '删除'})).toBeFocused()
  await page.keyboard.press('Enter')
  const confirmModal = panel.locator('.task-sheet[data-mode="delete"]')
  await expect(confirmModal).toBeVisible()
  await expect(confirmModal.locator('.task-grip')).toBeHidden()
  const confirmBox = (await confirmModal.boundingBox())!
  expect(confirmBox.width).toBeLessThanOrEqual(404)
  // Horizontally and vertically centered in 1280x800 viewport
  expect(Math.abs((confirmBox.x + confirmBox.width / 2) - 640)).toBeLessThan(20)
  expect(Math.abs((confirmBox.y + confirmBox.height / 2) - 400)).toBeLessThan(40)
  await page.keyboard.press('Escape')
  await expect(confirmModal).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(moreBtn).toBeFocused()

  // 3. Anchored model picker inside inline settings
  await panel.locator('.task-fields').click()
  await panel.getByLabel('执行方式').selectOption('cron')
  const modelBtn = panel.locator('.te-model')
  const modelBtnBox = (await modelBtn.boundingBox())!
  await modelBtn.click()
  const picker = panel.locator('.task-sheet.task-model-picker')
  await expect(picker).toBeVisible()
  await expect(picker.locator('.task-grip')).toBeHidden()
  const pickerBox = (await picker.boundingBox())!
  expect(pickerBox.width).toBeGreaterThanOrEqual(190)
  expect(pickerBox.width).toBeLessThanOrEqual(290)
  expect(pickerBox.x).toBeGreaterThanOrEqual(8)
  expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(1280 - 8)
  expect(pickerBox.y + pickerBox.height).toBeLessThanOrEqual(800 - 8)
  expect(Math.abs((pickerBox.x + pickerBox.width) - (modelBtnBox.x + modelBtnBox.width))).toBeLessThan(16)

  // ArrowDown + Enter selects Demo and restores focus to .te-model
  await page.keyboard.press('ArrowDown')
  await expect(picker.getByRole('button', {name: 'Demo', exact: true})).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(picker).toBeHidden()
  await expect(modelBtn).toContainText('Demo')
  await expect(modelBtn).toBeFocused()

  // Re-open and Esc closes picker only, keeping outer modal open
  await modelBtn.click()
  await expect(picker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(panel).toBeVisible()
  await expect(modelBtn).toBeFocused()
})

test('mobile-to-desktop resize cleans up history safely on close', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const {panel} = await launch(page,'oled')
  expect(await page.evaluate(() => history.state?.scheduledTasks)).toBe(true)

  // Resize across 1024px into desktop two-column mode
  await page.setViewportSize({width:1280,height:800})
  await expect(panel.locator('.tasks-sidebar')).toBeVisible()
  await expect(panel.getByRole('heading', {name: fixture.name, exact: true})).toBeVisible()

  // Close via X cleans up the history entry cleanly
  await panel.locator('.tasks-close-btn').click()
  await expect(panel).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => history.state?.scheduledTasks ?? false)).toBe(false)
})
