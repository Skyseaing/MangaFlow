import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

const PREFIX = '[汉化] '

function cleanName(s) {
  return (s || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
}

function defaultName(kind, page, pages, chapterTitle) {
  if (kind === 'png') {
    const name = (page?.name || '页面').replace(/\.[^.]+$/, '')
    return `${PREFIX}${name}`
  }
  const fallback = (pages?.[0]?.name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/_slice\d+$/i, '')
    .replace(/^\s*\[ENG\]\s*/i, '')
    .trim()
  return `${PREFIX}${chapterTitle || fallback || '漫画'}`
}

export default function ExportDialog({
  open,
  page,
  pages,
  chapterTitle,
  building,
  onClose,
  onRenderAll,
  onExport,
  onDownloadPng,
}) {
  const ref = useRef(null)
  const [naming, setNaming] = useState(null) // 'png' | 'pdf' | 'cbz'
  const [nameDraft, setNameDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  useEffect(() => {
    if (!open) {
      setNaming(null)
      setSubmitting(false)
    }
  }, [open])

  const ready = pages.filter((p) => p.final_url).length
  const total = pages.length

  const startNaming = (kind) => {
    setNaming(kind)
    setNameDraft(defaultName(kind, page, pages, chapterTitle))
  }

  const confirm = async () => {
    const base = cleanName(nameDraft) || '漫画'
    const finalName = base.startsWith('[汉化]') ? base : PREFIX + base
    setSubmitting(true)
    try {
      if (naming === 'png') {
        await onDownloadPng(finalName)
      } else {
        await onExport(naming, finalName)
      }
      onClose()
    } catch {
      /* 错误提示由父组件负责 */
    } finally {
      setSubmitting(false)
      setNaming(null)
    }
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>{naming ? '自定义文件名' : '预览并导出'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>

        {naming ? (
          <div className="export-naming">
            <p className="muted">给成品起个名字，已自动带 [汉化] 前缀，可修改。</p>
            <input
              className="naming-input"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  confirm()
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setNaming(null)
                }
              }}
              autoFocus
              spellCheck={false}
            />
            <p className="muted naming-hint">
              {naming === 'png'
                ? `将下载：${cleanName(nameDraft) || '漫画'}.png`
                : `将导出：${cleanName(nameDraft) || '漫画'}.${naming}`}
            </p>
            <div className="naming-actions">
              <button className="btn btn-ghost" onClick={() => setNaming(null)} disabled={submitting}>
                返回
              </button>
              <button
                className="btn btn-primary"
                onClick={confirm}
                disabled={submitting || !nameDraft.trim()}
              >
                {submitting ? '处理中…' : naming === 'png' ? '确认下载' : '确认导出'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="muted">先在画布确认汉化效果，满意后再导出成品。</p>

            <div className="progress-wrap">
              <div className="progress-bar">
                <span style={{ width: `${total ? (ready / total) * 100 : 0}%` }} />
              </div>
              <span className="muted">
                已生成 {ready} / {total} 页效果图
              </span>
            </div>

            {ready < total && (
              <button className="btn btn-ghost full" onClick={onRenderAll} disabled={building}>
                <Icon name="refresh" size={14} />
                {building ? '渲染中…' : '一键渲染全部效果图'}
              </button>
            )}

            <div className="export-options">
              <button
                className="export-row"
                onClick={() => startNaming('png')}
                disabled={!page?.final_url}
                title={page?.final_url ? '下载当前页成品 PNG' : '当前页还没有效果图'}
              >
                <span className="export-icon">
                  <Icon name="download" size={16} />
                </span>
                <span className="export-body">
                  <strong>下载当前页 PNG</strong>
                  <span className="muted">仅当前页效果图</span>
                </span>
                <Icon name="arrow" size={14} />
              </button>
              <button className="export-row" onClick={() => startNaming('pdf')} disabled={building}>
                <span className="export-icon">
                  <Icon name="glossary" size={16} />
                </span>
                <span className="export-body">
                  <strong>导出整章 PDF</strong>
                  <span className="muted">按页顺序 · 150dpi</span>
                </span>
                <Icon name="arrow" size={14} />
              </button>
              <button className="export-row" onClick={() => startNaming('cbz')} disabled={building}>
                <span className="export-icon">
                  <Icon name="glossary" size={16} />
                </span>
                <span className="export-body">
                  <strong>导出整章 CBZ</strong>
                  <span className="muted">适合漫画阅读器</span>
                </span>
                <Icon name="arrow" size={14} />
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}
