import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './api'
import CanvasViewer from './components/CanvasViewer'
import ConfirmDialog from './components/ConfirmDialog'
import MangaEditor from './components/MangaEditor'
import ProofreadPanel from './components/ProofreadPanel'
import ReaderView from './components/ReaderView'
import ThumbStrip from './components/ThumbStrip'
import ExportDialog from './components/ExportDialog'
import GlossaryDialog from './components/GlossaryDialog'
import GuideDialog from './components/GuideDialog'
import DisclaimerModal, { DISCLAIMER_STORAGE_KEY } from './components/DisclaimerModal'
import HistoryDialog from './components/HistoryDialog'
import Icon from './components/Icon'
import SettingsDialog from './components/SettingsDialog'
import SkippedDialog from './components/SkippedDialog'
import { loadFontStyle, saveFontStyle } from './fontStyle'
import TranslateProgress from './components/TranslateProgress'
import BatchQueue from './components/BatchQueue'
import { useLang } from './i18n'
import { humanizeError, errorAction } from './errors'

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
  const [queueJobs, setQueueJobs] = useState([])
  const [batchRunning, setBatchRunning] = useState(false)
  const [idx, setIdx] = useState(0)
  const [view, setView] = useState('final')
  const [compareMode, setCompareMode] = useState('slider')
  const [showBoxes, setShowBoxes] = useState(true)
  const [selected, setSelected] = useState(null)
  const [editingText, setEditingText] = useState('')
  const [filter, setFilter] = useState('all')
  const [task, setTask] = useState(null)
  const abortRef = useRef(null)
  const renderAbortRef = useRef(null)
  const retryRef = useRef(null)
  const [previewing, setPreviewing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [building, setBuilding] = useState(false)
  const [err, setErr] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  const [glossaryGroups, setGlossaryGroups] = useState({})
  const [glossaryActive, setGlossaryActive] = useState('')
  const [glossarySaving, setGlossarySaving] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [disclaimerOpen, setDisclaimerOpen] = useState(false)
  const [disclaimerMode, setDisclaimerMode] = useState('first')
  const [guideSeen, setGuideSeen] = useState(() => {
    try {
      return localStorage.getItem('mh.guideSeen') === '1'
    } catch {
      return false
    }
  })
  const [settings, setSettings] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [fontStyle, setFontStyle] = useState(loadFontStyle)
  const inputRef = useRef(null)

  // 首次打开强制阅读《开源使用须知与免责声明》
  useEffect(() => {
    let accepted = false
    try {
      accepted = localStorage.getItem(DISCLAIMER_STORAGE_KEY) === '1'
    } catch {
      /* localStorage 不可用时视为未同意，仅本次会话提示 */
    }
    if (!accepted) {
      setDisclaimerMode('first')
      setDisclaimerOpen(true)
    }
  }, [])

  const acceptDisclaimer = () => {
    try {
      localStorage.setItem(DISCLAIMER_STORAGE_KEY, '1')
    } catch {
      /* ignore */
    }
    setDisclaimerOpen(false)
  }

  const openDisclaimer = () => {
    setDisclaimerMode('manual')
    setDisclaimerOpen(true)
  }


  // 最近处理：搜索 / 排序 / 批量管理 / 重命名 / 删除
  const [q, setQ] = useState('')
  const [sortBy, setSortBy] = useState('recent')
  const [manage, setManage] = useState(false)
  const [picked, setPicked] = useState(() => new Set())
  const [renamingId, setRenamingId] = useState(null)
  const [renameText, setRenameText] = useState('')
  const [confirm, setConfirm] = useState(null) // { ids: string[] }
  const [deleting, setDeleting] = useState(false)
  const [noiseConfirm, setNoiseConfirm] = useState(null)
  const [noiseRemoved, setNoiseRemoved] = useState(null)
  const [cleaning, setCleaning] = useState(false)
  const [toast, setToast] = useState(null) // { text, kind: 'ok' | 'err' }
  const [sourceLang, setSourceLang] = useState(() =>
    localStorage.getItem('mh.sourceLang') === 'ja' ? 'ja' : 'en',
  )

  useEffect(() => {
    localStorage.setItem('mh.sourceLang', sourceLang)
  }, [sourceLang])

  const [skipNoText, setSkipNoText] = useState(() => {
    try {
      return localStorage.getItem('mh.skipNoText') === '1'
    } catch {
      return false
    }
  })
  const [skipDraft, setSkipDraft] = useState(() => {
    try {
      return localStorage.getItem('mh.skipDraft') === '1'
    } catch {
      return false
    }
  })
  const [skippedOpen, setSkippedOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const { lang, setLang } = useLang()
  const [langToast, setLangToast] = useState(null)

  useEffect(() => {
    if (!langToast) return
    const timer = setTimeout(() => setLangToast(null), 1800)
    return () => clearTimeout(timer)
  }, [langToast])

  const changeLang = (next) => {
    if (next === lang) return
    setLang(next)
    setLangToast(next === 'zh-TW' ? '已切換為繁體中文' : '已切换为简体中文')
  }

  const pages = chapter?.pages || []
  const page = pages[idx] || null
  const items = page?.items || []
  const chapterId = chapter?.chapter_id

  const chapterLabel = (c) => c?.title || c?.first_page_name || '未命名章节'

  const visibleChapters = useMemo(() => {
    const kw = q.trim().toLowerCase()
    let list = chapters.filter((c) => {
      if (!kw) return true
      return [c.title, c.first_page_name, c.chapter_id]
        .filter(Boolean)
        .some((t) => String(t).toLowerCase().includes(kw))
    })
    if (sortBy === 'name') {
      list = [...list].sort((a, b) =>
        chapterLabel(a).localeCompare(chapterLabel(b), 'zh-Hans-CN', { numeric: true }),
      )
    }
    return list
  }, [chapters, q, sortBy])

  const showToast = useCallback((text, kind = 'ok') => {
    setToast({ text, kind })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const togglePick = (cid) =>
    setPicked((s) => {
      const n = new Set(s)
      if (n.has(cid)) n.delete(cid)
      else n.add(cid)
      return n
    })

  const allPicked = visibleChapters.length > 0 && visibleChapters.every((c) => picked.has(c.chapter_id))

  const toggleAll = () =>
    setPicked(allPicked ? new Set() : new Set(visibleChapters.map((c) => c.chapter_id)))

  const exitManage = () => {
    setManage(false)
    setPicked(new Set())
  }

  const startRename = (c) => {
    setRenamingId(c.chapter_id)
    setRenameText(chapterLabel(c))
  }

  const openGuide = () => {
    setGuideOpen(true)
    if (!guideSeen) {
      setGuideSeen(true)
      try {
        localStorage.setItem('mh.guideSeen', '1')
      } catch {
        /* 隐私模式下忽略 */
      }
    }
  }

  const commitRename = async (c, raw) => {
    if (renamingId !== c.chapter_id) return
    setRenamingId(null)
    const title = String(raw ?? '').trim()
    if (!title || title === chapterLabel(c)) return
    try {
      const r = await api.renameChapter(c.chapter_id, title)
      setChapters((cs) => cs.map((x) => (x.chapter_id === c.chapter_id ? { ...x, title: r.title } : x)))
      showToast('已重命名')
    } catch (e) {
      showToast('重命名失败：' + (e.message || e), 'err')
    }
  }

  const requestDelete = (ids) => {
    if (!ids.length) return
    setConfirm({ ids })
  }

  const doDelete = async () => {
    if (!confirm) return
    const ids = confirm.ids
    setDeleting(true)
    try {
      const r = ids.length > 1 ? await api.batchDeleteChapters(ids) : await api.deleteChapter(ids[0])
      setChapters((cs) => cs.filter((c) => !ids.includes(c.chapter_id)))
      setPicked(new Set())
      setManage(false)
      setConfirm(null)
      if (ids.includes(chapterId)) goHome()
      showToast(ids.length > 1 ? `已删除 ${r.deleted ?? ids.length} 章` : '已删除 1 章')
    } catch (e) {
      showToast('删除失败：' + (e.message || e), 'err')
    } finally {
      setDeleting(false)
    }
  }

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
        setEditing(false)
        setHistoryOpen(false)
        history.replaceState(null, '', `?cid=${cid}`)
      } catch (e) {
        setErr('打开章节失败：' + (e.message || e))
      }
    },
    [],
  )

  // 导入过滤开关持久化
  useEffect(() => {
    try {
      localStorage.setItem('mh.skipNoText', skipNoText ? '1' : '0')
    } catch {}
  }, [skipNoText])

  useEffect(() => {
    try {
      localStorage.setItem('mh.skipDraft', skipDraft ? '1' : '0')
    } catch {}
  }, [skipDraft])

  // 恢复被自动过滤的页面：重新 OCR + 翻译该页，并追加回章节
  const restoreSkipped = async (pid) => {
    if (!chapter) return
    setRestoring(true)
    try {
      const r = await api.restoreSkippedPage(chapter.chapter_id, pid)
      setChapter(r)
      if (r.pages?.length) setIdx(r.pages.length - 1)
      setSkippedOpen(false)
      setView('final')
      showToast('已恢复到章节，并完成该页翻译')
    } catch (e) {
      showToast('恢复失败：' + (e.message || e), 'err')
    } finally {
      setRestoring(false)
    }
  }

  useEffect(() => {
    const cid = new URLSearchParams(location.search).get('cid')
    if (cid) loadChapter(cid)
    loadChapters()
    api.getSettings().then(setSettings).catch(() => {})
  }, [loadChapter, loadChapters])

  const refreshPreview = useCallback(
    async (pageId, style) => {
      if (!chapterId || !pageId) return
      setPreviewing(pageId)
      try {
        const r = await api.previewPage(chapterId, pageId, style || fontStyle)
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
    [chapterId, fontStyle],
  )

  // 切页 / 切视图时，如果当前页还没有效果图就自动生成
  useEffect(() => {
    const p = pages[idx]
    if (!chapterId || !p || view === 'original') return
    if (p.final_url || previewing === p.page_id || !p.items?.length) return
    refreshPreview(p.page_id)
  }, [chapterId, idx, view, chapter, previewing, refreshPreview])

  // 回到主页：清掉当前章节与任务，回到上传/最近处理页
  const goHome = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setTask(null)
    setChapter(null)
    setIdx(0)
    setSelected(null)
    setView('final')
    setCompareMode('slider')
    setErr('')
    history.replaceState(null, '', location.pathname)
    loadChapters()
  }, [loadChapters])

  const renderAll = useCallback(async () => {
    if (!chapterId) return
    const ctrl = new AbortController()
    renderAbortRef.current = ctrl
    setBuilding(true)
    try {
      const r = await api.previewChapter(chapterId, fontStyle, ctrl.signal)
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
      if (e.name === 'AbortError') {
        showToast('已取消整章渲染（已完成的页面保留）')
        return
      }
      retryRef.current = () => renderAll()
      setErr('整章渲染失败：' + (e.message || e))
    } finally {
      setBuilding(false)
      renderAbortRef.current = null
    }
  }, [chapterId, fontStyle, showToast])

  const cancelRender = () => renderAbortRef.current?.abort()

  const startBatch = useCallback(
    async (files) => {
      setErr('')
      try {
        const r = await api.queueUpload(files, {
          autoSlice: true,
          skipNoText,
          skipDraft,
          sourceLang,
        })
        setQueueJobs(r.jobs || [])
        setBatchRunning(true)
        showToast(`已加入批量队列：${files.length} 本，后台逐本处理`)
      } catch (e) {
        setErr('加入批量队列失败：' + humanizeError(e))
      }
    },
    [skipNoText, skipDraft, sourceLang, showToast],
  )

  const upload = useCallback(
    async (fileList) => {
      const files = Array.from(fileList || [])
      if (!files.length) return
      // 多本 PDF/CBZ → 批量排队模式：每本独立章节，后台串行处理
      const multiBook =
        files.length > 1 && files.every((f) => /\.(pdf|cbz|zip)$/i.test(f.name || ''))
      if (multiBook) {
        await startBatch(files)
        return
      }
      setErr('')
      setSelected(null)
      if (sourceLang === 'ja') {
        try {
          const st = await api.getOcrStatus()
          if (st?.ja && !st.ja.ok) {
            setErr(
              '日语漫画需要先安装 OCR 模型：在项目目录的终端运行 pip install manga-ocr，装好后重启后端再试。',
            )
            return
          }
        } catch {
          // 状态接口失败时继续，后端还会再兜底提示
        }
      }
      const ctrl = new AbortController()
      abortRef.current = ctrl
      setTask({ stage: 'detect', percent: 0, message: '正在准备…', startedAt: Date.now() })
      try {
        const last = await api.uploadChapterStream(
          files,
          fontStyle,
          { skipNoText, skipDraft, sourceLang },
          (ev) => {
            if (ev.stage === 'error') return
            if (ev.stage === 'done') return
            setTask((t) => (t ? { ...t, ...ev } : t))
          },
          ctrl.signal,
        )
        if (last?.stage === 'error') throw new Error(last.message || '处理失败')
        const data = last?.stage === 'done' ? last.data : null
        if (!data?.pages?.length) throw new Error('没有解析出页面')
        setChapter(data)
        setIdx(0)
        setView('final')
        history.replaceState(null, '', `?cid=${data.chapter_id}`)
        loadChapters()
        if (last?.warning) {
          setErr('翻译未生效：' + last.warning + '（已保留占位译文，请到「翻译设置」检查）')
        }
      } catch (e) {
        if (e.name === 'AbortError') return
        retryRef.current = () => upload(files)
        setErr(e.message || '处理失败')
      } finally {
        setTask(null)
        abortRef.current = null
      }
    },
    [loadChapters, fontStyle, skipNoText, skipDraft, sourceLang, startBatch],
  )

  const cancelTask = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setTask(null)
  }

  const clearBatch = async () => {
    try {
      await api.clearQueue()
      setQueueJobs((jobs) => jobs.filter((j) => ['queued', 'processing'].includes(j.status)))
    } catch (e) {
      setErr('清空队列失败：' + humanizeError(e))
    }
  }

  // 批量队列轮询：有任务在跑时每 2 秒刷新一次，全部结束后刷新历史
  useEffect(() => {
    if (!batchRunning) return
    let cancelled = false
    const tick = async () => {
      try {
        const r = await api.getQueue()
        if (cancelled) return
        const jobs = r.jobs || []
        setQueueJobs(jobs)
        const active = jobs.filter((j) => ['queued', 'processing'].includes(j.status))
        if (!active.length) {
          setBatchRunning(false)
          loadChapters()
          const done = jobs.filter((j) => j.status === 'done').length
          const failed = jobs.filter((j) => j.status === 'error').length
          showToast(`批量处理完成：${done} 本完成${failed ? `，${failed} 本失败` : ''}`)
        }
      } catch {
        // 网络抖动时下个周期重试
      }
    }
    tick()
    const t = setInterval(tick, 2000)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [batchRunning, loadChapters, showToast])

  // 刷新/重开页面后恢复队列状态（后端仍在跑）
  useEffect(() => {
    api
      .getQueue()
      .then((r) => {
        const jobs = r.jobs || []
        if (!jobs.length) return
        setQueueJobs(jobs)
        if (jobs.some((j) => ['queued', 'processing'].includes(j.status))) {
          setBatchRunning(true)
        }
      })
      .catch(() => {})
  }, [])

  const onDrop = (e) => {
    e.preventDefault()
    setDragOver(false)
    upload(e.dataTransfer.files)
  }

  const go = (delta) => {
    setIdx((i) => Math.min(Math.max(i + delta, 0), Math.max(pages.length - 1, 0)))
    setSelected(null)
    setEditing(false)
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
    if (!page || task) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setTask({ stage: 'translating', percent: 40, message: '正在重译…', startedAt: Date.now() })
    try {
      const last = await api.retranslatePageStream(
        chapterId,
        page.page_id,
        fontStyle,
        (ev) => {
          if (ev.stage === 'error') return
          if (ev.stage === 'done') return
          setTask((t) => (t ? { ...t, ...ev } : t))
        },
        ctrl.signal,
      )
      if (last?.stage === 'error') throw new Error(last.message || '处理失败')
      if (last?.warning) {
        setErr('翻译未生效：' + last.warning + '（已保留占位译文，请到「翻译设置」检查）')
      }
      const data = await api.getChapter(chapterId)
      setChapter(data)
      setSelected(null)
    } catch (e) {
      if (e.name === 'AbortError') return
      retryRef.current = () => retranslate()
      setErr(e.message || '重译失败')
    } finally {
      setTask(null)
      abortRef.current = null
    }
  }

  // 单独触发「汉化组口吻润色」：后端自动跳过短句/锁定/重复句
  const polish = async () => {
    if (!page || task) return
    setTask({ stage: 'translating', percent: 60, message: '正在润色…', startedAt: Date.now() })
    try {
      const res = await api.polishPage(chapterId, page.page_id)
      if (res?.warning) setErr('润色提示：' + res.warning)
      const data = await api.getChapter(chapterId)
      setChapter(data)
      setSelected(null)
      showToast(`已润色 ${res?.updated ?? 0} 条`)
    } catch (e) {
      setErr(e.message || '润色失败')
    } finally {
      setTask(null)
    }
  }

  // 文字样式保存后：立即用新样式重排当前页（擦字底图有缓存，不重新翻译）
  const handleFontSaved = (next) => {
    setFontStyle(next)
    saveFontStyle(next)
    if (page) refreshPreview(page.page_id, next)
  }

  // 右侧面板实时调样式：防抖后再重排，避免拖滑块时连续打后端
  const fontTimer = useRef(null)
  const applyFontStyle = (next) => {
    setFontStyle(next)
    saveFontStyle(next)
    clearTimeout(fontTimer.current)
    fontTimer.current = setTimeout(() => {
      if (page) refreshPreview(page.page_id, next)
    }, 280)
  }

  const openCleanNoise = () => {
    const noise = items.filter((it) => (it.score ?? 1) < 0.35 && !it.locked)
    if (!noise.length) {
      showToast('本页没有需要清理的噪点框')
      return
    }
    setNoiseConfirm({ count: noise.length })
  }

  const doCleanNoise = async () => {
    if (!page) return
    setCleaning(true)
    try {
      const r = await api.cleanNoise(chapterId, page.page_id)
      const data = await api.getChapter(chapterId)
      setChapter(data)
      setSelected(null)
      setNoiseConfirm(null)
      if (r.count) {
        setNoiseRemoved({ pageId: page.page_id, items: r.removed, count: r.count })
        showToast(`已清理 ${r.count} 条噪点框（Ctrl+Z 撤销）`)
      } else {
        showToast('没有可清理的噪点框')
      }
    } catch (e) {
      setErr('清理噪点框失败：' + (e.message || e))
    } finally {
      setCleaning(false)
    }
  }

  const undoNoise = useCallback(async () => {
    if (!noiseRemoved) return
    try {
      await api.restoreItems(chapterId, noiseRemoved.pageId, noiseRemoved.items)
      const data = await api.getChapter(chapterId)
      setChapter(data)
      showToast(`已恢复 ${noiseRemoved.count} 条条目`)
      setNoiseRemoved(null)
    } catch (e) {
      setErr('撤销清理失败：' + (e.message || e))
    }
  }, [noiseRemoved, chapterId, showToast])

  const doExport = async (format, customName) => {
    if (!chapterId) return
    setBuilding(true)
    try {
      const r = await api.exportChapter(chapterId, format, fontStyle)
      const ext = r.format === 'zip' ? 'cbz' : r.format
      const a = document.createElement('a')
      a.href = r.url
      a.download = `${customName || chapterId}.${ext}`
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch (e) {
      retryRef.current = () => doExport(format, customName)
      setErr('导出失败：' + (e.message || e))
    } finally {
      setBuilding(false)
    }
  }

  const downloadCurrentPng = (customName) => {
    if (!page?.final_url) return
    const a = document.createElement('a')
    a.href = page.final_url
    a.download = `${customName || page.name || 'page'}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const openGlossary = async () => {
    try {
      const g = await api.getGlossary()
      const groups = g?.groups && typeof g.groups === 'object' ? g.groups : {}
      setGlossaryGroups(groups)
      setGlossaryActive(g?.active && groups[g.active] ? g.active : Object.keys(groups)[0] || '默认')
    } catch {
      setGlossaryGroups({})
      setGlossaryActive('默认')
    }
    setGlossaryOpen(true)
  }

  const saveGlossary = async (groups, active) => {
    setGlossarySaving(true)
    try {
      await api.putGlossary({ groups, active })
      setGlossaryGroups(groups)
      setGlossaryActive(active)
      setGlossaryOpen(false)
      showToast('术语表已保存')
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
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (editing || !noiseRemoved) return
        e.preventDefault()
        undoNoise()
      } else if (e.key === 'Escape') {
        setSelected(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pages.length, idx, editing, noiseRemoved, undoNoise])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          {chapter && (
            <button
              className="home-btn"
              onClick={goHome}
              title="返回主页"
              aria-label="返回主页"
            >
              <Icon name="home" size={17} />
            </button>
          )}
          <span className="seal" aria-hidden="true">
            汉
          </span>
          <div className="brand-text">
            <h1>漫画汉化器</h1>
            <span className="brand-sub">校对工作台</span>
          </div>
          <button
            className="guide-btn"
            onClick={openGuide}
            title="新手指南（首次使用建议先看）"
            aria-label="打开新手指南"
          >
            <span className="guide-q" aria-hidden="true">
              ?
            </span>
            新手指南
            {!guideSeen && <span className="guide-dot" aria-hidden="true" />}
          </button>
        </div>

        <nav className="view-switch" role="tablist" aria-label="视图切换">
          {[
            ['final', '效果图'],
            ['original', '原图'],
            ['compare', '对比'],
          ].map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={(view === 'scroll' ? 'final' : view) === k}
              className={'seg' + ((view === 'scroll' ? 'final' : view) === k ? ' active' : '')}
              onClick={() => setView(k)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          {page && (
            <span className="page-meta">
              <span className="mono">
                {String(idx + 1).padStart(2, '0')} / {String(pages.length).padStart(2, '0')}
              </span>
              <span className="dot-sep" aria-hidden="true" />
              <span className="mono">
                {page.width}×{page.height}
              </span>
            </span>
          )}

          {settings && (
            <button
              className="engine-tag"
              onClick={() => setSettingsOpen(true)}
              title="当前翻译引擎，点击修改"
            >
              {settings.engine === 'local'
                ? `本地 · ${settings.local?.model || '未选模型'}`
                : (settings.online?.presets?.find((p) => p.id === settings.online?.provider)?.label ||
                  '在线 API')}
            </button>
          )}

          <button className="btn btn-ghost" onClick={() => setHistoryOpen(true)}>
            <Icon name="history" />
            <span className="btn-label">历史章节</span>
          </button>
          <button className="btn btn-ghost" onClick={() => inputRef.current?.click()}>
            <Icon name="upload" />
            <span className="btn-label">上传漫画</span>
          </button>
          <button className="btn btn-ghost" onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" />
            <span className="btn-label">翻译设置</span>
          </button>
          <div className="lang-switch" role="group" aria-label="界面语言" data-i18n-skip>
            <button
              type="button"
              className={'lang-seg' + (lang === 'zh-CN' ? ' active' : '')}
              onClick={() => changeLang('zh-CN')}
              title="切换为简体中文显示"
              aria-pressed={lang === 'zh-CN'}
            >
              简
            </button>
            <button
              type="button"
              className={'lang-seg' + (lang === 'zh-TW' ? ' active' : '')}
              onClick={() => changeLang('zh-TW')}
              title="切换为繁体中文显示"
              aria-pressed={lang === 'zh-TW'}
            >
              繁
            </button>
          </div>
          <button className="btn btn-ghost" onClick={openGlossary}>
            <Icon name="glossary" />
            <span className="btn-label">术语表</span>
          </button>
          <button
            className="btn btn-ghost"
            onClick={retranslate}
            disabled={!page || !!task}
            title="用当前引擎重译本页"
          >
            <Icon name="refresh" />
            <span className="btn-label">重译本页</span>
          </button>
          <button
            className="btn btn-ghost"
            onClick={polish}
            disabled={!page || !!task}
            title="单独润色本页已译台词（自动跳过短句与锁定条目）"
          >
            <Icon name="brush" />
            <span className="btn-label">口吻润色</span>
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setExportOpen(true)}
            disabled={!page}
            title="预览整章并导出 PDF / CBZ"
          >
            <Icon name="export" />
            <span className="btn-label">预览并导出</span>
          </button>
        </div>
      </header>

      <TranslateProgress task={task} onCancel={cancelTask} />

      {err && (
        <div className="toast toast-err" role="alert">
          <span>{humanizeError(err)}</span>
          {errorAction(err) === 'settings' && (
            <button
              className="toast-action"
              onClick={() => {
                setErr('')
                setSettingsOpen(true)
              }}
            >
              去翻译设置检测
            </button>
          )}
          {errorAction(err) === 'retry' && retryRef.current && (
            <button
              className="toast-action"
              onClick={() => {
                const fn = retryRef.current
                setErr('')
                fn?.()
              }}
            >
              重试
            </button>
          )}
          <button className="toast-close" onClick={() => setErr('')} aria-label="关闭提示">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {toast && (
        <div
          className={'toast toast-' + toast.kind}
          role="status"
          onClick={() => setToast(null)}
        >
          <span>{toast.text}</span>
          <button className="toast-close" aria-label="关闭提示">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {langToast && (
        <div className="lang-toast" role="status" onClick={() => setLangToast(null)}>
          {langToast}
        </div>
      )}

      {pages.length && editing && page ? (
        <MangaEditor
          key={page.page_id}
          page={page}
          chapterId={chapterId}
          fontStyle={fontStyle}
          onExit={() => setEditing(false)}
          onRefresh={() => page && refreshPreview(page.page_id)}
        />
      ) : pages.length && view === 'scroll' ? (
        <ReaderView
          pages={pages}
          idx={idx}
          onExit={() => setView('final')}
          onPick={(i) => {
            setIdx(i)
            setSelected(null)
            setView('final')
          }}
        />
      ) : pages.length ? (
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
            skipped={chapter?.skipped_pages || []}
            onViewSkipped={() => setSkippedOpen(true)}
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
            onCancelRender={cancelRender}
            onScrollView={() => setView('scroll')}
            onToggleBoxes={() => setShowBoxes((v) => !v)}
            onCompareMode={setCompareMode}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            onEdit={() => setEditing(true)}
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
            fontStyle={fontStyle}
            onFontStyleChange={applyFontStyle}
            onCleanNoise={openCleanNoise}
            cleaning={cleaning}
          />
        </div>
      ) : (
        <div className="empty">
          <div className="empty-layout">
            <div className="empty-main">
          <section
            className={'dropzone' + (dragOver ? ' over' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click()
            }}
            aria-label="把英/日文漫画拖进来，或点击选择文件"
          >
            <div className="dz-marks" aria-hidden="true" />
            <span className="dz-icon">
              <Icon name="upload" size={20} />
            </span>
            <p className="dz-title">把英/日文漫画拖进来</p>
            <p className="dz-sub">散图 / PDF / CBZ 都行，长条漫自动切片，改完即存。</p>
            <span className="dz-cta">选择文件</span>
          </section>

          <div className="steps-hint">
            <span>① 拖入漫画自动汉化</span>
            <i aria-hidden="true">→</i>
            <span>② 预览效果图微调</span>
            <i aria-hidden="true">→</i>
            <span>③ 导出 PDF / CBZ</span>
          </div>

          <div className="import-opts" role="group" aria-label="导入过滤选项">
            <span className="opts-label">源语言</span>
            <div className="source-seg" role="group" aria-label="漫画源语言">
              <button
                type="button"
                className={'source-opt' + (sourceLang === 'en' ? ' active' : '')}
                onClick={() => setSourceLang('en')}
                title="英文漫画：使用内置英文 OCR"
              >
                英文漫画 (EN)
              </button>
              <button
                type="button"
                className={'source-opt' + (sourceLang === 'ja' ? ' active' : '')}
                onClick={() => setSourceLang('ja')}
                title="日语漫画：需要本机安装 manga-ocr"
              >
                日语漫画 (JA)
              </button>
            </div>
            <span className="opts-divider" aria-hidden="true" />
            <label className="switch">
              <input
                type="checkbox"
                checked={skipNoText}
                onChange={(e) => setSkipNoText(e.target.checked)}
              />
              <span className="switch-track">
                <span className="switch-thumb" />
              </span>
              <span>自动跳过无文字页</span>
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={skipDraft}
                onChange={(e) => setSkipDraft(e.target.checked)}
              />
              <span className="switch-track">
                <span className="switch-thumb" />
              </span>
              <span>自动过滤草稿/线稿页</span>
            </label>
            <span className="import-hint">开启后导入时直接跳过对应页，不翻译、不渲染</span>
          </div>

          <BatchQueue jobs={queueJobs} running={batchRunning} onClear={clearBatch} />

          <section className="recent">
            <header className="recent-head">
              <h2>最近处理</h2>
              {chapters.length > 0 && (
                <div className="recent-tools">
                  {manage ? (
                    <>
                      <span className="rt-count">已选 {picked.size} 项</span>
                      <button className="btn btn-ghost btn-sm" onClick={toggleAll}>
                        {allPicked ? '取消全选' : '全选'}
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => requestDelete([...picked])}
                        disabled={!picked.size}
                      >
                        <Icon name="trash" size={14} />
                        批量删除
                      </button>
                      <button className="btn btn-ghost btn-sm" onClick={exitManage}>
                        完成
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="rt-search">
                        <Icon name="search" size={14} />
                        <input
                          value={q}
                          onChange={(e) => setQ(e.target.value)}
                          placeholder="搜索章节…"
                          aria-label="搜索章节"
                        />
                      </label>
                      <span className="rt-count">共 {visibleChapters.length} 章</span>
                      <select
                        className="rt-sort"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        aria-label="章节排序"
                      >
                        <option value="recent">最近处理</option>
                        <option value="name">名称排序</option>
                      </select>
                      <button className="btn btn-ghost btn-sm" onClick={() => setManage(true)}>
                        <Icon name="check" size={14} />
                        批量管理
                      </button>
                    </>
                  )}
                </div>
              )}
            </header>

            {chapters.length ? (
              visibleChapters.length ? (
                <div className="cards">
                  {visibleChapters.map((c) => {
                    const on = picked.has(c.chapter_id)
                    return (
                      <div
                        key={c.chapter_id}
                        className={
                          'card' +
                          (manage && on ? ' picked' : '') +
                          (c.chapter_id === chapterId ? ' current' : '')
                        }
                        role="button"
                        tabIndex={0}
                        aria-pressed={manage ? on : undefined}
                        onClick={() => (manage ? togglePick(c.chapter_id) : loadChapter(c.chapter_id))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            if (manage) togglePick(c.chapter_id)
                            else loadChapter(c.chapter_id)
                          }
                        }}
                      >
                        <span className="card-media">
                          {c.cover_url ? (
                            <img src={c.cover_url} alt="" loading="lazy" />
                          ) : (
                            <span className="card-noimg">无封面</span>
                          )}
                        </span>

                        {manage ? (
                          <span className={'card-check' + (on ? ' on' : '')} aria-hidden="true">
                            {on && <Icon name="check" size={12} />}
                          </span>
                        ) : (
                          <button
                            className="card-act"
                            title="删除章节"
                            aria-label={`删除章节 ${chapterLabel(c)}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              requestDelete([c.chapter_id])
                            }}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        )}

                        <span className="card-body">
                          {renamingId === c.chapter_id ? (
                            <input
                              className="card-rename"
                              value={renameText}
                              autoFocus
                              aria-label="章节名称"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenameText(e.target.value)}
                              onBlur={(e) => commitRename(c, e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation()
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  commitRename(c, e.target.value)
                                }
                                if (e.key === 'Escape') {
                                  e.preventDefault()
                                  setRenamingId(null)
                                }
                              }}
                            />
                          ) : (
                            <span className="card-title">
                              <strong data-i18n-skip>{chapterLabel(c)}</strong>
                              <button
                                className="card-pen"
                                title="重命名"
                                aria-label={`重命名 ${chapterLabel(c)}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  startRename(c)
                                }}
                              >
                                <Icon name="pen" size={13} />
                              </button>
                            </span>
                          )}
                          <span className="muted">
                            {c.page_count} 页 · {formatTime(c.updated_at)}
                          </span>
                        </span>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="muted">没有匹配「{q.trim()}」的章节。</p>
              )
            ) : (
              <p className="muted">还没有处理过的章节，先拖一张图试试。</p>
            )}
          </section>
          <div className="disclaimer-bar" role="note">
            <span className="disclaimer-bar-icon" aria-hidden="true">⚠️</span>
            <div className="disclaimer-bar-main">
              <p>
                <strong>免责声明：</strong>本项目为 GitHub 免费开源的本地辅助翻译工具，不提供任何漫画资源，请仅用于合法素材的个人学习与研究，
                <strong>因翻译或传播盗版/侵权内容产生的一切法律责任均由使用者自负</strong>。
                <strong>左侧工具栏的索引网站及外部工具仅供参考，与开发者立场无关</strong>，访问与使用风险自负。
                <strong>严禁二次打包、倒卖或任何形式的收费传播</strong>。
              </p>
              <button type="button" className="disclaimer-link" onClick={openDisclaimer}>
                查看完整声明
                <Icon name="right" size={11} />
              </button>
            </div>
          </div>

            </div>
          </div>
        </div>
      )}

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

      <SkippedDialog
        open={skippedOpen}
        items={chapter?.skipped_pages || []}
        busy={restoring}
        onRestore={restoreSkipped}
        onClose={() => setSkippedOpen(false)}
      />

      <ExportDialog
        open={exportOpen}
        page={page}
        pages={pages}
        chapterId={chapterId}
        chapterTitle={chapters.find((c) => c.chapter_id === chapterId)?.title}
        building={building}
        onClose={() => setExportOpen(false)}
        onRenderAll={renderAll}
        onExport={doExport}
        onDownloadPng={downloadCurrentPng}
      />

      <GlossaryDialog
        open={glossaryOpen}
        groups={glossaryGroups}
        active={glossaryActive}
        saving={glossarySaving}
        notify={showToast}
        onSave={saveGlossary}
        onClose={() => setGlossaryOpen(false)}
      />

      <HistoryDialog
        open={historyOpen}
        chapters={chapters}
        currentId={chapterId}
        onClose={() => setHistoryOpen(false)}
        onOpen={loadChapter}
        onNotify={showToast}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        fontStyle={fontStyle}
        onSaved={setSettings}
        onFontSaved={handleFontSaved}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmDialog
        open={!!confirm}
        title={confirm && confirm.ids.length > 1 ? `删除 ${confirm.ids.length} 个章节？` : '删除这个章节？'}
        message="会同时删除章节记录与磁盘上的原图、底图和效果图，删除后无法恢复。"
        confirmLabel={deleting ? '删除中…' : '删除'}
        busy={deleting}
        onConfirm={doDelete}
        onCancel={() => setConfirm(null)}
      />

      <ConfirmDialog
        open={!!noiseConfirm}
        title="清理噪点框？"
        message={`将删除本页 ${noiseConfirm?.count ?? 0} 条置信度低于 35% 且未锁定的疑似背景误识别框，不影响已锁定内容；清理后可用 Ctrl+Z 撤销。`}
        confirmLabel={cleaning ? '清理中…' : '清理'}
        busy={cleaning}
        onConfirm={doCleanNoise}
        onCancel={() => setNoiseConfirm(null)}
      />

      <GuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
      <DisclaimerModal
        open={disclaimerOpen}
        mode={disclaimerMode}
        onAccept={acceptDisclaimer}
        onClose={() => setDisclaimerOpen(false)}
      />
    </div>
  )
}
