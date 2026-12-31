import { test, expect, type Page } from '@playwright/test'

async function open(page: Page, fail = false, count = 80, longAnswer = true, quoted = false) {
  const calls: string[] = []
  const thread = { id:'long', name:'Long', preview:'Long', cwd:'/demo', status:{type:'idle'}, turns:[] }
  const turns = Array.from({length:count}, (_,i) => ({id:'turn'+i,status:'completed',items:[
    {type:'userMessage',id:'q'+i,content:[{type:'text',text:quoted && i === count - 1 ? '参考「Answer 12」继续' : 'Question '+i}]},
    {type:'agentMessage',id:'a'+i,text:'Answer '+i},...(i === count - 1 && longAnswer ? [{type:'agentMessage',id:'long-answer',text:'More content. '.repeat(400)}] : []),
  ]}))
  await page.addInitScript(() => localStorage.setItem('codex-server.last-thread','long'))
  await page.route(/^https?:\/\/[^/]+\/api\//, route => route.fulfill({json:{authEnabled:false,configured:false,projects:[],assignments:{},tasks:[]}}))
  await page.routeWebSocket('**/api/ws', ws => {
    ws.onMessage(msg => {
      const {id,method,params,kind} = JSON.parse(msg.toString())
      if (kind === 'ping') return ws.send(JSON.stringify({kind:'pong'}))
      let result: unknown = {data:[]}
      if (method === 'thread/list') result = {data:params.archived?[]:[thread]}
      if (method === 'thread/resume') {
        calls.push(params.excludeTurns ? 'subscribe' : 'full')
        result = {thread}
      }
      if (method === 'thread/turns/list') {
        calls.push([params.itemsView,params.sortDirection,params.limit].join('/'))
        if (fail && params.cursor && params.limit > 1) {
          fail = false
          ws.send(JSON.stringify({kind:'rpc_result',id,error:{code:-32000,message:'page failed'}}))
          return
        }
        const end = Number(params.cursor ?? count)
        const start = Math.max(0,end - params.limit)
        result = {data:turns.slice(start,end).reverse(),nextCursor:start ? String(start) : null}
      }
      if (method === 'thread/read') {
        if (params.includeTurns) calls.push('full')
        result = {thread:{...thread,turns}}
      }
      if (method === 'config/read') result = {config:{},origins:{}}
      ws.send(JSON.stringify({kind:'rpc_result',id,result}))
    })
    ws.send(JSON.stringify({kind:'status',status:{connected:true,epoch:1}}))
  })
  await page.route('**/api/questions?*', route => route.fulfill({json:turns.map((_, i) => ({
    id: 'q' + i, text: 'Question ' + i, time: 0,
  }))}))
  await page.goto('/')
  await expect(page.getByText('Answer '+(count - 1),{exact:true})).toBeVisible()
  return calls
}

test('refresh reads one turn, downward scroll and background sync do not fetch older history', async ({page}) => {
  const calls = await open(page)
  await page.reload()
  const chat = page.locator('[data-chat-history]')
  await expect(chat.getByText('Question 79')).toBeVisible()
  await expect(chat.getByText('Answer 0',{exact:true})).toHaveCount(0)
  await chat.dispatchEvent('wheel',{deltaY:80})
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls).toEqual(['subscribe','full/desc/1','subscribe','full/desc/1','notLoaded/desc/1'])
  await chat.evaluate(el => { el.scrollTop = 0 })
  const top = () => chat.getByText('Question 79').evaluate(el => el.getBoundingClientRect().top)
  const before = await top()
  await chat.dispatchEvent('touchstart',{touches:[{identifier:1,clientY:100}]})
  await chat.dispatchEvent('touchmove',{touches:[{identifier:1,clientY:160}]})
  await expect(chat.locator('[data-chat-turn]')).toHaveCount(11)
  expect(Math.abs(await top() - before)).toBeLessThan(3)
  expect(calls).not.toContain('full')
  expect(calls.filter(x => x === 'full/desc/10')).toHaveLength(1)
})

test('desktop upward wheel loads earlier turns by page and allows retry on failure',async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const calls = await open(page,true)
  const chat = page.locator('[data-chat-history]')
  await chat.evaluate(el => { el.scrollTop = 0 })
  const top = () => chat.getByText('Question 79').evaluate(el => el.getBoundingClientRect().top)
  await chat.hover()
  await page.mouse.wheel(0,-100)
  await expect(chat.getByText(/重试/)).toBeVisible()
  await expect(chat.getByText('Answer 79')).toBeVisible()
  await chat.getByText(/重试/).scrollIntoViewIfNeeded()
  const before = await top()
  await chat.getByText(/重试/).click()
  await expect(chat.locator('[data-chat-turn]')).toHaveCount(11)
  expect(Math.abs(await top() - before)).toBeLessThan(3)
  expect(calls).not.toContain('full')
  expect(calls.filter(x => x === 'full/desc/10')).toHaveLength(2)
})

