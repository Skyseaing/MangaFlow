import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto('http://127.0.0.1:5183/', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)
await page.click('button:has-text("安装教程")')
await page.waitForTimeout(1000)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_tutorial.png' })
await page.evaluate(() => {
  const body = document.querySelector('.tutorial-body')
  body.scrollTop = 4300
})
await page.waitForTimeout(500)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_tutorial_mid.png' })
console.log('shots ok')
await browser.close()
