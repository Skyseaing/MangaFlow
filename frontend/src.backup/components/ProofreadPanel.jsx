import { useEffect, useRef } from 'react'

const LOW = 0.5

export default function ProofreadPanel({
  page,
  items,
  selected,
  filter,
  onFilter,
  editingText,
  setEditingText,
  saving,
  onSelect,
  onSave,
  onToggleLock,
  onCancel,
}) {
  const selectedRef = useRef(null)

  const lowCount = items.filter((it) => (it.score ?? 1) < LOW).length
  const lockedCount = items.filter((it) => it.locked).length
  const shown = items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => {
      if (filter === 'low') return (it.score ?? 1) < LOW
      if (filter === 'locked') return it.locked
      return true
    })

  useEffect(() => {
    if (selected == null || !selectedRef.current) return
    selectedRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selected])

  if (!page) return null

  return (
    <aside className="panel">
      <div className="panel-tabs">
        <button
          className={'tab' + (filter === 'all' ? ' active' : '')}
          onClick={() => onFilter('all')}
        >
          全部 ({items.length})
        </button>
        <button
          className={'tab' + (filter === 'low' ? ' active' : '')}
          onClick={() => onFilter('low')}
        >
          低置信度 ({lowCount})
        </button>
        <button
          className={'tab' + (filter === 'locked' ? ' active' : '')}
          onClick={() => onFilter('locked')}
        >
          已锁定 ({lockedCount})
        </button>
      </div>

      <div className="panel-list">
        {shown.length === 0 && <p className="muted pad">没有符合条件的条目</p>}
        {shown.map(({ it, i }) => {
          const warn = (it.score ?? 1) < LOW
          return (
            <div
              key={i}
              ref={selected === i ? selectedRef : null}
              className={
                'item' + (selected === i ? ' sel' : '') + (warn ? ' warn' : '')
              }
            >
              <button className="item-row" onClick={() => onSelect(i)}>
                <span className="item-idx">{i + 1}</span>
                <span className="item-cn">
                  {it.locked ? '🔒 ' : ''}
                  {it.translation || '（未翻译）'}
                </span>
              </button>
              <p className="item-en">{it.text || '（空文本）'}</p>
              <p className="item-conf">
                置信度 {Math.round((it.score ?? 0) * 100)}%
                {warn ? ' · 疑似识别错误' : ''}
                {it.kind === 'sfx' ? ' · 拟声词' : ''}
              </p>

              {selected === i && (
                <div className="edit">
                  <textarea
                    autoFocus
                    rows={3}
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault()
                        onSave()
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        onCancel()
                      }
                    }}
                  />
                  <div className="edit-actions">
                    <button className="primary small" onClick={onSave} disabled={saving}>
                      {saving ? '保存中…' : '保存'}
                    </button>
                    <button className="ghost" onClick={onToggleLock} disabled={saving}>
                      {it.locked ? '解锁' : '锁定'}
                    </button>
                    <button className="ghost" onClick={onCancel}>
                      取消
                    </button>
                    <span className="kbd-hint">Ctrl+Enter 保存</span>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}