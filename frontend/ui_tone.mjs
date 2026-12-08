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
await page.locator('.settings-tabs button:has-text("翻译风格")').click()
await sleep(400)

const options = await page.locator('select').first().locator('option').allTextContents()
console.log('style options:', JSON.stringify(options))

await page.locator('select').first().selectOption('custom')
await sleep(300)
const field = page.locator('.field:has-text("自定义风格要求") textarea')
console.log('custom textarea count:', await field.count())
await field.fill('像日漫汉化组那样痞气一点，台词要短、带脏话，不要翻译腔')
await page.screenshot({ path: 'D:/漫画汉化器/data/ui_tone_custom.png' })

await page.locator('button:has-text("保存并启用")').click()
await sleep(1600)
const saved = await page.evaluate(async () => (await fetch('/api/settings')).json())
console.log('saved style:', saved.translate.style, '| custom:', JSON.stringify(saved.translate.style_custom))
console.log('notes kept:', saved.translate.character_notes.length, '| few_shot kept:', saved.translate.few_shot.length)

// 恢复「成熟直白」原始设置（先清空自定义文本再切回）
await page.locator('button:has-text("翻译设置")').click()
await sleep(600)
await page.locator('.settings-tabs button:has-text("翻译风格")').click()
await sleep(300)
await page.locator('select').first().selectOption('custom')
await sleep(250)
await page.locator('.field:has-text("自定义风格要求") textarea').fill('')
await page.locator('select').first().selectOption('mature')
await sleep(200)
await page.locator('button:has-text("保存并启用")').click()
await sleep(1400)
const restored = await page.evaluate(async () => (await fetch('/api/settings')).json())
console.log('restored style:', restored.translate.style, '| custom:', JSON.stringify(restored.translate.style_custom))
console.log('errors:', JSON.stringify(errors.slice(0, 5)))
await browser.close()
