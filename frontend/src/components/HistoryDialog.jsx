import { useEffect, useRef, useState } from 'react'
import { getStorageStats, cleanupStorage } from '../api'
import Icon from './Icon'
import ConfirmDialog from './ConfirmDialog'

export default function HistoryDialog({ open, chapters, currentId, onClose, onOpen, onNotify }) {
  const ref = useRef(null)
  const [stats, setStats] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [cleaning, setCleaning] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  useEffect(() => {
    if (!open) return
    let alive = true
    getStorageStats()
      .then((st) => alive && setStats(st))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [open])

  const cleanUp = async () => {
    setCleaning(true)
    try {
      const r = await cleanupStorage()
      setStats(r.stats)
      onNotify?.("已清理缓存，释放 " + r.freed + "（" + r.files + " 个文件）")
      setConfirmOpen(false)
    } catch (e) {
      onNotify?.("清理失败：" + (e.message || e), "err")
    } finally {
      setCleaning(false)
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
          <h2>历史章节</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>

        {stats && (
          <div className="storage-bar">
            <span>
              已占用 <b>{stats.total.human}</b>
              <span className="storage-sep">·</span>
              可清理 <b className="storage-clean">{stats.cleanable.human}</b>
            </span>
            <button
              className="ghost"
              onClick={() => setConfirmOpen(true)}
              disabled={cleaning || stats.cleanable.bytes === 0}
              title="仅清理临时导出包和无用残留图，不会删除现有历史章节，清理后不可撤销"
            >
              {cleaning ? "清理中…" : "一键清理缓存"}
            </button>
          </div>
        )}

        {chapters.length ? (
          <ul className="history-list">
            {chapters.map((c) => (
              <li key={c.chapter_id}>
                <button
                  className={"history-item" + (c.chapter_id === currentId ? " active" : "")}
                  onClick={() => onOpen(c.chapter_id)}
                >
                  {c.cover_url ? (
                    <img src={c.cover_url} alt="" loading="lazy" />
                  ) : (
                    <span className="card-noimg" />
                  )}
                  <span className="history-body">
                    <strong>{c.first_page_name || "未命名章节"}</strong>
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

        <ConfirmDialog
          open={confirmOpen}
          title="清理磁盘缓存？"
          message={
            stats
              ? "将清理导出包与 " + stats.cleanable.orphans + " 个孤立残留图，预计释放 " + stats.cleanable.human + "。仅清理临时文件，不会删除现有历史章节。"
              : "将清理导出包与孤立残留图，不会删除现有历史章节。"
          }
          confirmLabel="一键清理"
          busy={cleaning}
          onConfirm={cleanUp}
          onCancel={() => setConfirmOpen(false)}
        />
      </div>
    </dialog>
  )
}
