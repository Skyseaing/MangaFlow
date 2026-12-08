import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from './api'
import CanvasViewer from './components/CanvasViewer'
import ProofreadPanel from './components/ProofreadPanel'
import ThumbStrip from './components/ThumbStrip'
import ExportDialog from './components/ExportDialog'
import GlossaryDialog from './components/GlossaryDialog'
import HistoryDialog from './components/HistoryDialog'
import SettingsDialog from './components/SettingsDialog'

function formatTime(ms) {
  if (!ms) return ''
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function patchPage(chapter, pageId, fn) {
  return {
    ...chapter,
    pages: chapter.pages.map((p) => (p.page_id === pageId ? fn(p) : p)),
  }
}

export default function App() {
  const [chapter, setChapter] = useState(null)
  const [chapters, setChapters] = useState([])
  const [chaptersLoading, setChaptersLoading] = useState(false)
  const [idx, setIdx] = useState(0)
  const [view, setView] = useState('final')
  const [compareMode, setCompareMode] = useState('slider')
  const [showBoxes, setShowBoxes] = useState(true)
  const [selected, setSelected] = useState(null)
  const [editingText, setEditingText] = useState('')
  const [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [previewing, setPreviewing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [building, setBuilding] = useState(false)
  const [err, setErr] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  const [glossaryText, setGlossaryText] = useState('')
  const [glossarySaving, setGlossarySaving] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [settings, setSettings] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const inputRef = useRef(null)

  const pages = chapter?.pages || []
  const page = pages[idx] || null
  const items = page?.items || []
  const chapterId = chapter?.chapter_id

  const loadChapters = useCallback(async () => {
    setChaptersLoading(true)
    try {
      setChapters(await api.listChapters(20))
    } catch {
      /* 历史列表失败不影响主流程 */
    } finally {
      setChaptersLoading(false)
    }
  }, [])

  const loadChapter = useCallback(
    async (cid) => {
      try {
        const data = await api.getChapter(cid)
        setChapter(data)
        setIdx(0)
        setSelected(null)
        setView('final')
        setHistoryOpen(false)
        history.replaceState(null, '', `?cid=${cid}`)
      } catch (e) {
        setErr('打开章节失败：' + (e.message || e))
      }
    },
    [],
  )

  useEffect(() => {
    const cid = new URLSearchParams(location.search).get('cid')
    if (cid) loadChapter(cid)
    loadChapters()
    api.getSettings().then(setSettings).catch(() => {})
  }, [loadChapter, loadChapters])

  const refreshPreview = useCallback(
    async (pageId) => {
      if (!chapterId || !pageId) return
      setPreviewing(pageId)
      try {
        const r = await api.previewPage(chapterId, pageId)
        setChapter((c) =>
          c
            ? patchPage(c, pageId, (p) => ({ ...p, final_url: r.final_url || p.final_url }))
            : c,
        )
      } catch (e) {
        setErr('生成效果图失败：' + (e.message || e))
      } finally {
        setPreviewing((p) => (p === pageId ? null : p))
      }
    },
    [chapterId],
  )

  // 切页 / 切视图时，如果当前页还没有效果图就自动生成
  useEffect(() => {
    const p = pages[idx]
    if (!chapterId || !p || view === 'original') return
    if (p.final_url || previewing === p.page_id || !p.items?.length) return
    refreshPreview(p.page_id)
  }, [chapterId, idx, view, chapter, previewing, refreshPreview])

  const renderAll = useCallback(async () => {
    if (!chapterId) return
    setBuilding(true)
    try {
      const r = await api.previewChapter(chapterId)
      const map = Object.fromEntries(r.pages.map((x) => [x.page_id, x.final_url]))
      setChapter((c) =>
        c
          ? {
              ...c,
              pages: c.pages.map((p) => ({ ...p, final_url: map[p.page_id] || p.final_url })),
            }
          : c,
      )
    } catch (e) {
      setErr('整章渲染失败：' + (e.message || e))
    } finally {
      setBuilding(false)
    }
  }, [chapterId])

  const upload = useCallback(
    async (fileList) => {
      const files = Array.from(fileList || [])
      if (!files.length) return
      setBusy(true)
      setErr('')
      setSelected(null)
      const t0 = Date.now()
      const timer = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 500)
      try {
        const data = await api.uploadChapter(files)
        if (!data.pages || !data.pages.length) throw new Error('没有解析出页面')
        setChapter(data)
        setIdx(0)
        setView('final')
        history.replaceState(null, '', `?cid=${data.chapter_id}`)
        loadChapters()
      } catch (e) {
        setErr('处理失败：' + (e.message || e))
      } finally {
        clearInterval(timer)
        setElapsed(0)
        setBusy(false)
      }
    },
    [loadChapters],
  )

  const onDrop = (e) => {
    e.preventDefault()
    setDragOver(false)
    upload(e.dataTransfer.files)
  }

  const go = (delta) => {
    setIdx((i) => Math.min(Math.max(i + delta, 0), Math.max(pages.length - 1, 0)))
    setSelected(null)
  }

  const selectItem = (i) => {
    setSelected(i)
    setEditingText(items[i]?.translation || '')
  }

  const saveItem = async () => {
    if (!page || selected == null) return
    setSaving(true)
    try {
      const it = await api.patchItem(chapterId, {
        page_id: page.page_id,
        index: selected,
        translation: editingText,
      })
      setChapter((c) =>
        c
          ? patchPage(c, page.page_id, (p) => ({
              ...p,
              items: p.items.map((x, i) => (i === selected ? it : x)),
            }))
          : c,
      )
      setSelected(selected)
      setEditingText(it.translation || '')
      await refreshPreview(page.page_id)
    } catch (e) {
      setErr('保存失败：' + (e.message || e))
    } finally {
      setSaving(false)
    }
  }

  const toggleLock = async () => {
    if (!page || selected == null) return
    setSaving(true)
    try {
      const it = await api.patchItem(chapterId, {
        page_id: page.page_id,
        index: selected,
        locked: !items[selected]?.locked,
      })
      setChapter((c) =>
        c
          ? patchPage(c, page.page_id, (p) => ({
              ...p,
              items: p.items.map((x, i) => (i === selected ? it : x)),
            }))
          : c,
      )
    } catch (e) {
      setErr('锁定失败：' + (e.message || e))
    } finally {
      setSaving(false)
    }
  }

  const retranslate = async () => {
    if (!page) return
    setBusy(true)
    try {
      const r = await api.retranslatePage(chapterId, page.page_id)
      if (r?.warning) {
        setErr('翻译未生效：' + r.warning + '（已保留占位译文，请到「翻译设置」检查）')
      }
      const data = await api.getChapter(chapterId)
      setChapter(data)
      setSelected(null)
      await refreshPreview(page.page_id)
    } catch (e) {
      setErr('重译失败：' + (e.message || e))
    } finally {
      setBusy(false)
    }
  }

  const doExport = async (format) => {
    if (!chapterId) return
    setBuilding(true)
    try {
      const r = await api.exportChapter(chapterId, format)
      const a = document.createElement('a')
      a.href = r.url
      a.download = `${chapterId}.${r.format === 'zip' ? 'cbz' : r.format}`
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch (e) {
      setErr('导出失败：' + (e.message || e))
    } finally {
      setBuilding(false)
    }
  }

  const downloadCurrentPng = () => {
    if (!page?.final_url) return
    const a = document.createElement('a')
    a.href = page.final_url
    a.download = `${page.name || 'page'}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const openGlossary = async () => {
    try {
      const g = await api.getGlossary()
      setGlossaryText(
        Object.entries(g || {})
          .map(([k, v]) => `${k}=${v}`)
          .join('\n'),
      )
    } catch {
      setGlossaryText('')
    }
    setGlossaryOpen(true)
  }

  const saveGlossary = async () => {
    const g = {}
    for (const line of glossaryText.split('\n')) {
      const t = line.trim()
      if (!t || !t.includes('=')) continue
      const [k, ...rest] = t.split('=')
      const key = k.trim()
      const val = rest.join('=').trim()
      if (key && val) g[key] = val
    }
    setGlossarySaving(true)
    try {
      await api.putGlossary(g)
      setGlossaryOpen(false)
    } catch (e) {
      setErr('术语表保存失败：' + (e.message || e))
    } finally {
      setGlossarySaving(false)
    }
  }

  // 快捷键（非输入框聚焦时生效）
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target
      const typing =
        t instanceof HTMLElement &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (typing) {
        if (e.key === 'Escape') setSelected(null)
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        go(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        go(1)
      } else if (e.key === '1') setView('final')
      else if (e.key === '2') setView('original')
      else if (e.key === '3') setView('compare')
      else if (e.key === ' ') {
        e.preventDefault()
        setView((v) => (v === 'original' ? 'final' : 'original'))
      } else if (e.key === 'Escape') {
        setSelected(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pages.length, idx])

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-left">
          <span className="logo">汉</span>
          <h1>漫画汉化器</h1>
          <button className="ghost" onClick={() => setHistoryOpen(true)}>
            历史章节
          </button>
          <button className="ghost" onClick={() => inputRef.current?.click()}>
            上传漫画
          </button>
        </div>

        <div className="view-switch" role="tablist">
          {[
            ['final', '汉化效果图'],
            ['original', '原图'],
            ['compare', '对比'],
          ].map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={view === k}
              className={'seg' + (view === k ? ' active' : '')}
              onClick={() => setView(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="topbar-right">
          {page && (
            <span className="meta">
              第 {idx + 1} / {pages.length} 页 · {page.width}×{page.height}
            </span>
          )}
          {settings && (
            <button
              className="ghost engine-tag"
              onClick={() => setSettingsOpen(true)}
              title="当前翻译引擎，点击修改"
            >
              {settings.engine === 'local'
                ? `本地 · ${settings.local?.model || '未选模型'}`
                : (settings.online?.presets?.find((p) => p.id === settings.online?.provider)?.label ||
                  '在线 API')}
            </button>
          )}
          <button className="ghost" onClick={() => setSettingsOpen(true)}>
            翻译设置
          </button>
          <button className="ghost" onClick={openGlossary}>
            术语表
          </button>
          <button className="ghost" onClick={retranslate} disabled={!page || busy}>
            重译本页
          </button>
          <button className="primary" onClick={() => setExportOpen(true)} disabled={!page}>
            预览并导出
          </button>
        </div>
      </header>

      {err && (
        <div className="toast error" onClick={() => setErr('')}>
          {err}
          <span className="toast-close">×</span>
        </div>
      )}

      {pages.length ? (
        <div className="workspace">
          <ThumbStrip
            pages={pages}
            idx={idx}
            collapsed={leftCollapsed}
            onToggle={() => setLeftCollapsed((v) => !v)}
            onPick={(i) => {
              setIdx(i)
              setSelected(null)
            }}
          />

          <CanvasViewer
            page={page}
            idx={idx}
            count={pages.length}
            view={view}
            compareMode={compareMode}
            showBoxes={showBoxes}
            selected={selected}
            previewing={previewing}
            onSelect={selectItem}
            onRefresh={() => page && refreshPreview(page.page_id)}
            onRenderAll={renderAll}
            onToggleBoxes={() => setShowBoxes((v) => !v)}
            onCompareMode={setCompareMode}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            building={building}
          />

          <ProofreadPanel
            page={page}
            items={items}
            selected={selected}
            filter={filter}
            onFilter={setFilter}
            editingText={editingText}
            setEditingText={setEditingText}
            saving={saving}
            onSelect={selectItem}
            onSave={saveItem}
            onToggleLock={toggleLock}
            onCancel={() => setSelected(null)}
          />
        </div>
      ) : (
        <div className="empty">
          <div
            className={'dropzone' + (dragOver ? ' over' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
          >
            <div className="drop-icon">↑</div>
            <p className="drop-title">把英文漫画拖进来</p>
            <p className="drop-sub">支持散图 / PDF / CBZ · 长条漫自动切片 · 打开后自动保存</p>
            {busy && <p className="drop-busy">正在检测、识别、翻译…… 已用 {elapsed}s</p>}
          </div>

          <div className="recent">
            <div className="recent-head">
              <h2>最近处理的章节</h2>
              {chaptersLoading && <span className="muted">加载中…</span>}
            </div>
            {chapters.length ? (
              <div className="cards">
                {chapters.map((c) => (
                  <button key={c.chapter_id} className="card" onClick={() => loadChapter(c.chapter_id)}>
                    {c.cover_url ? <img src={c.cover_url} alt="" loading="lazy" /> : <div className="card-noimg">无图</div>}
                    <div className="card-body">
                      <strong>{c.first_page_name || '未命名章节'}</strong>
                      <span className="muted">
                        {c.page_count} 页 · {formatTime(c.updated_at)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted">还没有处理过的章节，先拖一张图试试。</p>
            )}
          </div>
        </div>
      )}

      {busy && pages.length > 0 && <div className="busy-bar">正在处理… 已用 {elapsed}s</div>}

      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        accept="image/*,.pdf,.cbz,.zip"
        onChange={(e) => {
          upload(e.target.files)
          e.target.value = ''
        }}
      />

      <ExportDialog
        open={exportOpen}
        page={page}
        pages={pages}
        chapterId={chapterId}
        building={building}
        onClose={() => setExportOpen(false)}
        onRenderAll={renderAll}
        onExport={doExport}
        onDownloadPng={downloadCurrentPng}
      />

      <GlossaryDialog
        open={glossaryOpen}
        value={glossaryText}
        onChange={setGlossaryText}
        saving={glossarySaving}
        onSave={saveGlossary}
        onClose={() => setGlossaryOpen(false)}
      />

      <HistoryDialog
        open={historyOpen}
        chapters={chapters}
        currentId={chapterId}
        onClose={() => setHistoryOpen(false)}
        onOpen={loadChapter}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        onSaved={setSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  )
}