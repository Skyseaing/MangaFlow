import { chromium } from 'playwright-core'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CID = process.argv[2] || '2d18a94190c8'

const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

await page.goto(`http://127.0.0.1:5183/?cid=${CID}`, { waitUntil: 'networkidle' })
await page.waitForSelector('.list li', { timeout: 20000 })
console.log('items:', await page.locator('.list li').count())
console.log('pages:', await page.locator('.thumb').count())
console.log('title:', await page.title())

// 点第 2 条（已锁定）→ 编辑框出现
await page.locator('.list li').nth(1).locator('.row').click()
await page.waitForSelector('.edit textarea')
const before = await page.locator('.edit textarea').inputValue()
console.log('编辑框预填:', before)

// 改内容并保存
await page.fill('.edit textarea', '【UI测试】我上学要迟到了！')
await page.locator('.edit-actions button', { hasText: '保存' }).click()
await page.waitForTimeout(1000)
const after = await page.locator('.list li').nth(1).locator('.cn').innerText()
console.log('保存后列表显示:', after)

// 术语表弹窗
await page.locator('header button', { hasText: '术语表' }).click()
await page.waitForSelector('.modal')
console.log('术语表内容:', await page.locator('.modal textarea').inputValue())
await page.locator('.modal button', { hasText: '取消' }).click()

// 重译本页按钮存在
console.log('重译本页按钮:', await page.locator('header button', { hasText: '重译本页' }).count())

await page.locator('.list li').nth(1).locator('.row').click()
await page.waitForTimeout(400)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_m3.png' })
console.log('screenshot saved')
await browser.close()