import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import type { ThreadSummary, TurnRecord } from '../src/types'

const readOnly = { sandbox: 'read-only', approvalPolicy: 'never', excludeTurns: true }

async function openSideChat(page: Page, sandbox = 'readOnly', message = '主线内容') {
  const parent: ThreadSummary = {
    id: 'main', preview: 'Main', cwd: '/demo', createdAt: 1700000000, updatedAt: 1700000000,
    status: { type: 'active' }, turns: [{ id: 'a', status: 'inProgress',
      items: [{ type: 'agentMessage', id: 'b', text: message }] }],
  }
  const child: ThreadSummary = {
    ...parent, id: 'side', attachedToThreadId: parent.id, historyMode: 'paginated',
    status: { type: 'idle' }, turns: [],
  }
  const history: TurnRecord[] = []
  const requests: { method: string, params: Record<string, unknown> }[] = []
  const calls = (name: string) => requests.filter(r => r.method === name).map(r => r.params)
  let socket: WebSocketRoute
  let exists = false
  function notify(method: string, params: unknown) {
    socket.send(JSON.stringify({ kind: 'notification', method, params }))
  }
  function finish(status: 'completed' | 'interrupted') {
    const turn = history.at(-1)!
    turn.status = status
    child.status = { type: 'idle' }
    notify('turn/completed', { threadId: child.id, turn })
  }
  await page.addInitScript(() => localStorage.setItem('codex-server.last-thread', 'main'))
  await page.route(/^https?:\/\/[^/]+\/api\//, route => route.fulfill({
    json: { authEnabled: false, configured: false, projects: [], assignments: {} },
  }))
  await page.routeWebSocket('**/ws/dot', ws => ws.close())
  await page.routeWebSocket('**/api/ws', ws => {
    socket = ws
    ws.onMessage(raw => {
      const { kind, id, method, params } = JSON.parse(raw.toString())
      if (kind === 'ping') return ws.send(JSON.stringify({ kind: 'pong' }))
      requests.push({ method, params })
      let result: unknown = { data: [] }
      switch (method) {
        case 'model/list':
          result = { data: [{ id: 'one', model: 'one', displayName: 'One', isDefault: true,
            defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }] }
          break
        case 'config/read': result = { config: { model: 'one', mcp_servers: { fixture: {} } }, origins: {} }; break
        case 'thread/list':
          result = { data: params.attachedToThreadId ? (exists ? [child] : []) : params.archived ? [] : [parent] }
          break
        case 'thread/fork':
          exists = true
          notify('thread/started', { thread: child })
          result = { thread: child, sandbox: { type: sandbox }, approvalPolicy: 'never' }
          break
        case 'thread/read':
        case 'thread/resume':
          result = params.threadId === child.id
            ? { thread: child, sandbox: { type: sandbox }, approvalPolicy: 'never' }
            : { thread: parent }
          break
        case 'thread/name/set': child.name = params.name; break
        case 'thread/turns/list':
          result = { data: params.threadId === child.id ? [...history].reverse() : parent.turns, nextCursor: null }
          break
        case 'turn/start': {
          const turn: TurnRecord = { id: 's' + history.length, status: 'inProgress', items: [] }
          history.push(turn)
          child.status = { type: 'active' }
          notify('turn/started', { threadId: child.id, turn })
          turn.items.push({ type: 'userMessage', id: 'u' + turn.id, content: params.input },
            { type: 'agentMessage', id: 'r' + turn.id, text: '' })
          for (const item of turn.items) notify('item/started', { threadId: child.id, turnId: turn.id, item })
          result = { turn }
          break
        }
        case 'turn/interrupt': finish('interrupted'); break
        case 'thread/delete':
          exists = false
          notify('thread/deleted', { threadId: child.id })
          break
      }
      ws.send(JSON.stringify({ kind: 'rpc_result', id, result }))
    })
    ws.send(JSON.stringify({ kind: 'status', status: { connected: true, epoch: 1 } }))
  })
  await page.goto('/')
  const draft = page.locator('[data-composer] textarea')
  await expect(page.getByTestId('turn-stop')).toBeVisible()
  await draft.fill('保留主线草稿')
  const dialog = page.getByRole('dialog', { name: '会话工具' })
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: '会话工具', exact: true }).click()
  await button('支线提问').click()
  const field = dialog.getByRole('textbox', { name: '支线提问' })
  async function send(text: string) {
    await field.fill(text)
    await button('发送支线提问').click()
  }
  return { calls, dialog, button, draft, send, notify, history, finish, disconnect: () => socket.close() }
}

