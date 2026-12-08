import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.goto('http://127.0.0.1:5183/', { waitUntil: 'domcontentloaded' })
await sleep(2200)

const dlg = page.locator('dialog[open]')
if (await dlg.count()) {
  const ack = dlg.locator('.disclaimer-ack input[type=checkbox]').first()
  if (await ack.count()) await ack.check().catch(() => {})
  const accept = dlg.locator('.disclaimer-accept').first()
  if (await accept.count()) await accept.click().catch(() => {})
  await sleep(600)
}

// 清掉上一次测试留下的队列记录
await page.evaluate(() => fetch('/api/queue/clear', { method: 'POST' }))
await sleep(800)

// 一次拖入两本（CBZ + PDF）→ 批量排队
await page.setInputFiles('input[type=file]', [
  'D:/漫画汉化器/data/test_assets/book_a.cbz',
  'D:/漫画汉化器/data/test_assets/book_b.pdf',
])
await page.waitForSelector('.batch-queue', { timeout: 30000 })
await sleep(600)
console.log('rows:', await page.locator('.batch-row').count())
console.log(
  'initial:',
  JSON.stringify(
    await page.locator('.batch-row').evaluateAll((els) =>
      els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    ),
  ),
)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_queue_running.png' })

let finished = false
for (let i = 0; i < 120; i++) {
  await sleep(2000)
  const active = await page.locator('.batch-row.processing, .batch-row.queued').count()
  const fin = await page.locator('.batch-row.done, .batch-row.error').count()
  if (i % 3 === 0) {
    console.log(
      `tick ${i}:`,
      JSON.stringify(
        await page.locator('.batch-row').evaluateAll((els) =>
          els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
        ),
      ),
    )
  }
  if (active === 0 && fin >= 2) {
    finished = true
    break
  }
}
console.log('finished:', finished)
await sleep(2500)
console.log(
  'final:',
  JSON.stringify(
    await page.locator('.batch-row').evaluateAll((els) =>
      els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    ),
  ),
)
console.log('history cards:', await page.locator('.card').count())
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_queue_done.png' })

console.log('errors:', JSON.stringify(errors.slice(0, 5)))
await browser.close()
