import { useEffect, useRef } from 'react'

export default function GlossaryDialog({ open, value, onChange, saving, onSave, onClose }) {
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
          <h2>术语表</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>
        <p className="muted">
          每行一条「英文=中文」，重译时强制使用这些译名。例如：KID=小鬼
        </p>
        <textarea
          className="glossary-input"
          rows={10}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={'KID=小鬼\nNINJA=忍者'}
        />
        <div className="edit-actions end">
          <button className="ghost" onClick={onClose}>
            取消
          </button>
          <button className="primary" onClick={onSave} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </dialog>
  )
}