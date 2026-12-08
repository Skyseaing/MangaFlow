// 首页「资源与工具」侧边栏 UI 冒烟测试
import { chromium } from 'playwright-core'

const BASE = 'http://127.0.0.1:5183'
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const logs = []
page.on('console', (m) => logs.push(m.text()))
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message))

async function home() {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.empty', { timeout: 20000 })
  await page.waitForTimeout(600)
}

await home()
await page.waitForSelector('.sidebar-tools', { timeout: 8000 })

const sidebarVisible = await page.isVisible('.sidebar-tools')
const cards = await page.locator('.sidebar-card').count()
const siteLinks = await page
  .locator('.sc-site')
  .evaluateAll((els) => els.map((e) => ({ href: e.getAttribute('href'), target: e.getAttribute('target'), rel: e.getAttribute('rel') })))
const dl = await page.locator('.sc-actions a').first().evaluate((e) => ({ href: e.getAttribute('href'), download: e.hasAttribute('download') }))
const resp = await page.evaluate(async (u) => {
  const r = await fetch(u)
  return { status: r.status, type: r.headers.get('content-type'), len: r.headers.get('content-length') }
}, dl.href)
console.log('sidebar visible:', sidebarVisible, 'cards:', cards)
console.log('sites:', JSON.stringify(siteLinks))
console.log('download:', JSON.stringify(dl), JSON.stringify(resp))

await page.click('.sc-actions button')
await page.waitForTimeout(500)
const dlgOpen = await page.evaluate(() => !!document.querySelector('.tutorial-dialog')?.open)
const tutInfo = await page.evaluate(() => ({
  h1: document.querySelector('.tutorial-body h1')?.textContent?.trim() || '',
  tables: document.querySelectorAll('.tutorial-body table').length,
  images: document.querySelectorAll('.tutorial-body img').length,
  pdf: document.querySelector('.tutorial-dialog a[href*="tutorial-newbie"]')?.getAttribute('href') || '',
}))
console.log('tutorial open:', dlgOpen, '| h1:', tutInfo.h1.slice(0, 14), '| tables:', tutInfo.tables, '| images:', tutInfo.images, '| pdf:', tutInfo.pdf)
await page.keyboard.press('Escape')
await page.waitForTimeout(350)
const dlgClosed = await page.evaluate(() => !document.querySelector('.tutorial-dialog')?.open)
console.log('tutorial closed:', dlgClosed)

await page.click('.sidebar-toggle')
await page.waitForTimeout(350)
const collapsed = await page.locator('.sidebar-tools.collapsed').count()
const stored = await page.evaluate(() => localStorage.getItem('comic.sidebarCollapsed'))

await home()
const stillCollapsed = await page.locator('.sidebar-tools.collapsed').count()
console.log('collapsed:', collapsed, 'stored:', stored, 'after reload:', stillCollapsed)

await page.click('.sidebar-toggle')
await page.waitForTimeout(350)
const expanded = await page.locator('.sidebar-tools:not(.collapsed)').count()
console.log('expanded again:', expanded)

await page.screenshot({ path: '../data/ui_sidebar.png' })

await page.setViewportSize({ width: 1200, height: 900 })
await page.waitForTimeout(500)
const narrowDisplay = await page.evaluate(() => getComputedStyle(document.querySelector('.sidebar-tools')).display)
const toggleVisible = await page.locator('.sidebar-mobile-toggle').isVisible()
await page.click('.sidebar-mobile-toggle')
await page.waitForTimeout(350)
const drawerOpen = await page.locator('.sidebar-tools.mobile-open').isVisible()
await page.screenshot({ path: '../data/ui_sidebar_mobile.png' })
await page.locator('.sidebar-mask').click({ position: { x: 10, y: 10 } })
await page.waitForTimeout(350)
const drawerClosed = (await page.locator('.sidebar-tools.mobile-open').count()) === 0
console.log('narrow: aside display:', narrowDisplay, 'toggle:', toggleVisible, 'drawer:', drawerOpen, 'closed:', drawerClosed)

console.log('errors:', logs.filter((l) => /error|pageerror/i.test(l)).slice(0, 5))
await browser.close()
console.log('DONE')
