import Icon from './Icon'

export default function ThumbStrip({
  pages,
  idx,
  collapsed,
  onToggle,
  onPick,
  skipped = [],
  onViewSkipped,
}) {
  return (
    <aside className={'thumbs' + (collapsed ? ' collapsed' : '')}>
      <header className="thumbs-head">
        {!collapsed && <span className="thumbs-count">{pages.length} 页</span>}
        <button
          className="icon-btn"
          onClick={onToggle}
          title={collapsed ? '展开缩略图' : '收起缩略图'}
          aria-label={collapsed ? '展开缩略图' : '收起缩略图'}
        >
          <Icon name={collapsed ? 'collapseRight' : 'collapseLeft'} size={14} />
        </button>
      </header>
      <div className="thumb-list">
        {pages.map((p, i) => (
          <button
            key={p.page_id}
            className={'thumb' + (i === idx ? ' active' : '')}
            onClick={() => onPick(i)}
            title={p.name}
            aria-current={i === idx ? 'page' : undefined}
          >
            <img src={p.final_url || p.image_url} alt="" loading="lazy" draggable={false} />
            <span className={'dot' + (p.final_url ? ' ok' : '')} aria-hidden="true" />
            <span className="thumb-no">{String(i + 1).padStart(2, '0')}</span>
          </button>
        ))}
      </div>
      {skipped.length > 0 && !collapsed && (
        <button className="skip-banner" onClick={onViewSkipped} title="查看被自动跳过的页面">
          <span>跳过 {skipped.length} 页</span>
          <em>查看</em>
        </button>
      )}
    </aside>
  )
}
