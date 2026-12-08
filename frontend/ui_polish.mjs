import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto('http://127.0.0.1:5183/?cid=bd647f5cbf78', {
  waitUntil: 'networkidle',
  timeout: 120000,
})
await page.waitForTimeout(3000)

const btn = page.locator('button', { hasText: '口吻润色' }).first()
console.log('button count:', await page.locator('button:has-text("口吻润色")').count())

// 关掉首次打开时的免责声明弹窗（勾选 + 接受）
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
  await page.waitForTimeout(600)
  console.log('dialog closed:', !(await page.locator('dialog[open]').count()))
}

await btn.click()

let toastText = ''
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1000)
  const t = await page.locator('.toast').first().textContent().catch(() => '')
  if (t && t.trim()) {
    toastText = t.trim()
    break
  }
}
console.log('toast:', toastText)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_polish.png' })
await browser.close()