test('side chat streams independently of the active main task and supports follow-up, interrupt and delete', async ({ page }) => {
  const { calls, dialog, button, draft, send, notify, history, finish } = await openSideChat(page)
  await expect(dialog).toContainText('主任务运行中')
  await send('解释这个函数')
  await expect(button('停止支线提问')).toBeVisible()
  expect(calls('thread/list')).toContainEqual(expect.objectContaining({ attachedToThreadId: 'main' }))
  expect(calls('thread/fork')[0].config).toMatchObject({ 'mcp_servers.fixture.enabled': false, 'agents.max_depth': 0 })
  expect(calls('thread/fork')).toEqual([expect.objectContaining({ ...readOnly, threadId: 'main', attachToSource: true })])
  notify('item/agentMessage/delta', { threadId: 'main', turnId: 'a', itemId: 'b', delta: '主线增量' })
  notify('item/agentMessage/delta', { threadId: 'side', turnId: 's0', itemId: 'rs0', delta: '支线增量' })
  const main = page.locator('[data-chat-column]')
  await expect(dialog).toContainText('支线增量')
  await expect(dialog).not.toContainText('主线增量')
  await expect(main).toContainText('主线增量')
  await expect(main).not.toContainText('支线增量')
  await expect(page.locator('[data-thread-id="side"]')).toHaveCount(0)
  history[0].items[1].text = '支线增量'
  finish('completed')
  await expect(button('停止支线提问')).toBeHidden()
  await button('返回支线列表').click()
  await button('解释这个函数').click()
  await expect(dialog).toContainText('支线增量')
  await send('再解释一下')
  await button('停止支线提问').click()
  await expect.poll(() => calls('turn/interrupt')).toEqual([expect.objectContaining({ threadId: 'side', turnId: 's1' })])
  expect(calls('thread/fork')).toHaveLength(1)
  expect(calls('turn/start')).toHaveLength(2)
  for (const call of calls('turn/start')) {
    expect(call).toMatchObject({ threadId: 'side', sandboxPolicy: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never' })
  }
  await button('返回支线列表').click()
  await button('删除支线提问').click()
  await button('删除').click()
  await expect.poll(() => calls('thread/delete')).toEqual([expect.objectContaining({ threadId: 'side' })])
  await button('关闭会话工具').click()
  await expect(draft).toHaveValue('保留主线草稿')
  await draft.clear()
  await expect(page.getByTestId('turn-stop')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('codex-server.last-thread'))).toBe('main')
})

test('side chat reconnects read-only and recovers missed output without resending', async ({ page }) => {
  const { calls, send, button, dialog, disconnect, history } = await openSideChat(page)
  await send('分析现状')
  await expect(button('停止支线提问')).toBeVisible()
  history[0].items[1].text = '断线期间新增的输出'
  await disconnect()
  await expect(dialog).toContainText('断线期间新增的输出')
  expect(calls('thread/resume')).toContainEqual(expect.objectContaining({ threadId: 'side', ...readOnly }))
  expect(calls('thread/turns/list')).toContainEqual(expect.objectContaining({
    threadId: 'side', itemsView: 'full', sortDirection: 'desc',
  }))
  expect(calls('turn/start')).toHaveLength(1)
  await expect(button('停止支线提问')).toBeVisible()
})

test('side chat refuses to send when the server returns a writable sandbox', async ({ page }) => {
  const { calls, send, dialog } = await openSideChat(page, 'dangerFullAccess')
  await send('权限检查')
  await expect(dialog.getByRole('alert')).toBeVisible()
  expect(calls('thread/fork')).toHaveLength(1)
  expect(calls('turn/start')).toHaveLength(0)
})

test('text selection adds quoted content to either draft without sending', async ({ page }) => {
  const { calls, button, draft, dialog } = await openSideChat(page)
  const side = dialog.getByRole('textbox', { name: '支线提问' })
  await side.fill('支线草稿')
  await button('关闭会话工具').click()
  await expect(dialog).toBeHidden()
  const quote = page.getByRole('button', { name: '引用', exact: true })
  const ask = page.getByRole('button', { name: '侧边提问' })
  await expect(quote).toHaveCount(0)
  const select = () => page.getByText('主线内容', { exact: true }).evaluate(el => {
    const node = el.firstChild!
    document.getSelection()!.setBaseAndExtent(node, 1, node, 4)
  })
  await select()
  await expect(ask).toBeInViewport({ ratio: 1 })
  await quote.tap()
  await expect(draft).toHaveValue('保留主线草稿「线内容」')
  await expect(page.locator('[data-composer] .quote-ink span')).toHaveCSS('color','rgb(105, 171, 224)')
  const rect = await page.locator('[data-composer] .quote-ink span').boundingBox()
  await page.touchscreen.tap(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2)
  await expect.poll(() => page.evaluate(() => CSS.highlights.has('quote-origin'))).toBe(true)
  await draft.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange(6,11))
  await draft.press('Backspace')
  await expect(draft).toHaveValue('保留主线草稿')
  await draft.press('Home')
  await draft.press('ArrowRight')
  await draft.press('ArrowRight')
  await select()
  await quote.tap()
  await expect(draft).toHaveValue('保留「线内容」主线草稿')
  await expect(draft).toBeFocused()
  expect(await draft.evaluate(el => (el as HTMLTextAreaElement).selectionEnd)).toBe(7)
  await page.keyboard.insertText('继续')
  await expect(ask).toHaveCount(0)
  await select()
  await ask.tap()
  await expect(dialog.locator('.quote-ink span')).toHaveText('「线内容」')
  await expect(side).toHaveValue('支线草稿「线内容」')
  await expect(side).toBeFocused()
  expect(await side.evaluate(el => (el as HTMLTextAreaElement).selectionEnd)).toBe((await side.inputValue()).length)
  await expect(quote).toHaveCount(0)
  await button('关闭会话工具').click()
  await expect(draft).toHaveValue('保留「线内容」继续主线草稿')
  expect(calls('thread/fork')).toHaveLength(0)
  expect(calls('turn/start')).toHaveLength(0)
  await page.getByRole('button', { name: '会话工具', exact: true }).click()
  await button('支线提问').click()
  await button('发送支线提问').click()
  await expect.poll(() => calls('turn/start').length).toBe(1)
  expect(calls('turn/start')[0].input[0].text).toBe('支线草稿「线内容」')
  await expect(dialog.locator('.quote-ink')).toHaveCount(0)
})

