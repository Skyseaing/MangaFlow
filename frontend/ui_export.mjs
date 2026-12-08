import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.goto('http://127.0.0.1:5183/', { waitUntil: 'domcontentloaded' })
await sleep(2000)

const dlgOpen = page.locator('dialog[open]')
if (await dlgOpen.count()) {
  const ack = dlgOpen.locator('.disclaimer-ack input[type=checkbox]').first()
  if (await ack.count()) await ack.check().catch(() => {})
  const accept = dlgOpen.locator('.disclaimer-accept').first()
  if (await accept.count()) {
    await accept.click().catch(async () => page.keyboard.press('Escape'))
  } else {
    await page.keyboard.press('Escape')
  }
  await sleep(600)
}

await page.setInputFiles('input[type=file]', 'D:/漫画汉化器/data/test_page.png')
await page.waitForSelector('.workspace', { timeout: 60000 })
await page.waitForSelector('.canvas-page img[src*="_final.png"]', { timeout: 90000 })
await sleep(1200)

// 打开「预览并导出」→ PDF 命名
await page.locator('button:has-text("预览并导出")').first().click()
await sleep(600)
console.log('rows:', await page.locator('.export-row').count())
await page.locator('.export-row:has-text("导出整章 PDF")').click()
await sleep(400)
const input = page.locator('.naming-input')
console.log('default name:', await input.inputValue())
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_export_name.png' })

// 输入无前缀名称 → 确认导出 → 截获下载文件名（验证自动补前缀）
await input.fill('我的漫画 第1章')
const [pdfDl] = await Promise.all([
  page.waitForEvent('download', { timeout: 120000 }),
  page.locator('button:has-text("确认导出")').click(),
])
console.log('pdf download filename:', pdfDl.suggestedFilename())

// PNG 命名 + 下载
await page.locator('button:has-text("预览并导出")').first().click()
await sleep(600)
await page.locator('.export-row:has-text("下载当前页 PNG")').click()
await sleep(400)
console.log('png default:', await page.locator('.naming-input').inputValue())
const [pngDl] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.locator('button:has-text("确认下载")').click(),
])
console.log('png download filename:', pngDl.suggestedFilename())

console.log('errors:', JSON.stringify(errors.slice(0, 5)))
await browser.close()
