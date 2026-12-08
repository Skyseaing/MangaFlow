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

export const retranslatePage = (cid, pageId) =>
  fetch(`/api/chapter/${cid}/retranslate?page_id=${pageId}`, { method: 'POST' }).then(json)

export const previewPage = (cid, pageId) =>
  fetch(`/api/chapter/${cid}/preview?page_id=${pageId}`, { method: 'POST' }).then(json)

export const previewChapter = (cid) =>
  fetch(`/api/chapter/${cid}/preview`, { method: 'POST' }).then(json)

export const getGlossary = () => fetch('/api/glossary').then(json)

export const putGlossary = (g) =>
  fetch('/api/glossary', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(g),
  }).then(json)

export const exportChapter = (cid, format) =>
  fetch(`/api/chapter/${cid}/export?format=${format}`, { method: 'POST' }).then(json)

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