test('two short exchanges fit without a history button', async ({page}) => {
  const calls = await open(page,false,2,false)
  await expect(page.locator('[data-chat-turn]')).toHaveCount(2)
  await expect(page.getByText('加载更早的消息')).toHaveCount(0)
  await expect(page.getByText('Question 0')).toBeInViewport()
  await expect(page.getByText('Answer 1')).toBeInViewport()
  expect(calls).toEqual(['subscribe','full/desc/1','full/desc/1'])
})

test('short messages fill only one viewport before a manual scroll', async ({page}) => {
  const calls = await open(page,false,80,false)
  const chat = page.locator('[data-chat-history]')
  await expect.poll(() => chat.evaluate(el => {
    const first = el.querySelector('[data-chat-turn]')!
    return first.getBoundingClientRect().top <= el.getBoundingClientRect().top + 17
  })).toBe(true)
  const visible = await chat.locator('[data-chat-turn]').count()
  expect(visible).toBeGreaterThan(1)
  expect(visible).toBeLessThan(10)
  expect(calls).not.toContain('full')
  await chat.evaluate(el => { el.scrollTop = 0 })
  await chat.dispatchEvent('wheel',{deltaY:-60})
  await expect(chat.locator('[data-chat-turn]')).toHaveCount(visible + 10)
  expect(calls).not.toContain('full')
  expect(calls.filter(x => x === 'full/desc/10')).toHaveLength(1)
})

test('sent quote loads older history and highlights the exact source', async ({page}) => {
  const calls = await open(page,false,80,true,true)
  const chat = page.locator('[data-chat-history]')
  await expect(chat.locator('[data-chat-turn]')).toHaveCount(1)
  await chat.getByRole('button',{name:'「Answer 12」'}).click()
  await expect(chat.getByText('Answer 12',{exact:true})).toBeInViewport()
  await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('quote-origin') ?? [])][0]?.toString())).toBe('Answer 12')
  expect(calls.filter(x => x === 'full')).toHaveLength(1)
})

test.describe('question navigation', () => {
  test.use({hasTouch:false, isMobile:false})
  for (const recover of [true, false]) {
    test('question rail remains hidden until complete, retry succeeds: ' + recover, async ({page}) => {
      const calls = await open(page)
      let attempts = 0
      let release!: () => void
      const pending = new Promise<void>(resolve => { release = resolve })
      await page.route('**/api/questions?*', async route => {
        if (++attempts === 1) return route.fulfill({status:502})
        await pending
        if (recover) return route.fallback()
        return route.fulfill({json:{}})
      })
      await page.setViewportSize({width:1280,height:800})
      await expect.poll(() => attempts).toBe(2)
      const rail = page.locator('.question-rail')
      await expect(rail).toHaveCount(0)
      release()
      if (recover) await expect(rail.locator('button')).toHaveCount(80)
      else {
        await page.waitForTimeout(650)
        await expect(rail).toHaveCount(0)
      }
      expect(attempts).toBe(2)
      expect(calls).not.toContain('full')
    })
  }
  test('desktop question rail previews and jumps without eager history loading', async ({page}) => {
    await page.setViewportSize({width:1280,height:800})
    const calls = await open(page)
    const rail = page.locator('.question-rail')
    await expect(rail).toBeVisible()
    expect(calls).not.toContain('full')

    const dots = rail.locator('button[aria-current]')
    await expect(dots).toHaveCount(80)
    const height = await rail.evaluate(el => el.clientHeight / el.parentElement!.clientHeight)
    expect(height).toBeCloseTo(0.6, 2)
    await dots.nth(12).hover()
    await expect(page.getByRole('tooltip')).toHaveText('Question 12')
    expect(calls).not.toContain('full')
    await expect(page.locator('[data-chat-turn]')).toHaveCount(1)
    await dots.nth(12).click()
    await expect.poll(() => calls.filter(x => x === 'full')).toHaveLength(1)
    await expect(page.locator('[data-question=q12]')).toBeInViewport()
    await expect(dots.nth(12)).toHaveAttribute('aria-current','true')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await page.setViewportSize({width:390,height:800})
    await expect(rail).toHaveCount(0)
  })
})
