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


test('desktop sidebar hover actions, context menu, and modals work while preserving mobile', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('codex-server.last-thread', 't-active')
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          ;(window as unknown as { __copied?: string[] }).__copied ??= []
          ;(window as unknown as { __copied: string[] }).__copied.push(text)
        },
      },
    })
  })

  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = []
  let activeThreads = [
    { id: 't-active', name: 'Active Chat', preview: 'Active Chat', cwd: '/repo/active', status: { type: 'idle' }, updatedAt: 1700000300 },
    { id: 't-other', name: 'Other Chat', preview: 'Other Chat', cwd: '/repo/other', status: { type: 'idle' }, updatedAt: 1700000200 },
    { id: 't-running', name: 'Running Chat', preview: 'Running Chat', cwd: '/repo/run', status: { type: 'active' }, updatedAt: 1700000100 },
    { id: 't-side', name: 'Has Side Chat', preview: 'Has Side Chat', cwd: '/repo/side', status: { type: 'idle' }, updatedAt: 1700000050 },
  ]
  const archivedList = [
    { id: 't-arch', name: 'Archived Chat', preview: 'Archived Chat', cwd: '/repo/arch', status: { type: 'idle' }, updatedAt: 1700000010 },
  ]
  const pinnedIds = new Set<string>()
  const unreadIds = new Set<string>()

  await page.route(/^https?:\/\/[^/]+\/api\//, route =>
    route.fulfill({
      json: {
        authEnabled: false,
        configured: false,
        projects: [{ name: 'ArchRepo', rootPaths: ['/repo/arch'] }],
        assignments: {},
      },
    }),
  )
  await page.routeWebSocket('**/api/ws', ws => {
    ws.onMessage(raw => {
      const msg = JSON.parse(String(raw))
      if (msg.kind === 'ping') {
        ws.send(JSON.stringify({ kind: 'pong' }))
        return
      }
      const { id, method, params = {} } = msg
      rpcCalls.push({ method, params })
      if (method === 'thread/delete' && params.threadId === 't-side') {
        ws.send(JSON.stringify({ kind: 'rpc_result', id, error: { code: -1, message: 'Cannot delete thread with attached thread' } }))
        return
      }
      let result: unknown = { data: [] }
      switch (method) {
        case 'model/list':
          result = { data: [{ id: 'm1', model: 'm1', displayName: 'Model 1', isDefault: true, defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }] }
          break
        case 'thread/list':
          if (params.sectionId) {
            result = { data: activeThreads.filter(t => pinnedIds.has(t.id)).map(t => ({ ...t, section: { id: params.sectionId } })) }
          } else if (params.archived) {
            result = { data: archivedList }
          } else {
            result = {
              data: activeThreads,
              readStates: Object.fromEntries(activeThreads.map(t => [t.id, { revision: '1', firstUnread: unreadIds.has(t.id) ? 'item-1' : null }])),
            }
          }
          break
        case 'thread/resume':
        case 'thread/read': {
          const found = [...activeThreads, ...archivedList].find(t => t.id === params.threadId) || activeThreads[0]
          result = {
            thread: { ...found, turns: [] },
            readState: { revision: '1', firstUnread: unreadIds.has(found.id) ? 'item-1' : null },
          }
          break
        }
        case 'thread/section/set':
          if (params.sectionId) pinnedIds.add(String(params.threadId))
          else pinnedIds.delete(String(params.threadId))
          result = {}
          break
        case 'thread/readState/update': {
          const tid = String(params.threadId)
          const isUnread = (params.operation as { type?: string })?.type === 'unread'
          if (isUnread) unreadIds.add(tid)
          else unreadIds.delete(tid)
          result = { readState: { revision: '2', firstUnread: isUnread ? 'item-1' : null } }
          break
        }
        case 'thread/name/set':
          activeThreads = activeThreads.map(t => (t.id === params.threadId ? { ...t, name: String(params.name) } : t))
          result = {}
          break
        case 'thread/archive':
          activeThreads = activeThreads.filter(t => t.id !== params.threadId)
          result = {}
          break
        case 'thread/fork':
          result = {
            thread: { id: 't-forked', name: 'Forked Chat', preview: 'Forked Chat', cwd: '/repo/other', status: { type: 'idle' }, updatedAt: 1700000400, turns: [] },
          }
          break
        case 'thread/delete':
          activeThreads = activeThreads.filter(t => t.id !== params.threadId)
          result = {}
          break
      }
      ws.send(JSON.stringify({ kind: 'rpc_result', id, result }))
    })
    ws.send(JSON.stringify({ kind: 'status', status: { connected: true, epoch: 1 } }))
  })

  // 1. Desktop hover & focus visibility
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const side = page.locator('#thread-sidebar')
  const otherRow = side.locator('[data-thread-id="t-other"]').first()
  await expect(otherRow).toBeVisible()
  await expect(otherRow.locator('.sidebar-row-time')).toBeVisible()
  await expect(otherRow.locator('.sidebar-row-actions')).toBeHidden()

  await otherRow.hover()
  await expect(otherRow.locator('.sidebar-row-time')).toBeHidden()
  await expect(otherRow.locator('.sidebar-row-actions')).toBeVisible()
  await expect(otherRow.getByRole('button', { name: '更多操作' })).toBeVisible()

  // Move mouse away and verify keyboard focus-within reveals actions
  await page.mouse.move(700, 300)
  await expect(otherRow.locator('.sidebar-row-actions')).toBeHidden()
  await otherRow.locator('button').first().focus()
  await expect(otherRow.locator('.sidebar-row-actions')).toBeVisible()
  await expect(otherRow.locator('.sidebar-row-time')).toBeHidden()

  // 2. Context menu open, clamping, keyboard navigation & Esc focus restore
  const historyBefore = await page.evaluate(() => history.length)
  await otherRow.click({ button: 'right' })
  const menu = page.locator('[data-sidebar-context-menu="t-other"]')
  await expect(menu).toBeVisible()
  const menuBox = (await menu.boundingBox())!
  expect(menuBox.width).toBeGreaterThanOrEqual(184)
  expect(menuBox.x).toBeGreaterThanOrEqual(8)
  expect(menuBox.y).toBeGreaterThanOrEqual(8)
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(1280 - 8)
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(800 - 8)
  await expect(menu.locator('[role="menuitem"]').first()).toHaveCSS('min-height', '31px')
  expect(await page.evaluate(() => history.length)).toBe(historyBefore)

  // Keyboard: ArrowDown, End, Home, Escape
  const firstItem = menu.locator('[role="menuitem"]').first()
  const lastItem = menu.locator('[role="menuitem"]').last()
  await expect(firstItem).toBeFocused()
  await page.keyboard.press('End')
  await expect(lastItem).toBeFocused()
  await page.keyboard.press('Home')
  await expect(firstItem).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(otherRow.locator('button').first()).toBeFocused()

  // 3. Copy title / ID / Dir with toast
  for (const [label, expected] of [
    ['复制标题', 'Other Chat'],
    ['复制会话 ID', 't-other'],
    ['复制工作目录', '/repo/other'],
  ] as const) {
    await otherRow.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: label }).click()
    await expect(page.locator('.sidebar-toast')).toHaveText('已复制')
    const copied = await page.evaluate(() => (window as unknown as { __copied?: string[] }).__copied?.at(-1))
    expect(copied).toBe(expected)
  }

  // 4. Rename dialog (Esc cancels, Enter submits)
  await otherRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '重命名' }).click()
  const renameDialog = page.getByRole('dialog', { name: '重命名会话' })
  await expect(renameDialog).toHaveAttribute('aria-modal', 'true')
  await expect(renameDialog.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(renameDialog).toHaveCount(0)

  await otherRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '重命名' }).click()
  await renameDialog.getByRole('textbox').fill('Renamed Other')
  await renameDialog.getByRole('textbox').press('Enter')
  await expect(renameDialog).toHaveCount(0)
  await expect(otherRow).toContainText('Renamed Other')

  // 5. Mark unread on non-active thread keeps active thread intact
  await otherRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '标为未读' }).click()
  await expect(otherRow.locator('[aria-label="未读"]')).toBeVisible()
  await expect(page.locator('[data-thread-title]')).toContainText('Active Chat')

  // 6. Running thread disables archive & delete
  const runningRow = side.locator('[data-thread-id="t-running"]').first()
  await runningRow.click({ button: 'right' })
  const runMenu = page.locator('[data-sidebar-context-menu="t-running"]')
  await expect(runMenu.getByRole('menuitem', { name: '归档' })).toBeDisabled()
  await expect(runMenu.getByRole('menuitem', { name: '删除' })).toBeDisabled()
  await page.keyboard.press('Escape')

  // 7. Side-chat delete error shown inline in delete confirm dialog
  const sideRow = side.locator('[data-thread-id="t-side"]').first()
  await sideRow.click({ button: 'right' })
  await page.locator('[data-sidebar-context-menu="t-side"]').getByRole('menuitem', { name: '删除' }).click()
  const deleteDialog = page.getByRole('dialog', { name: '删除' })
  await expect(deleteDialog).toHaveAttribute('aria-modal', 'true')
  await deleteDialog.getByRole('button', { name: '确认删除' }).click()
  await expect(deleteDialog.getByRole('alert')).toContainText('支线')
  await page.keyboard.press('Escape')
  await expect(deleteDialog).toHaveCount(0)

  // 8. Delete non-active thread succeeds without leaving active thread
  await otherRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '删除' }).click()
  await deleteDialog.getByRole('button', { name: '确认删除' }).click()
  await expect(deleteDialog).toHaveCount(0)
  await expect(side.locator('[data-thread-id="t-other"]')).toHaveCount(0)
  await expect(page.locator('[data-thread-title]')).toContainText('Active Chat')

  // 9. Archived thread disables pin & offers restore
  await side.getByRole('button', { name: /已归档/ }).click()
  const archRow = side.locator('[data-thread-id="t-arch"]').first()
  await archRow.click({ button: 'right' })
  const archMenu = page.locator('[data-sidebar-context-menu="t-arch"]')
  await expect(archMenu.getByRole('menuitem', { name: '置顶' })).toBeDisabled()
  await expect(archMenu.getByRole('menuitem', { name: '取消归档' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await side.getByRole('button', { name: /活跃/ }).click()

  // 10. Fork confirmation modal creates fork
  const activeRow = side.locator('[data-thread-id="t-active"]').first()
  await activeRow.click({ button: 'right' })
  await page.locator('[data-sidebar-context-menu="t-active"]').getByRole('menuitem', { name: '分叉' }).click()
  const forkDialog = page.getByRole('dialog', { name: '分叉' })
  await expect(forkDialog).toHaveAttribute('aria-modal', 'true')
  await forkDialog.getByRole('button', { name: '创建分叉' }).click()
  await expect(forkDialog).toHaveCount(0)
  expect(rpcCalls.some(c => c.method === 'thread/fork' && c.params.threadId === 't-active')).toBe(true)

  // 11. Secondary modals: Manage projects & New path modal Esc + backdrop + aria-modal
  await side.getByRole('button', { name: '管理项目' }).click()
  const manageDialog = page.getByRole('dialog', { name: '管理项目' })
  await expect(manageDialog).toHaveAttribute('aria-modal', 'true')
  await page.keyboard.press('Escape')
  await expect(manageDialog).toHaveCount(0)

  // Delete active (now t-forked) thread to reach empty state & open newPathModal
  const forkedRow = side.locator('[data-thread-id="t-forked"]').first()
  await forkedRow.click({ button: 'right' })
  await page.locator('[data-sidebar-context-menu="t-forked"]').getByRole('menuitem', { name: '删除' }).click()
  await deleteDialog.getByRole('button', { name: '确认删除' }).click()
  const newChatBtn = page.getByRole('button', { name: '新建会话', exact: true })
  await expect(newChatBtn).toBeVisible()
  await newChatBtn.click()
  const newModal = page.getByRole('dialog', { name: '新建会话' })
  await expect(newModal).toHaveAttribute('aria-modal', 'true')
  await page.keyboard.press('Escape')
  await expect(newModal).toHaveCount(0)
  await newChatBtn.click()
  await expect(newModal).toBeVisible()
  await page.mouse.click(10, 10)
  await expect(newModal).toHaveCount(0)

  // 12. Mobile (< 1024px) preserves always-visible fork/archive and does not intercept contextmenu
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileRow = side.locator('[data-thread-id="t-active"]').first()
  await expect(mobileRow.locator('.sidebar-row-actions')).toBeVisible()
  await expect(mobileRow.getByRole('button', { name: '更多操作' })).toBeHidden()
  const defaultPrevented = await mobileRow.evaluate(el => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })
    el.dispatchEvent(ev)
    return ev.defaultPrevented
  })
  expect(defaultPrevented).toBe(false)
  await expect(page.locator('[data-sidebar-context-menu]')).toHaveCount(0)
})
