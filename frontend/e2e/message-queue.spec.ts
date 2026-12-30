import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'

type Item = {id: string; state: string; params: unknown; draft: {text: string}}

async function openQueue(page: Page, delivery?: Promise<void>) {
  const thread = {id: 'demo', preview: 'Queue demo', cwd: '/demo', status: {type: 'active'},
    turns: [{id: 'current', status: 'inProgress', items: [{type: 'agentMessage', id: 'reply', text: 'working'}]}], updatedAt: 1700000000}
  const other = {...thread, id: 'other', preview: 'Idle chat', status: {type: 'idle'}, turns: []}
  const model = {id: 'one', model: 'one', displayName: 'Fast model', isDefault: true, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: ['low','medium','high'].map(reasoningEffort => ({reasoningEffort})),
    additionalSpeedTiers: ['fast'], serviceTiers: [{id:'priority',name:'Fast'}]}
  const queue = {threadId: thread.id, revision: 0, items: [] as Item[], paused: false, reason: ''}
  const direct: string[] = []
  const steered: {id: string; turnId: string; threadId: string}[] = []
  let socket: WebSocketRoute
  let failAdd = false
  let uploads = 0
  function publish() {
    queue.revision++
    socket.send(JSON.stringify({kind: 'notification', method: 'queue/updated', params: queue}))
  }
  function interrupt() {
    thread.turns[0].status = 'interrupted'
    thread.status.type = 'idle'
    socket.send(JSON.stringify({kind: 'notification', method: 'turn/completed',
      params: {threadId: thread.id, turn: thread.turns[0]}}))
    queue.paused = true
    queue.reason = 'stopped'
    publish()
  }
  await page.addInitScript(() => { if (!localStorage.getItem('codex-server.last-thread')) localStorage.setItem('codex-server.last-thread','demo') })
  await page.route(/^https?:\/\/[^/]+\/api\//, route => route.fulfill({json: {authEnabled: false, configured: false, projects: [], assignments: {}}}))
  await page.route('**/api/upload', route => {
    uploads++
    return route.fulfill({json: {id: 'file1', filename: 'notes.txt', path: '/uploads/file1/notes.txt',
      size: 5, isImage: false, url: '/api/uploads/file1/notes.txt'}})
  })
  await page.routeWebSocket('**/api/ws', ws => {
    socket = ws
    ws.onMessage(async raw => {
      const {id, method, params} = JSON.parse(raw.toString())
      let result: unknown = {data: []}
      switch (method) {
        case 'model/list': result = {data: [model]}; break
        case 'thread/list': result = {data: params.archived ? [] : [thread, other]}; break
        case 'thread/read':
        case 'thread/resume': result = {thread: params.threadId === other.id ? other : thread}; break
        case 'skills/list': result = {data: [{skills: [{name: 'lint', enabled: true, path: '/lint/SKILL.md'}]}]}; break
        case 'turn/start':
        case 'turn/steer':
          direct.push(method)
          result = {turn: {id: 'fresh', status: 'completed', items: []}}
          break
        case 'queue/list':
          result = params.threadId === other.id ? {...queue, threadId: other.id, items: []} : queue
          break
        case 'queue/add':
          if (delivery) await delivery
          if (failAdd) {
            failAdd = false
            ws.send(JSON.stringify({kind: 'rpc_result', id, error: {code: -32000, message: 'queue unavailable'}}))
            return
          }
          queue.items.push({id: params.id, params: params.params, draft: params.draft, state: 'waiting'})
          result = queue
          publish()
          break
        case 'queue/remove':
        case 'queue/steer':
          if (method === 'queue/steer') steered.push(params)
          queue.items = queue.items.filter(item => item.id !== params.id)
          result = queue
          publish()
          break
        case 'queue/resume':
          queue.paused = false
          queue.reason = ''
          result = queue
          publish()
      }
      ws.send(JSON.stringify({kind: 'rpc_result', id, result}))
    })
    ws.send(JSON.stringify({kind: 'status', status: {connected: true, epoch: 1}}))
  })
  await page.goto('/')
  const add = page.getByTestId('queue-add')
  const input = page.locator('textarea:visible')
  const rows = page.getByTestId('queue-row')
  const toggle = page.getByTestId('queue-toggle')
  const stop = page.getByTestId('turn-stop')
  await expect(stop).toBeVisible()
  await expect(add).toHaveCount(0)
  async function enqueue(text: string) {
    await input.fill(text)
    await expect(stop).toHaveCount(0)
    await add.click()
    if (!queue.paused) await expect(stop).toBeVisible()
    await expect(rows.filter({hasText: text})).toBeVisible()
  }
  return {add, input, rows, toggle, enqueue, queue, publish, interrupt, direct, steered,
    rejectNextAdd: () => { failAdd = true }, uploads: () => uploads}
}

test('running turns queue from Enter and send; steer a chosen item, edit to tail, delete', async ({page}) => {
  const {input, rows, toggle, queue, enqueue, direct, steered} = await openQueue(page)
  await expect(toggle).toBeHidden()
  await input.fill('first')
  await input.press('Enter')
  await expect(rows.first()).toContainText('first')
  await expect(input).toBeFocused()
  await enqueue('second')
  await expect(input).toBeFocused()
  await enqueue('third')
  expect(direct).toEqual([])
  expect(new Set(queue.items.map(item => item.id)).size).toBe(3)
  const second = queue.items[1].id
  await rows.nth(1).getByTestId('queue-steer').click()
  await expect(rows).toHaveCount(2)
  expect(steered).toMatchObject([{id: second, turnId: 'current', threadId: 'demo'}])
  await input.fill('draft')
  const edit = rows.first().getByTestId('queue-edit')
  await edit.click()
  await expect(page.getByText(/输入框已有草稿/)).toBeVisible()
  await expect(input).toHaveValue('draft')
  await expect(rows).toHaveCount(2)
  await input.fill('')
  await edit.click()
  await expect(input).toHaveValue('first')
  await expect(rows).toHaveCount(1)
  await enqueue('edited')
  await expect(rows).toContainText(['third','edited'])
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(rows.first()).not.toBeInViewport({ratio: 0.5})
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await rows.first().getByTestId('queue-remove').click()
  await expect(rows).toHaveCount(1)
  await rows.first().getByTestId('queue-remove').click()
  await expect(toggle).toBeHidden()
  expect(direct).toEqual([])
})

test('queued Plan, effort, Fast, skill and file survive reload and edit without uploading twice', async ({page}) => {
  const {input, rows, add, queue, uploads} = await openQueue(page)
  const trigger = page.getByTestId('model-picker-trigger')
  const sheet = page.getByTestId('model-picker-sheet')
  await trigger.click()
  await sheet.getByRole('slider').press('End')
  await sheet.getByRole('switch').click()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await page.getByRole('button',{name:/默认/}).click()
  await input.pressSequentially('@lint')
  await page.getByText('lint',{exact:true}).click()
  await input.pressSequentially('notes')
  await page.locator('input[type="file"]').first().setInputFiles({name:'notes.txt', mimeType:'text/plain', buffer:Buffer.from('hello')})
  await expect(add).toBeEnabled()
  await add.click()
  await expect(rows.first()).toContainText('notes')
  const params = {threadId:'demo', model:'one', effort:'high', serviceTier:'priority',
    collaborationMode:{mode:'plan',settings:{model:'one',reasoning_effort:'high'}},
    input:[{type:'skill', name:'lint', path:'/lint/SKILL.md'}, {type:'text',text:'$lint notes\n[attached file: /uploads/file1/notes.txt]'}]}
  expect(queue.items[0].params).toMatchObject(params)
  await page.reload()
  await rows.first().getByTestId('queue-edit').click()
  await expect(input).toHaveValue('$lint notes')
  await expect(page.getByText('notes.txt',{exact:true})).toBeVisible()
  await add.click()
  await expect(rows.first()).toContainText('notes')
  expect(queue.items[0].params).toMatchObject(params)
  expect(uploads()).toBe(1)
})

test('a rejected enqueue keeps the draft and a paused queue accepts additions until resumed', async ({page}) => {
  const {enqueue, input, add, queue, interrupt, rejectNextAdd, direct} = await openQueue(page)
  await enqueue('pending')
  interrupt()
  const resume = page.getByTestId('queue-resume')
  await expect(resume).toBeVisible()
  rejectNextAdd()
  await input.fill('retry')
  await add.click()
  await expect(input).toHaveValue('retry')
  await enqueue('retry')
  expect(queue.items).toHaveLength(2)
  expect(direct).toEqual([])
  await resume.click()
  await expect(resume).toBeHidden()
  expect(queue.paused).toBe(false)
})

test('server updates stay in the matching thread while idle chats still send directly', async ({page}) => {
  const {enqueue, queue, publish, rows, toggle, input, direct} = await openQueue(page)
  async function select(id: string) {
    await page.getByRole('button',{name:'打开会话列表'}).click()
    await page.locator('[data-thread-id="'+id+'"]:visible').first().click()
  }
  await enqueue('queued')
  await select('other')
  await expect(toggle).toBeHidden()
  publish()
  await input.fill('normal')
  await input.press('Enter')
  await expect.poll(()=>direct).toEqual(['turn/start'])
  await select('demo')
  await expect(rows.first()).toContainText('queued')
  queue.items = []
  publish()
  await expect(toggle).toBeHidden()
})

test('long queues keep input and actions reachable on narrow, short and landscape screens', async ({page}) => {
  const {enqueue, rows, input, toggle} = await openQueue(page)
  for (let i = 0; i < 5; i++) await enqueue(String(i) + 'x'.repeat(80))
  for (const [width,height] of [[320,568],[390,844],[844,390],[390,360]]) {
    await page.setViewportSize({width,height})
    await rows.last().scrollIntoViewIfNeeded()
    for (const el of [input, toggle, page.getByTestId('turn-stop'), rows.last().getByTestId('queue-remove')]) {
      await expect(el).toBeInViewport({ratio:0.99})
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('desktop composer accepts dropped files and pasted screenshots without replacing the draft', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {input,add,queue} = await openQueue(page)
  const names: string[] = []
  await page.route('**/api/upload', route => {
    const name = route.request().postDataBuffer()?.toString('latin1').match(/filename="([^"]+)"/)?.[1] ?? ''
    names.push(name)
    return route.fulfill({json:{id:name,filename:name,path:'/uploads/'+name,isImage:name.endsWith('.png'),size:5}})
  })
  await input.fill('keep this')
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['hello'],'notes.txt',{type:'text/plain'}))
    data.items.add(new File(['{}'],'config.json',{type:'application/json'}))
    return data
  })
  await input.dispatchEvent('dragenter',{dataTransfer:transfer})
  await expect(page.getByText('松开即可上传附件')).toBeVisible()
  await input.dispatchEvent('dragleave',{dataTransfer:transfer})
  await expect(page.getByText('松开即可上传附件')).toHaveCount(0)
  await input.dispatchEvent('dragenter',{dataTransfer:transfer})
  await input.dispatchEvent('dragover',{dataTransfer:transfer})
  await input.dispatchEvent('drop',{dataTransfer:transfer})
  await expect(page.getByText('松开即可上传附件')).toHaveCount(0)
  await expect(page.getByText('notes.txt',{exact:true})).toBeVisible()
  await expect(add).toBeEnabled()
  const paste = await input.evaluate(el => {
    const data = new DataTransfer()
    data.setData('text/plain','native text')
    const dispatch = () => el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
    const text = dispatch()
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='),c=>c.charCodeAt(0))
    data.items.add(new File([png],'image.png',{type:'image/png'}))
    return [text,dispatch()]
  })
  expect(paste).toEqual([true,false])
  await expect(input).toHaveValue('keep this')
  await expect(page.getByAltText('image.png')).toBeVisible()
  await expect(add).toBeEnabled()
  expect(names).toEqual(['notes.txt','config.json','image.png'])
  await add.click()
  await expect.poll(() => queue.items.length).toBe(1)
  expect(queue.items[0].params).toMatchObject({input:[
    {type:'localImage',path:'/uploads/image.png'},
    {type:'text',text:'keep this\n[attached file: /uploads/notes.txt]\n[attached file: /uploads/config.json]'},
  ]})
})

