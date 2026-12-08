import { chromium } from 'playwright-core'

const base = 'http://127.0.0.1:5183'
const files = [
  'D:/漫画汉化器/data/test_assets/page01.png',
  'D:/漫画汉化器/data/test_assets/page02.png',
  'D:/漫画汉化器/data/test_assets/page03.png',
]

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => {
  if (m.type() === 'error') console.log('console error:', m.text())
})
await page.goto(base)
await page.waitForSelector('.drop')
await page.setInputFiles('input[type=file]', files)
await page.waitForSelector('.list li', { timeout: 180000 })
await page.waitForTimeout(1200)

const thumbs = await page.locator('.thumb').count()
const items = await page.locator('.list li').count()
const pager = await page.locator('.pager').innerText()
const firstCn = await page.locator('.list li .cn').first().innerText()

console.log('title:', await page.title())
console.log('thumbs:', thumbs, 'items:', items)
console.log('pager:', pager.replace(/\s+/g, ' '))
console.log('first translation:', firstCn)

// 切到第二页
await page.locator('.thumb').nth(1).click()
await page.waitForTimeout(400)
const pager2 = await page.locator('.pager').innerText()
console.log('after switch:', pager2.replace(/\s+/g, ' '))

await page.screenshot({ path: 'D:/漫画汉化器/data/ui_m2.png' })
console.log('screenshot saved')
await browser.close()
