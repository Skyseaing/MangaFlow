import { chromium } from 'playwright-core'
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 160)))
page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 300)))
await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)
console.log('title:', await page.title())
console.log('buttons:', (await page.locator('button').allInnerTexts()).slice(0, 30))
console.log('body:', (await page.locator('body').innerText()).slice(0, 400))
await page.screenshot({ path: 'D:/漫画汉化器/data/diag_ui.png' })
await browser.close()