test('refresh restores separate drafts and uploaded files without resending or reuploading', async ({page}) => {
  const {input,add,queue,uploads,direct,rejectNextAdd} = await openQueue(page)
  async function select(id: string) {
    await page.getByRole('button',{name:'打开会话列表'}).click()
    await page.locator('[data-thread-id="'+id+'"]:visible').first().click()
    await expect(input).toHaveAttribute('data-thread',id)
  }
  const body = '  未发送的文字\n第二行  '
  await input.fill(body)
  await page.locator('[data-composer] input[type=file]').setInputFiles({name:'notes.txt', mimeType:'text/plain', buffer:Buffer.from('hello')})
  await expect(add).toBeEnabled()
  await select('other')
  await expect(input).toHaveValue('')
  await input.fill('另一条草稿')
  await page.reload()
  await expect(input).toHaveValue('另一条草稿')
  await input.clear()
  await page.reload()
  await expect(input).toHaveAttribute('data-thread','other')
  await expect(input).toHaveValue('')
  await select('demo')
  await expect(input).toHaveValue(body)
  await expect(page.getByText('notes.txt',{exact:true})).toBeVisible()
  expect(direct).toEqual([])
  expect(queue.items).toHaveLength(0)
  rejectNextAdd()
  await add.click()
  await expect(input).toHaveValue(body)
  await page.reload()
  await expect(input).toHaveValue(body)
  await add.click()
  await expect.poll(()=>queue.items.length).toBe(1)
  await page.reload()
  await expect(input).toHaveAttribute('data-thread','demo')
  await expect(input).toHaveValue('')
  expect(uploads()).toBe(1)
})

