import { expect, test } from '@playwright/test'

test('usage details handle multiple pools, explicit redemption and unknown outcomes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addInitScript(() => localStorage.setItem('codex-server.last-thread', 'test'))
  await page.route(/^https?:\/\/[^/]+\/api\//, (route) =>
    route.fulfill({ json: { authEnabled: false, configured: false, projects: [], assignments: {} } }),
  )
  const thread = {
    id: 'test',
    preview: 'Sample',
    cwd: '/demo',
    status: { type: 'idle' },
    turns: [],
    updatedAt: 1700000000,
  }
  const now = Math.floor(Date.now() / 1000)
  const rateLimits = {
    limitId: 'codex',
    primary: { windowDurationMins: 10080, usedPercent: 56, resetsAt: now + 3600 },
    credits: { balance: '22.75', unlimited: false, hasCredits: true },
  }
  const other = {
    limitName: 'Sample pool',
    primary: { windowDurationMins: 300, usedPercent: 10, resetsAt: now + 3600 },
  }
  const credits = [
    { status: 'available', id: 'sample', title: 'December', resetType: 'codexRateLimits', expiresAt: now + 86400 },
  ]
  const attempts: { creditId: string; idempotencyKey: string }[] = []
  let reads = 0
  await page.routeWebSocket('**/api/ws', (ws) => {
    ws.onMessage((raw) => {
      const { method, id, params } = JSON.parse(raw.toString())
      let result: unknown = { data: [] }
      switch (method) {
        case 'thread/list':
          result = { data: params.archived ? [] : [thread] }
          break
        case 'thread/resume':
        case 'thread/read':
          result = { thread }
          break
        case 'account/rateLimits/read':
          reads++
          result = {
            rateLimits,
            rateLimitsByLimitId: { codex: rateLimits, other },
            rateLimitResetCredits: { availableCount: credits.length, credits },
          }
          break
        case 'account/rateLimitResetCredit/consume':
          attempts.push(params)
          if (attempts.length === 1) {
            ws.send(JSON.stringify({ kind: 'rpc_result', id, error: { code: -1, message: 'Timeout' } }))
            return
          }
          credits.length = 0
          rateLimits.primary.usedPercent = 0
          result = { outcome: 'reset' }
          break
      }
      ws.send(JSON.stringify({ kind: 'rpc_result', id, result }))
    })
    ws.send(JSON.stringify({ kind: 'status', status: { connected: true, epoch: 1 } }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: '打开会话列表' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.locator('.pref-sheet')
  await dialog.getByRole('button', { name: /^用量/ }).click()
  await expect(dialog.getByRole('progressbar')).toHaveCount(2)
  for (const text of ['Sample pool', '剩余 44%', '剩余 90%', '22.75', 'December'])
    await expect(dialog).toContainText(text)
  const redeem = dialog.getByRole('button', { name: '使用', exact: true })
  page.once('dialog', (d) => d.dismiss())
  await redeem.click()
  expect(attempts).toHaveLength(0)
  const before = reads
  page.once('dialog', (d) => d.accept())
  await redeem.click()
  await expect(dialog).toContainText('结果未确认')
  await expect.poll(() => reads).toBeGreaterThan(before)
  expect(attempts).toHaveLength(1)
  page.once('dialog', (d) => d.accept())
  await redeem.click()
  await expect(dialog).toContainText('已重置限额')
  await expect(dialog).toContainText('剩余 100%')
  expect(attempts).toHaveLength(2)
  expect(attempts[1].creditId).toBe('sample')
  expect(attempts[1].idempotencyKey).toBeTruthy()
  expect(attempts[1]).toEqual(attempts[0])
  await expect(redeem).toHaveCount(0)
})
