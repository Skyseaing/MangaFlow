import { useEffect, useRef } from 'react'
import Icon from './Icon'

/** 整章连看：按页序纵向连续展示效果图（懒加载），点击任意页跳回该页微调。 */
export default function ReaderView({ pages, idx, onPick, onExit }) {
  const listRef = useRef(null)

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const cur = list.querySelector('.reader-page.cur')
    if (cur) cur.scrollIntoView({ block: 'center' })
  }, [])

  return (
    <section className="reader">
      <header className="reader-head">
        <span>
          整章连看 · 共 {pages.length} 页
          <span className="reader-hint">（滚动通读，点任意一页回到该页微调）</span>
        </span>
        <button className="btn btn-ghost btn-sm" onClick={onExit}>
          <Icon name="close" size={14} />
          退出连看
        </button>
      </header>

      <div className="reader-list" ref={listRef}>
        {pages.map((p, i) => (
          <figure
            key={p.page_id}
            className={'reader-page' + (i === idx ? ' cur' : '')}
            onClick={() => onPick(i)}
          >
            <img
              src={p.final_url || p.image_url}
              alt={p.name || `第 ${i + 1} 页`}
              loading="lazy"
              decoding="async"
              draggable={false}
            />
            <figcaption>
              <span className="mono">
                第 {i + 1} / {pages.length} 页
              </span>
              <span className="footer-page-name" data-i18n-skip>{p.name}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}