test('inline quotes wrap and scroll with the native input, survive reload and copy and delete as whole units', async ({page}) => {
  const {input} = await openQueue(page)
  const body = '开头「第一段」中间「' + '一段会换行的中文和 abc 123。'.repeat(150) + '」末尾'
  await input.fill(body)
  await page.reload()
  await expect(input).toHaveValue(body)
  const ink = page.locator('[data-composer] .quote-ink')
  await expect(ink.locator('span')).toHaveCount(2)
  await input.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(() => input.evaluate(el => {
    const mirror = el.previousElementSibling!
    return Math.max(Math.abs(mirror.scrollTop - el.scrollTop),Math.abs(mirror.scrollHeight - el.scrollHeight))
  })).toBeLessThan(3)
  await input.focus()
  await input.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange(3,5))
  await expect.poll(() => input.evaluate(el => {
    const field = el as HTMLTextAreaElement
    return field.value.slice(field.selectionStart, field.selectionEnd)
  })).toBe('「第一段」')
  expect(await input.evaluate(el => {
    const clipboardData = new DataTransfer()
    el.dispatchEvent(new ClipboardEvent('copy', {clipboardData, bubbles:true, cancelable:true}))
    return clipboardData.getData('text/plain')
  })).toBe('「第一段」')
  await input.press('Backspace')
  await expect(input).toHaveValue(body.replace('「第一段」',''))
  await expect(ink.locator('span')).toHaveCount(1)
  await input.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange(4,4))
  await input.press('Delete')
  await expect(input).toHaveValue('开头中间末尾')
  await input.fill('甲「引用」乙')
  await input.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange(5,5))
  await input.press('Backspace')
  await expect(input).toHaveValue('甲乙')
  await input.press('Backspace')
  await expect(input).toHaveValue('乙')
  await input.clear()
  await expect(ink).toHaveCount(0)
})

test('touch submission keeps the keyboard target and permits typing before acknowledgement', async ({page}) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const {input,add,rows,queue} = await openQueue(page,gate)
  await input.fill('第一条')
  await input.evaluate(el => el.addEventListener('blur', () => el.setAttribute('data-blurred','yes')))
  await add.tap()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await page.keyboard.insertText('第二条')
  await expect(input).toHaveValue('第二条')
  await expect(add).toBeDisabled()
  release()
  await expect(rows.first()).toContainText('第一条')
  await expect(input).toBeFocused()
  await expect(input).not.toHaveAttribute('data-blurred','yes')
  await expect(input).toHaveValue('第二条')
  expect(queue.items).toHaveLength(1)
})

test('normal desktop send keeps focus for the next message', async ({page}) => {
  await page.setViewportSize({width:1280,height:800})
  const {input,direct} = await openQueue(page)
  await page.locator('[data-thread-id="other"]:visible').first().click()
  await input.fill('normal')
  await page.locator('[data-composer] button[title="发送"]').click()
  await expect.poll(()=>direct).toEqual(['turn/start'])
  await expect(input).toBeFocused()
  await page.keyboard.insertText('next')
  await expect(input).toHaveValue('next')
})
