import { expect, test } from '@playwright/test'

test('appearance preferences update immediately, persist and reset on a compact screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route(/^https?:\/\/[^/]+\/api\//, (r) =>
    r.fulfill({ json: { authEnabled: false, configured: false, projects: [], assignments: {} } }),
  )
  await page.routeWebSocket('**/api/ws', (ws) => {
    ws.onMessage((raw) => {
      const { id } = JSON.parse(String(raw))
      ws.send(JSON.stringify({ kind: 'rpc_result', id, result: { data: [] } }))
    })
    ws.send(JSON.stringify({ kind: 'status', status: { connected: true, epoch: 1 } }))
  })
  const sheet = page.getByRole('dialog', { name: '设置' })
  const click = (name: string) => sheet.getByRole('button', { name, exact: true }).click({ timeout: 4000 })
  await page.goto('/')
  await page.getByRole('button', { name: '打开会话列表' }).click({ timeout: 4000 })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await click('外观')
  const theme = sheet.locator('.appearance .pref-row').first()
  const foreground = () => theme.evaluate(el => getComputedStyle(el).color)
  for (const name of ['浅色', '深色']) {
    const target = sheet.getByRole('button', { name, exact: true })
    await target.hover()
    const before = await foreground()
    await page.mouse.down()
    const pressed = await foreground()
    await page.mouse.up()
    expect(pressed).toBe(before)
    await expect(target).toHaveAttribute('aria-pressed', 'true')
    expect(await foreground()).toBe(await theme.evaluate(el => getComputedStyle(el.parentElement!).color))
  }
  await sheet.locator('.pref-choice').filter({ hasText: '预设' }).click()
  await click('纯黑 OLED')
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'oled')
  const color = sheet.getByLabel('强调色')
  await expect(color).toHaveValue('#ffffff')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content','#000000')
  await color.fill('#cc22cc')
  await click('浅色')
  await expect(color).toHaveValue('#0369a1')
  await click('深色')
  await expect(color).toHaveValue('#cc22cc')
  await click('增强')
  const motion = sheet.getByRole('switch', {name:'动画效果'})
  await motion.scrollIntoViewIfNeeded()
  await sheet.evaluate(async el => {
    await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))
  })
  for (const enabled of [false,true,false,true]) {
    await motion.click()
    await expect(motion).toHaveAttribute('aria-checked',String(enabled))
    const stable=await sheet.evaluate(async el=>{
      const body=el.querySelector('.pref-body')!
      for(let i=0;i<12;i++){
        await new Promise(requestAnimationFrame)
        if([el,body].some(node=>getComputedStyle(node).transform!=='none'||getComputedStyle(node).opacity!=='1'))return false
      }
      return true
    })
    expect(stable).toBe(true)
  }
  await expect(page.locator('html')).toHaveClass(/contrast-enhanced/)
  expect(await sheet.locator('.pref-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  page.once('dialog', (d) => d.accept())
  await click('恢复默认外观')
  await expect(color).toHaveValue('#38bdf8')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'codex')
})
