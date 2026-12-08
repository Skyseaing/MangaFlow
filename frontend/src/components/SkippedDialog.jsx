import { useEffect, useRef } from 'react'
import Icon from './Icon'

// 被自动过滤的页面：缩略图 + 原因 + 一键恢复到章节
export default function SkippedDialog({ open, items, busy, onRestore, onClose }) {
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
      className="dialog dialog-skipped"
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      onClose={onClose}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>被跳过的页面</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>
        {items?.length ? (
          <div className="skip-list">
            {items.map((s) => (
              <div className="skip-item" key={s.page_id}>
                <img src={s.image_url} alt="" loading="lazy" />
                <div className="skip-info">
                  <strong>{s.name}</strong>
                  <span className={'skip-reason' + (s.reason === '无文字' ? ' no-text' : ' draft')}>
                    {s.reason}
                  </span>
                </div>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => onRestore(s.page_id)}
                  disabled={busy}
                >
                  <Icon name="refresh" size={14} />
                  恢复到章节
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">目前没有被跳过的页面。</p>
        )}
        <p className="muted skip-note">
          恢复后会重新识别并翻译该页，不会重跑其它页面；原跳过记录会从列表移除。
        </p>
        <div className="dialog-actions">
          <button className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </dialog>
  )
}
