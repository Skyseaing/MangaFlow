import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://127.0.0.1:8018/', { waitUntil: 'domcontentloaded' })
await sleep(1500)

const dlgOpen = page.locator('dialog[open]')
if (await dlgOpen.count()) {
  const ack = dlgOpen.locator('.disclaimer-ack input[type=checkbox]').first()
  if (await ack.count()) await ack.check().catch(() => {})
  const accept = dlgOpen.locator('.disclaimer-accept').first()
  if (await accept.count()) await accept.click().catch(() => page.keyboard.press('Escape'))
  await sleep(500)
}

await page.locator('button:has-text("翻译设置")').click()
await sleep(700)
await page.locator('.settings-tabs button:has-text("翻译风格")').click()
await sleep(400)
const opts = await page.locator('select').first().locator('option').allTextContents()
console.log('portable style options:', JSON.stringify(opts))
console.log('current style:', await page.locator('select').first().inputValue())
console.log('errors:', JSON.stringify(errors.slice(0, 5)))
await browser.close()
