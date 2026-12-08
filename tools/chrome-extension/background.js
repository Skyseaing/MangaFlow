// 后台：负责跨域取图（扩展 Service Worker 不受页面 CORS 限制）、压缩成 JPEG、拼 PDF。
importScripts('pdf-builder.js')

const MAX_WIDTH = 1600
const QUALITY = 0.9

async function imageToJpeg(url) {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const blob = await res.blob()
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, MAX_WIDTH / bmp.width)
  const w = Math.max(1, Math.round(bmp.width * scale))
  const h = Math.max(1, Math.round(bmp.height * scale))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bmp, 0, 0, w, h)
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY })
  const buf = await out.arrayBuffer()
  return { data: new Uint8Array(buf), w, h }
}

function bytesToBase64(bytes) {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'build') return
  ;(async () => {
    const pages = []
    let failed = 0
    for (const url of msg.urls) {
      try {
        const p = await imageToJpeg(url)
        if (p.data.length && p.w > 0 && p.h > 0) pages.push(p)
      } catch (e) {
        failed += 1
      }
    }
    if (!pages.length) {
      sendResponse({ ok: false, error: '没有一张图片能成功读取（可能被网站防盗链拦截，或页面上没有大图）' })
      return
    }
    const bytes = self.ComicPDF.buildPdf(pages)
    sendResponse({ ok: true, base64: bytesToBase64(bytes), pages: pages.length, failed })
  })().catch((e) => {
    sendResponse({ ok: false, error: e && e.message ? e.message : String(e) })
  })
  return true // 异步 sendResponse
})
