const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

test('connect, restore and change server at mobile width', async t => {
  const browser = await chromium.launch({channel:process.env.PW_CHANNEL || 'msedge'})
  t.after(() => browser.close())
  const page = await browser.newPage({viewport:{width:360,height:720},hasTouch:true})
  await page.route('https://launcher.invalid/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1) || 'index.html'
    return route.fulfill({path:path.join(__dirname,'www',name)})
  })
  await page.addInitScript(() => {
    window.opens = []
    window.Capacitor = {Plugins:{Server:{
      current:async () => ({origin:localStorage.server || '', adding:location.search === '?add'}),
      open:async ({address}) => {
        window.opens.push(address)
        if (address.includes('offline')) await new Promise((_,reject) => {
          window.fail = () => reject(Error('无法连接'))
        })
        if (address.includes('/bad')) throw Error('invalid')
        localStorage.server = new URL(address).origin
        return {origin:localStorage.server}
      }
    }}}
  })
  await page.goto('https://launcher.invalid/')
  assert.deepEqual(await page.evaluate(() => window.opens),[])
  await page.fill('input','https://example.com/')
  await page.click('button')
  await page.waitForFunction(() => localStorage.server === 'https://example.com')
  await page.reload()
  await page.waitForFunction(() => document.querySelector('input').value === 'https://example.com')
  assert.deepEqual(await page.evaluate(() => window.opens),[])
  await page.fill('input','https://example.com/bad')
  await page.click('button')
  await page.getByText('invalid').waitFor()
  assert.equal(await page.evaluate(() => localStorage.server),'https://example.com')
  assert.equal(await page.evaluate(() => document.body.scrollWidth),360)
  await page.goto('https://launcher.invalid/?add')
  await page.getByRole('heading',{name:'Codex Server'}).waitFor()
  assert.equal(await page.inputValue('input'),'')
  assert.equal(await page.evaluate(() => localStorage.server),'https://example.com')
  await page.fill('input','https://offline.example.com')
  await page.click('button')
  await page.getByText('连接中…').waitFor()
  await page.evaluate(() => { document.querySelector('form').requestSubmit(); window.fail() })
  await page.getByText('无法连接').waitFor()
  assert.equal(await page.inputValue('input'),'https://offline.example.com')
  assert.equal(await page.evaluate(() => localStorage.server),'https://example.com')
  assert.equal(await page.evaluate(() => window.opens.length),1)
  await page.fill('input','https://second.example.com')
  await page.click('button')
  await page.waitForFunction(() => localStorage.server === 'https://second.example.com')
})
