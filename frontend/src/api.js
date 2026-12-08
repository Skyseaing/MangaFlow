const json = async (res) => {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      msg = (await res.text()) || msg
    } catch {}
    throw new Error(msg)
  }
  return res.json()
}

export const getChapter = (cid) => fetch(`/api/chapter/${cid}`).then(json)

export const listChapters = (limit = 20) =>
  fetch(`/api/chapters?limit=${limit}`).then(json)

// 章节管理：重命名 / 单条删除 / 批量删除
export const renameChapter = (cid, title) =>
  fetch(`/api/chapters/${cid}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  }).then(json)

export const deleteChapter = (cid) =>
  fetch(`/api/chapters/${cid}`, { method: 'DELETE' }).then(json)

export const batchDeleteChapters = (ids) =>
  fetch('/api/chapters/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }).then(json)

export const uploadChapter = (files) => {
  const fd = new FormData()
  files.forEach((f) => fd.append('files', f))
  return fetch('/api/chapter?auto_slice=true', { method: 'POST', body: fd }).then(json)
}

export const patchItem = (cid, body) =>
  fetch(`/api/chapter/${cid}/items`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(json)

// 清理低置信度噪点框（<35% 且未锁定），返回删除明细用于撤销
export const cleanNoise = (cid, pageId) =>
  fetch(`/api/chapter/${cid}/clean-noise`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page_id: pageId || null, threshold: 0.35 }),
  }).then(json)

// 撤销清理：把删掉的条目按原索引插回
export const restoreItems = (cid, pageId, items) =>
  fetch(`/api/chapter/${cid}/restore-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page_id: pageId, items }),
  }).then(json)

export const retranslatePage = (cid, pageId) =>
  fetch(`/api/chapter/${cid}/retranslate?page_id=${pageId}`, { method: 'POST' }).then(json)

export const polishPage = (cid, pageId) =>
  fetch(
    `/api/chapter/${cid}/polish${pageId ? `?page_id=${encodeURIComponent(pageId)}` : ''}`,
    { method: 'POST' },
  ).then(json)

export const previewPage = (cid, pageId, style) =>
  fetch(`/api/chapter/${cid}/preview?page_id=${encodeURIComponent(pageId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(style || {}),
  }).then(json)

export const previewChapter = (cid, style, signal) =>
  fetch(`/api/chapter/${cid}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(style || {}),
    signal,
  }).then(json)

export const getFonts = () => fetch('/api/fonts').then(json)

// 单句翻译：人工编辑里「重翻此句」，只翻一句不整页重跑
export const translateLine = (text) =>
  fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  }).then(json)

export const getGlossary = () => fetch('/api/glossary').then(json)

export const putGlossary = (g) =>
  fetch('/api/glossary', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(g),
  }).then(json)

export const exportChapter = (cid, format, style) =>
  fetch(
    `/api/chapter/${cid}/export?format=${format}&font_style=${encodeURIComponent(JSON.stringify(style || {}))}`,
    { method: 'POST' },
  ).then(json)

export const getSettings = () => fetch('/api/settings').then(json)

export const putSettings = (payload) =>
  fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then(json)

export const testSettings = (payload) =>
  fetch('/api/settings/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then(json)

export const scanLocalModels = () => fetch('/api/local/scan').then(json)

// 本机硬件与 Ollama 状态（设置面板的模型适配提示用）
export const getHardware = () => fetch('/api/system/hardware').then(json)

// ---- SSE 流式进度（fetch + ReadableStream，兼容 POST 传图） ----

async function readSSE(url, { body, signal, onEvent, headers }) {
  const res = await fetch(url, { method: 'POST', body, headers, signal })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      msg = (await res.text()) || msg
    } catch {}
    throw new Error(msg)
  }
  if (!res.body) throw new Error('当前浏览器不支持流式响应')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let last = null
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let at
    while ((at = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, at)
      buf = buf.slice(at + 2)
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue
        const raw = line.slice(5).trim()
        if (!raw) continue
        try {
          last = JSON.parse(raw)
          onEvent(last)
        } catch {
          /* 忽略坏帧 */
        }
      }
    }
  }
  return last
}

export const uploadChapterStream = (files, style, opts, onEvent, signal) => {
  const fd = new FormData()
  files.forEach((f) => fd.append('files', f))
  fd.append('font_style', JSON.stringify(style || {}))
  const qs = new URLSearchParams({ auto_slice: 'true' })
  if (opts?.skipNoText) qs.set('skip_no_text', 'true')
  if (opts?.skipDraft) qs.set('skip_draft', 'true')
  qs.set('source_lang', opts?.sourceLang === 'ja' ? 'ja' : 'en')
  return readSSE(`/api/chapter/stream?${qs}`, { body: fd, signal, onEvent })
}

// 磁盘缓存统计 / 清理
export const getStorageStats = () => fetch('/api/storage/stats').then(json)

export const cleanupStorage = () =>
  fetch('/api/storage/cleanup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targets: ['exports', 'orphans'] }),
  }).then(json)

// OCR 模型就绪状态（英文内置 / 日语需 manga-ocr）
export const getOcrStatus = () => fetch('/api/ocr/status').then(json)

// 把被自动过滤的页恢复回章节（单页重新识别+翻译，不重跑整章）
export const restoreSkippedPage = (cid, pageId) =>
  fetch(`/api/chapter/${cid}/restore/${encodeURIComponent(pageId)}`, { method: 'POST' }).then(json)

export const retranslatePageStream = (cid, pageId, style, onEvent, signal) =>
  readSSE(
    `/api/chapter/${cid}/retranslate/stream?page_id=${encodeURIComponent(pageId)}&font_style=${encodeURIComponent(JSON.stringify(style || {}))}`,
    { signal, onEvent },
  )

// 一键下载本地模型：后端把 Ollama 的 pull 流转成 SSE 进度
export const pullLocalModel = ({ base_url, model }, onEvent, signal) =>
  readSSE('/api/local/pull', {
    body: JSON.stringify({ base_url, model }),
    headers: { 'Content-Type': 'application/json' },
    signal,
    onEvent,
  })

// 批量排队模式：每个文件作为独立章节，后台串行处理
export const queueUpload = (files, opts = {}) => {
  const fd = new FormData()
  files.forEach((f) => fd.append('files', f))
  if (opts.autoSlice === false) fd.append('auto_slice', 'false')
  if (opts.skipNoText) fd.append('skip_no_text', 'true')
  if (opts.skipDraft) fd.append('skip_draft', 'true')
  fd.append('source_lang', opts.sourceLang === 'ja' ? 'ja' : 'en')
  return fetch('/api/queue/upload', { method: 'POST', body: fd }).then(json)
}

export const getQueue = () => fetch('/api/queue').then(json)

export const cancelQueueJob = (id) =>
  fetch(`/api/queue/${encodeURIComponent(id)}/cancel`, { method: 'POST' }).then(json)

export const clearQueue = () => fetch('/api/queue/clear', { method: 'POST' }).then(json)