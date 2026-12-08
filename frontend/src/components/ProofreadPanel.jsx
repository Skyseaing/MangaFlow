import { useEffect, useRef } from 'react'
import FontStyleBar from './FontStyleBar'
import Icon from './Icon'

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
  fontStyle,
  onFontStyleChange,
  onCleanNoise,
  cleaning,
}) {
  const selectedRef = useRef(null)

  const lowCount = items.filter((it) => (it.score ?? 1) < LOW).length
  const lockedCount = items.filter((it) => it.locked).length
  const noiseCount = items.filter((it) => (it.score ?? 1) < 0.35 && !it.locked).length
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
      <header className="panel-head">
        <h2>校对</h2>
        <span className="panel-meta">
          {items.length} 条
          {lowCount > 0 && <em className="panel-warn"> · {lowCount} 条待核</em>}
        </span>
      </header>

      <FontStyleBar value={fontStyle} disabled={saving} onChange={onFontStyleChange} />

      <div className="panel-tabs" role="tablist" aria-label="条目筛选">
        <button
          role="tab"
          aria-selected={filter === 'all'}
          className={'tab' + (filter === 'all' ? ' active' : '')}
          onClick={() => onFilter('all')}
        >
          全部 <span className="tab-count">{items.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={filter === 'low'}
          className={'tab' + (filter === 'low' ? ' active' : '')}
          onClick={() => onFilter('low')}
        >
          低置信度 <span className="tab-count">{lowCount}</span>
        </button>
        <button
          role="tab"
          aria-selected={filter === 'locked'}
          className={'tab' + (filter === 'locked' ? ' active' : '')}
          onClick={() => onFilter('locked')}
        >
          已锁定 <span className="tab-count">{lockedCount}</span>
        </button>
      </div>

      <div className="panel-tools">
        <button
          className="btn btn-ghost btn-sm"
          onClick={onCleanNoise}
          disabled={noiseCount === 0 || cleaning}
          title="仅清理置信度低于 35% 的疑似背景误识别框，不影响已锁定条目，清理后可用 Ctrl+Z 撤销"
        >
          <Icon name="filter" size={13} />
          {cleaning ? '清理中…' : '清理噪点框'}
        </button>
        <span className="muted">疑似噪点 {noiseCount} 条</span>
      </div>

      <div className="panel-list">
        {shown.length === 0 && <p className="muted pad">没有符合条件的条目。</p>}
        {shown.map(({ it, i }) => {
          const warn = (it.score ?? 1) < LOW
          return (
            <article
              key={i}
              ref={selected === i ? selectedRef : null}
              className={'item' + (selected === i ? ' sel' : '') + (warn ? ' warn' : '')}
            >
              <button className="item-row" onClick={() => onSelect(i)}>
                <span className="item-idx">{i + 1}</span>
                <span className="item-cn">
                  {it.locked && <Icon name="lock" size={12} className="item-lock" />}
                  <span data-i18n-skip>{it.translation || '（未翻译）'}</span>
                </span>
              </button>

              <p className="item-en">
                <span className="item-label">原文</span>
                <span data-i18n-skip>{it.text || '（空文本）'}</span>
              </p>

              <p className="item-conf">
                <span>置信度 {Math.round((it.score ?? 0) * 100)}%</span>
                {warn && <span className="item-flag">疑似识别错误</span>}
                {it.kind === 'sfx' && <span className="item-flag">拟声词</span>}
              </p>

              {selected === i && (
                <div className="edit">
                  <textarea
                    autoFocus
                    rows={3}
                    value={editingText}
                    aria-label="修改译文"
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
                    <button className="btn btn-primary btn-sm" onClick={onSave} disabled={saving}>
                      {saving ? '保存中…' : '保存'}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={onToggleLock} disabled={saving}>
                      <Icon name={it.locked ? 'unlock' : 'lock'} size={14} />
                      {it.locked ? '解锁' : '锁定'}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={onCancel}>
                      取消
                    </button>
                    <span className="kbd-hint">Ctrl+Enter</span>
                  </div>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </aside>
  )
}
