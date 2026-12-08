// 翻译设置弹窗 UI 测试（headless Edge）
import { chromium } from 'playwright-core'

const EDGE =
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const URL = process.env.URL || 'http://127.0.0.1:5183'

const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => {
  if (m.type() === 'error') console.log('console error:', m.text().slice(0, 150))
})

await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)

// 打开设置
await page.getByRole('button', { name: '翻译设置' }).click()
const dlg = page.locator('.settings-dialog[open]')
await dlg.waitFor({ state: 'visible', timeout: 8000 })
console.log('dialog open; online tab active:', await dlg.getByRole('button', { name: '在线 API' }).isVisible())
const keyInput = dlg.locator('input[type="password"]')
console.log('key placeholder:', (await keyInput.getAttribute('placeholder'))?.slice(0, 40))
console.log('provider options:', await dlg.locator('select option').allInnerTexts())
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_settings_online.png' })

// 切本地 tab 并扫描
await dlg.getByRole('button', { name: '本地离线模型' }).click()
await dlg.getByRole('button', { name: '扫描本机模型服务' }).click()
await dlg.locator('.local-service').first().waitFor({ timeout: 20000 })
const svc = await dlg.locator('.local-service .svc-title').first().innerText()
const chips = dlg.locator('.model-chip')
console.log('local service:', svc.replace(/\s+/g, ' '), 'chips:', await chips.count())

// 选 qwen2.5:latest 并测试
await chips.filter({ hasText: 'qwen2.5:latest' }).first().click()
await dlg.getByRole('button', { name: '测试连接' }).click()
await dlg.locator('.test-result').waitFor({ timeout: 90000 })
const testText = await dlg.locator('.test-result').innerText()
console.log('local test result:', testText.slice(0, 120))
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_settings_local.png' })

// 保存并启用
await dlg.getByRole('button', { name: '保存并启用' }).click()
await dlg.waitFor({ state: 'hidden', timeout: 10000 })
await page.waitForTimeout(800)
const tag = await page.locator('.engine-tag').innerText()
console.log('engine tag after save:', tag)
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_settings_saved.png' })

// 恢复在线
await page.getByRole('button', { name: '翻译设置' }).click()
const dlg2 = page.locator('.settings-dialog[open]')
await dlg2.waitFor({ state: 'visible', timeout: 8000 })
await dlg2.getByRole('button', { name: '在线 API' }).click()
await dlg2.getByRole('button', { name: '保存并启用' }).click()
await dlg2.waitFor({ state: 'hidden', timeout: 10000 })
await page.waitForTimeout(800)
console.log('engine tag after restore:', await page.locator('.engine-tag').innerText())

await browser.close()
console.log('DONE')
