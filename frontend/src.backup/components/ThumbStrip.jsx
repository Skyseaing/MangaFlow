export default function ThumbStrip({ pages, idx, collapsed, onToggle, onPick }) {
  return (
    <aside className={'thumbs' + (collapsed ? ' collapsed' : '')}>
      <button
        className="collapse-btn"
        onClick={onToggle}
        title={collapsed ? '展开缩略图' : '收起缩略图'}
      >
        {collapsed ? '»' : '«'}
      </button>
      <div className="thumb-list">
        {pages.map((p, i) => (
          <button
            key={p.page_id}
            className={'thumb' + (i === idx ? ' active' : '')}
            onClick={() => onPick(i)}
            title={p.name}
          >
            <img src={p.final_url || p.image_url} alt="" loading="lazy" draggable={false} />
            <span className={'dot' + (p.final_url ? ' ok' : '')} />
            <span className="thumb-no">{String(i + 1).padStart(2, '0')}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}