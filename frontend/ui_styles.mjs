import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://127.0.0.1:5183/', { waitUntil: 'domcontentloaded' })
await sleep(1800)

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
const tab = page.locator('button:has-text("翻译风格")').first()
if (await tab.count()) {
  await tab.click()
  await sleep(500)
}
const chips = await page.locator('.chip-list .chip').allTextContents()
console.log('chips:', JSON.stringify(chips))
const first = page.locator('.chip-list .chip').first()
if (await first.count()) await first.click()
await sleep(400)

await page.screenshot({ path: 'D:/漫画汉化器/data/ui_styles.png' })
console.log('screenshot ok, errors:', JSON.stringify(errors.slice(0, 5)))
await browser.close()