test('mobile code blocks highlight and copy only the selected block, with wrapping enabled by default', async ({page}) => {
  await page.setViewportSize({width:360,height:740})
  await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{
    writeText: async (value:string) => { window.sessionStorage.setItem('copied',value) },
  }}))
  const source = '// demo\nconst url = "' + 'a'.repeat(100) + '";\n\n  if (x < 3 && y) return url;'
  const fence = String.fromCharCode(96).repeat(3)
  const raw = '<img src=x onerror=alert(1)> & <script>bad()</script>'
  const {dialog} = await openSideChat(page,'readOnly',[fence+'js',source,fence,'',fence+'unknown',raw,fence].join('\n'))
  await page.keyboard.press('Escape')
  if (await dialog.isVisible()) await page.goBack()
  const blocks = page.locator('.md-snippet')
  await expect(blocks).toHaveCount(2)
  const js = blocks.first()
  await expect(js.locator('.hljs-keyword').first()).toHaveText('const')
  await expect(blocks.last().locator('code')).toHaveText(raw)
  await expect(blocks.locator('img,script')).toHaveCount(0)
  const pre = js.locator('pre')
  const wrap = js.getByRole('button',{name:'自动换行'})
  await expect(wrap).toHaveAttribute('aria-pressed','true')
  expect(await pre.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await wrap.click()
  await expect(wrap).toHaveAttribute('aria-pressed','false')
  expect(await pre.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  await js.getByRole('button',{name:'自动换行'}).click()
  expect(await pre.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await js.getByRole('button',{name:'复制代码'}).click()
  await expect(js.getByText('已复制')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(source)
  await blocks.last().getByRole('button',{name:'复制代码'}).click()
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(raw)
  const preview = js.locator('.md-preview')
  await expect(preview).not.toHaveAttribute('aria-expanded')
  await js.evaluate(el => el.querySelector('code')!.append('\n'.repeat(90) + '// end'))
  await expect(preview).not.toHaveCSS('mask-image','none')
  await expect(preview).toHaveAttribute('aria-expanded','false')
  expect(await js.evaluate(el => el.clientHeight)).toBeLessThan(450)
  await preview.hover()
  const history = page.locator('[data-chat-history]').first()
  const initial = await history.evaluate(el => el.scrollTop)
  await page.mouse.wheel(0, 150)
  await expect.poll(() => preview.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await history.evaluate(el => el.scrollTop)).toBe(initial)
  await preview.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(preview).toHaveCSS('mask-image','none')
  await expect(preview).toHaveAttribute('aria-expanded','false')
  await js.locator('.md-copy').click()
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(source + '\n'.repeat(90) + '// end')
  await preview.tap()
  await expect(preview).toHaveAttribute('aria-expanded','true')
  await js.evaluate(el => { el.closest('[data-chat-history]')!.scrollTop = 450 })
  await expect(js.locator('.md-tools')).toBeInViewport({ratio:1})
  expect(await js.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(0)
  await preview.tap()
  await expect(preview).toHaveAttribute('aria-expanded','false')
  await expect(js.locator('.md-copy')).toBeInViewport()
})

test('desktop code blocks start unwrapped', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {dialog} = await openSideChat(page,'readOnly','~~~js\nconst value = "' + 'a'.repeat(300) + '"\n' + '// line\n'.repeat(30) + '~~~')
  await page.keyboard.press('Escape')
  if (await dialog.isVisible()) await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const block = page.locator('.md-snippet').first()
  await expect(block.locator('.md-wrap')).toHaveAttribute('aria-pressed','false')
  expect(await block.locator('pre').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  const preview = block.locator('.md-preview')
  await expect(preview).toHaveAttribute('aria-expanded','false')
  await preview.click()
  await expect(preview).toHaveAttribute('aria-expanded','true')
  await expect(preview).toHaveCSS('mask-image','none')
  await preview.press('Enter')
  await expect(preview).toHaveAttribute('aria-expanded','false')
})

test('side draft quote takes the reader to its parent and preserves the draft', async ({page}) => {
  const {button,dialog} = await openSideChat(page)
  await button('关闭会话工具').click()
  await expect(dialog).toBeHidden()
  await page.getByText('主线内容',{exact:true}).evaluate(el => {
    document.getSelection()!.setBaseAndExtent(el.firstChild!, 1, el.firstChild!, 4)
  })
  await page.getByRole('button',{name:'侧边提问'}).tap()
  const ink = dialog.locator('.quote-ink span')
  await expect(ink).toBeVisible()
  await dialog.evaluate(async el => Promise.all(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))))
  const box = await ink.boundingBox()
  await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await expect(dialog).toBeHidden()
  await expect.poll(() => page.evaluate(() => CSS.highlights.has('quote-origin'))).toBe(true)
  await page.getByRole('button',{name:'会话工具',exact:true}).click()
  await button('支线提问').click()
  await expect(dialog.getByRole('textbox',{name:'支线提问'})).toHaveValue('「线内容」')
})

for (const preset of ['codex', 'oled', 'graphite', 'midnight', 'paper', 'snow']) {
  test('Markdown colors in ' + preset, async ({ page }) => {
    const light = ['paper', 'snow'].includes(preset)
    await page.addInitScript(({ preset, light }) => {
      localStorage.setItem('codex-server.preferences.v1', JSON.stringify({
        theme: light ? 'light' : 'dark', dark: { preset }, light: { preset }, motion: false,
      }))
    }, { preset, light })
    const { dialog } = await openSideChat(page, 'readOnly', '`10Router` [link](https://example.org)\n\n> quote')
    await page.keyboard.press('Escape')
    if (await dialog.isVisible()) await page.goBack()
    await expect(page.locator('html')).toHaveAttribute('data-palette', preset)
    const prose = page.locator('.prose-codex').filter({ hasText: '10Router' }).first()
    const inline = prose.locator('p > code')
    await expect(inline).toHaveCSS('color', light ? 'rgb(23, 78, 145)' : 'rgb(168, 199, 250)')
    await expect(inline).toHaveCSS('background-color', light ? 'rgb(233, 239, 248)' : 'rgb(25, 25, 29)')
    await expect(prose.locator('a')).toHaveCSS('color', light ? 'rgb(21, 88, 173)' : 'rgb(138, 180, 248)')
    await expect(prose.locator('blockquote')).toHaveCSS('color', light ? 'rgb(82, 82, 91)' : 'rgb(161, 161, 170)')
  })
}

test.describe('desktop Markdown table', () => {
  test.use({ hasTouch: false, viewport: { width: 1280, height: 800 } })
  test('has rounded corners and copies as Markdown on hover', async ({ page }) => {
    await page.addInitScript(() => {
      const writes: string[] = []
      ;(window as unknown as { __copiedTables?: string[] }).__copiedTables = writes
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text: string) => { writes.push(text) } },
      })
    })
    const md = [
      '| Agent | 负责内容 | 主要文件 |',
      '| :--- | :---: | ---: |',
      '| Agent A | 04、05 定时任务 | `ScheduledTasks.tsx` |',
      '| Agent B | 06 侧栏会话操作 | `Sidebar.tsx` |',
    ].join('\n')
    await openSideChat(page, 'readOnly', md)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    const wrap = page.locator('.prose-codex .md-table-wrap').first()
    await expect(wrap).toBeVisible()
    await expect(wrap).toHaveCSS('border-top-left-radius', '10px')
    await expect(wrap).toHaveCSS('border-top-right-radius', '10px')
    await expect(wrap).toHaveCSS('border-bottom-left-radius', '10px')
    await expect(wrap).toHaveCSS('border-bottom-right-radius', '10px')
    const copyBtn = wrap.locator('> .md-table-copy')
    await expect(copyBtn).toHaveCSS('opacity', '0')
    await wrap.hover()
    await expect(copyBtn).toHaveCSS('opacity', '1')
    const wrapBox = (await wrap.boundingBox())!
    const btnBox = (await copyBtn.boundingBox())!
    expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(wrapBox.x + wrapBox.width)
    expect(btnBox.x).toBeGreaterThan(wrapBox.x + wrapBox.width - 48)
    expect(btnBox.y).toBeLessThan(wrapBox.y + 20)
    await copyBtn.click()
    await expect(copyBtn).toHaveAttribute('data-copied', 'true')
    const copied = await page.evaluate(() => (window as unknown as { __copiedTables?: string[] }).__copiedTables ?? [])
    expect(copied).toEqual([[
      '| Agent | 负责内容 | 主要文件 |',
      '| :--- | :---: | ---: |',
      '| Agent A | 04、05 定时任务 | `ScheduledTasks.tsx` |',
      '| Agent B | 06 侧栏会话操作 | `Sidebar.tsx` |',
    ].join('\n')])
  })
})
