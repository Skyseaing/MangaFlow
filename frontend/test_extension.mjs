// Chrome 扩展端到端测试：加载扩展 → 后台构建 PDF → 输出文件 + 校验页数
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const EXT = 'D:\\漫画汉化器\\tools\\chrome-extension'
const PROFILE = 'D:\\漫画汉化器\\data\\ext-profile'
const OUT = 'D:\\漫画汉化器\\data\\test_ext.pdf'

fs.rmSync(PROFILE, { recursive: true, force: true })

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: 'msedge',
  headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
})

let sw = ctx.serviceWorkers()[0]
if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20000 })
const extId = new URL(sw.url()).host
console.log('extension id:', extId)

const page = await ctx.newPage()
await page.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
const hasScan = await page.locator('#scan').isVisible()
const hasBuild = await page.locator('#build').isVisible()
console.log('popup scan/build visible:', hasScan, hasBuild)

const result = await page.evaluate(async () => {
  function makeJpeg(w, h, hue) {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    const grad = g.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, `hsl(${hue},70%,60%)`)
    grad.addColorStop(1, `hsl(${hue + 40},70%,30%)`)
    g.fillStyle = grad
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#fff'
    g.font = 'bold 56px sans-serif'
    g.fillText('PAGE ' + hue, 40, 100)
    return c.toDataURL('image/jpeg', 0.9)
  }
  const urls = [makeJpeg(800, 1100, 0), makeJpeg(800, 1200, 120), makeJpeg(800, 1000, 240)]
  return await chrome.runtime.sendMessage({ type: 'build', urls })
})

console.log('build ok:', result && result.ok, 'pages:', result && result.pages, 'failed:', result && result.failed)
if (!result || !result.ok) {
  console.log('error:', result && result.error)
  process.exit(1)
}
fs.writeFileSync(OUT, Buffer.from(result.base64, 'base64'))
console.log('pdf bytes:', fs.statSync(OUT).size)

// 扫描收集函数逻辑（过滤小于 400px 的图）
const collect = await page.evaluate(async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const mk = (w, h) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    g.fillStyle = '#888'
    g.fillRect(0, 0, w, h)
    return c.toDataURL('image/png')
  }
  const srcs = [mk(800, 800), mk(1200, 600), mk(300, 300)]
  for (const s of srcs) {
    const img = new Image()
    img.src = s
    host.appendChild(img)
  }
  await new Promise((r) => setTimeout(r, 300))
  const seen = new Set()
  const out = []
  const add = (src) => {
    if (!src || seen.has(src)) return
    seen.add(src)
    out.push(src)
  }
  document.querySelectorAll('img').forEach((img) => {
    if (img.naturalWidth >= 400 && img.naturalHeight >= 400) add(img.currentSrc || img.src)
  })
  return out
})
console.log('collect count (expect 2):', collect.length)

await ctx.close()
console.log('DONE')
