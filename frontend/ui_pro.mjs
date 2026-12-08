import { chromium } from 'playwright-core'

const URL = 'http://127.0.0.1:5183/'
const JPEG = 'D:/漫画汉化器/data/ui_pro'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('console error:', m.text())
  })
  page.on('pageerror', (e) => console.log('pageerror:', e.message))

  await page.goto(URL, { waitUntil: 'domcontentloaded' })
  await sleep(1500)

  // 1) 空状态
  const hasDrop = await page.locator('.dropzone').count()
  const cards = await page.locator('.card').count()
  console.log('empty state: dropzone', hasDrop, 'history cards', cards)
  await page.screenshot({ path: JPEG + '_empty.png' })

  // 2) 上传测试页，等待章节工作台
  await page.setInputFiles('input[type=file]', 'D:/漫画汉化器/data/test_page.png')
  await page.waitForSelector('.workspace', { timeout: 60000 })
  console.log('workspace ready')

  // 等待自动生成效果图
  await page.waitForSelector('.canvas-page img[src*="_final.png"]', { timeout: 60000 })
  console.log('auto preview generated')

  const thumbCount = await page.locator('.thumb').count()
  const itemCount = await page.locator('.panel .item').count()
  const finalSrc = await page.locator('.canvas-page img[src*="_final.png"]').getAttribute('src')
  console.log('thumbs', thumbCount, 'items', itemCount, 'final?', Boolean(finalSrc))
  await page.screenshot({ path: JPEG + '_workspace.png' })

  // 3) 视图切换
  await page.getByRole('tab', { name: '原图' }).click()
  await sleep(300)
  const origVisible = await page.locator('.canvas-page img[src*="uploads"]').count()
  console.log('original view image:', origVisible)
  await page.screenshot({ path: JPEG + '_original.png' })

  await page.getByRole('tab', { name: '对比' }).click()
  await sleep(400)
  const hasHandle = await page.locator('.split-handle').count()
  console.log('compare slider handle:', hasHandle)
  // 从卷帘手柄拖到画布左侧 25%
  const handleBox = await page.locator('.split-handle').boundingBox()
  const canvasBox = await page.locator('.canvas-page').boundingBox()
  if (handleBox && canvasBox) {
    const cy = handleBox.y + handleBox.height / 2
    await page.mouse.move(handleBox.x + handleBox.width / 2, cy)
    await page.mouse.down()
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.25, cy, { steps: 8 })
    await page.mouse.up()
    const style = await page.locator('.canvas-page img[src*="_final.png"]').evaluate((el) => el.style.clipPath)
    console.log('clipPath after drag:', style)
  }
  await page.screenshot({ path: JPEG + '_compare.png' })

  // 并排
  await page.getByRole('button', { name: '并排' }).click()
  await sleep(300)
  console.log('side compare panes:', await page.locator('.side-pane').count())
  await page.screenshot({ path: JPEG + '_side.png' })

  // 4) 编辑并保存（Ctrl+Enter）→ 自动刷新效果图
  await page.getByRole('tab', { name: '汉化效果图' }).click()
  await sleep(300)
  await page.locator('.panel .item').nth(1).locator('.item-row').click()
  await sleep(300)
  const ta = page.locator('.panel .item.sel textarea')
  await ta.fill('（UI 测试）我上学要迟到了！')
  await ta.press('Control+Enter')
  await sleep(2500)
  const savedText = await page.locator('.panel .item').nth(1).locator('.item-cn').innerText()
  console.log('saved item text:', savedText)
  const loadingGone = (await page.locator('.canvas-loading').count()) === 0
  console.log('preview loading finished:', loadingGone)
  await page.screenshot({ path: JPEG + '_edited.png' })

  // 5) 导出弹窗
  await page.getByRole('button', { name: '预览并导出' }).click()
  await sleep(500)
  const dialogOpen = await page.locator('dialog[open]').count()
  const progress = await page.locator('dialog[open] .progress-wrap span.muted').innerText()
  console.log('export dialog:', dialogOpen, '|', progress)
  await page.screenshot({ path: JPEG + '_export.png' })
  await page.keyboard.press('Escape')
  await sleep(300)
  console.log('dialog closed:', (await page.locator('dialog[open]').count()) === 0)

  // 6) 快捷键
  await page.keyboard.press('2')
  await sleep(200)
  const v2 = await page.locator('.canvas-page img[src*="uploads"]').count()
  await page.keyboard.press('3')
  await sleep(200)
  const v3 = await page.locator('.split-handle').count()
  await page.keyboard.press('1')
  await sleep(200)
  console.log('hotkeys: 2->original', v2, '3->compare', v3)

  // 7) 术语表弹窗
  await page.getByRole('button', { name: '术语表' }).click()
  await sleep(400)
  const glossaryOpen = await page.locator('dialog[open] .glossary-input').count()
  console.log('glossary dialog:', glossaryOpen)
  await page.screenshot({ path: JPEG + '_glossary.png' })
  await page.keyboard.press('Escape')

  await browser.close()
  console.log('DONE')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})