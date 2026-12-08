import { useEffect, useRef } from 'react'

export default function HistoryDialog({ open, chapters, currentId, onClose, onOpen }) {
  const ref = useRef(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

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
          <h2>历史章节</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        {chapters.length ? (
          <ul className="history-list">
            {chapters.map((c) => (
              <li key={c.chapter_id}>
                <button
                  className={'history-item' + (c.chapter_id === currentId ? ' active' : '')}
                  onClick={() => onOpen(c.chapter_id)}
                >
                  {c.cover_url ? (
                    <img src={c.cover_url} alt="" loading="lazy" />
                  ) : (
                    <span className="card-noimg" />
                  )}
                  <span className="history-body">
                    <strong>{c.first_page_name || '未命名章节'}</strong>
                    <span className="muted">
                      {c.page_count} 页 · {new Date(c.updated_at).toLocaleString()}
                    </span>
                  </span>
                  {c.chapter_id === currentId && <span className="badge">当前</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">还没有处理过的章节。</p>
        )}
      </div>
    </dialog>
  )
}