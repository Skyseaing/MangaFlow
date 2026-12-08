import fs from 'node:fs'
import { chromium } from 'playwright-core'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CID = process.argv[2] || 'a49b99819b5c'

const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(`http://127.0.0.1:5183/?cid=${CID}`, { waitUntil: 'networkidle' })
await page.waitForSelector('.list li', { timeout: 20000 })
console.log('pages:', await page.locator('.thumb').count(), 'items:', await page.locator('.list li').count())
console.log('导出按钮数:', await page.locator('header button', { hasText: '导出' }).count())

const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.locator('header button', { hasText: '导出 PDF' }).click(),
])
await download.saveAs('D:/漫画汉化器/data/ui_download.pdf')
console.log('download:', download.suggestedFilename(), 'bytes:', fs.statSync('D:/漫画汉化器/data/ui_download.pdf').size)

await page.screenshot({ path: 'D:/漫画汉化器/data/ui_m4.png' })
console.log('screenshot saved')
await browser.close()