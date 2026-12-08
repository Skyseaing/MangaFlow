import { useEffect, useRef } from 'react'
import Icon from './Icon'

// 轻量二次确认弹窗：删除章节这类不可逆操作前调用。
export default function ConfirmDialog({
  open,
  title = '确认删除',
  message,
  confirmLabel = '删除',
  busy = false,
  onConfirm,
  onCancel,
}) {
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
      className="dialog dialog-sm"
      onClick={(e) => {
        if (e.target === ref.current) onCancel()
      }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onCancel} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>
        <p className="confirm-text">{message}</p>
        <div className="dialog-actions">
          <button className="btn btn-ghost" onClick={onCancel}>
            取消
          </button>
          <button className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
