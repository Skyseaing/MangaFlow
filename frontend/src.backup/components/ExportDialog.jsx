import { useEffect, useRef } from 'react'

export default function ExportDialog({
  open,
  page,
  pages,
  building,
  onClose,
  onRenderAll,
  onExport,
  onDownloadPng,
}) {
  const ref = useRef(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  const ready = pages.filter((p) => p.final_url).length
  const total = pages.length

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
          <h2>预览并导出</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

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
          <button className="ghost full" onClick={onRenderAll} disabled={building}>
            {building ? '渲染中…' : '一键渲染全部效果图'}
          </button>
        )}

        <div className="export-options">
          <button
            className="export-card"
            onClick={onDownloadPng}
            disabled={!page?.final_url}
            title={page?.final_url ? '下载当前页成品 PNG' : '当前页还没有效果图'}
          >
            <strong>下载当前页 PNG</strong>
            <span className="muted">仅当前页效果图</span>
          </button>
          <button className="export-card" onClick={() => onExport('pdf')} disabled={building}>
            <strong>导出整章 PDF</strong>
            <span className="muted">按页顺序 · 150dpi</span>
          </button>
          <button className="export-card" onClick={() => onExport('cbz')} disabled={building}>
            <strong>导出整章 CBZ</strong>
            <span className="muted">适合漫画阅读器</span>
          </button>
        </div>
      </div>
    </dialog>
  )
}