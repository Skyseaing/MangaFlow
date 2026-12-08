// 弹窗：扫描当前页图片 → 交给后台取图并生成 PDF → 触发下载
const scanBtn = document.getElementById('scan')
const buildBtn = document.getElementById('build')
const statusEl = document.getElementById('status')
const listEl = document.getElementById('list')

let images = []

function setStatus(text) {
  statusEl.textContent = text
}

function render() {
  listEl.innerHTML = ''
  for (const src of images.slice(0, 30)) {
    const li = document.createElement('li')
    const img = document.createElement('img')
    img.src = src
    img.alt = ''
    img.loading = 'lazy'
    const name = document.createElement('span')
    name.className = 'name'
    name.textContent = decodeURIComponent(src.split('/').pop().split('?')[0] || src)
    li.appendChild(img)
    li.appendChild(name)
    listEl.appendChild(li)
  }
  buildBtn.disabled = !images.length
}

async function scan() {
  scanBtn.disabled = true
  setStatus('正在扫描本页图片…')
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab || !tab.id) throw new Error('没有活动标签页')
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const seen = new Set()
        const out = []
        const add = (src) => {
          if (!src || seen.has(src)) return
          seen.add(src)
          out.push(src)
        }
        document.querySelectorAll('img').forEach((img) => {
          if (img.naturalWidth >= 400 && img.naturalHeight >= 400) {
            add(img.currentSrc || img.src)
          }
        })
        document.querySelectorAll('img[data-src], img[data-original], img[data-lazy-src]').forEach((img) => {
          add(img.dataset.src || img.dataset.original || img.dataset.lazySrc)
        })
        return out
      },
    })
    images = (result || []).filter(Boolean)
    render()
    setStatus(images.length ? `找到 ${images.length} 张图片，点「生成 PDF」。` : '这一页没有找到大图（≥400px）。')
  } catch (e) {
    setStatus('扫描失败：' + (e.message || e))
  } finally {
    scanBtn.disabled = false
  }
}

async function build() {
  if (!images.length) return
  scanBtn.disabled = true
  buildBtn.disabled = true
  setStatus(`正在取图并生成 PDF（${images.length} 张，跨域取图可能要一会儿）…`)
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'build', urls: images })
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || '生成失败')
    const bin = atob(resp.base64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const blob = new Blob([bytes], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    await chrome.downloads.download({ url, filename: 'comic.pdf', saveAs: true })
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    setStatus(`完成：${resp.pages} 页 PDF${resp.failed ? `，${resp.failed} 张读取失败已跳过` : ''}。`)
  } catch (e) {
    setStatus('生成失败：' + (e.message || e))
  } finally {
    scanBtn.disabled = false
    buildBtn.disabled = !images.length
  }
}

scanBtn.addEventListener('click', scan)
buildBtn.addEventListener('click', build)
