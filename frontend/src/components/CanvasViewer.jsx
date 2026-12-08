import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

const MIN_ZOOM = 20
const MAX_ZOOM = 200

export default function CanvasViewer({
  page,
  idx,
  count,
  view,
  compareMode,
  showBoxes,
  selected,
  previewing,
  onSelect,
  onRefresh,
  onRenderAll,
  onCancelRender,
  onScrollView,
  onToggleBoxes,
  onCompareMode,
  onPrev,
  onNext,
  onEdit,
  building,
}) {
  const stageRef = useRef(null)
  const pageRef = useRef(null)
  const [zoom, setZoom] = useState(100)
  const [split, setSplit] = useState(50)

  useEffect(() => {
    setSplit(50)
  }, [page?.page_id, view, compareMode])

  // 首次显示/切换页面时自动适应窗口大小
  useEffect(() => {
    const t = setTimeout(() => {
      const el = stageRef.current
      if (!el || !page?.width) return
      const ratio = Math.min(el.clientWidth / page.width, el.clientHeight / page.height)
      setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(ratio * 100))))
    }, 60)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.page_id])

  if (!page) return null

  const finalSrc = page.final_url || page.image_url
  const w = Math.round((page.width * zoom) / 100)
  const h = Math.round((page.height * zoom) / 100)
  const hasFinal = Boolean(page.final_url)
  const loading = previewing === page.page_id

  const fit = () => {
    const el = stageRef.current
    if (!el || !page.width) return
    const pad = 24
    const ratio = Math.min(
      (el.clientWidth - pad) / page.width,
      (el.clientHeight - pad) / page.height,
    )
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(ratio * 100))))
  }

  const zoomBy = (delta) =>
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z + delta)))

  const startDrag = (e) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const rect = pageRef.current?.getBoundingClientRect()
    if (!rect) return
    const move = (ev) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100
      setSplit(Math.min(100, Math.max(0, pct)))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const boxes = (
    <div className="boxes">
      {page.items.map((it, i) => (
        <div
          key={i}
          className={'box' + (selected === i ? ' sel' : '')}
          style={{
            left: `${(it.bbox[0] / page.width) * 100}%`,
            top: `${(it.bbox[1] / page.height) * 100}%`,
            width: `${((it.bbox[2] - it.bbox[0]) / page.width) * 100}%`,
            height: `${((it.bbox[3] - it.bbox[1]) / page.height) * 100}%`,
          }}
          onClick={() => onSelect(i)}
          role="button"
          tabIndex={0}
          aria-label={`气泡 ${i + 1}`}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onSelect(i)
          }}
        >
          <span className="box-num">{i + 1}</span>
        </div>
      ))}
    </div>
  )

  return (
    <section className="canvas">
      <div className="canvas-toolbar">
        <div className="toolbar-group">
          <div className="zoom-group" role="group" aria-label="缩放">
            <button onClick={() => zoomBy(-10)} title="缩小" aria-label="缩小">
              −
            </button>
            <button onClick={fit} title="适应窗口">
              适应
            </button>
            <button onClick={() => setZoom(100)} title="原始尺寸">
              1:1
            </button>
            <button onClick={() => zoomBy(10)} title="放大" aria-label="放大">
              ＋
            </button>
          </div>
          <span className="zoom-label mono">{zoom}%</span>
        </div>

        <div className="toolbar-group">
          <label className="switch">
            <input type="checkbox" checked={showBoxes} onChange={onToggleBoxes} />
            <span className="switch-track" aria-hidden="true">
              <span className="switch-thumb" />
            </span>
            <span>显示气泡框</span>
          </label>

          {view === 'compare' && (
            <div className="seg-group" role="group" aria-label="对比方式">
              <button
                className={'seg' + (compareMode === 'slider' ? ' active' : '')}
                onClick={() => onCompareMode('slider')}
              >
                卷帘
              </button>
              <button
                className={'seg' + (compareMode === 'side' ? ' active' : '')}
                onClick={() => onCompareMode('side')}
              >
                并排
              </button>
            </div>
          )}
        </div>

        <div className="toolbar-right">
          <button className="btn btn-ghost btn-sm" onClick={onEdit} disabled={!hasFinal}>
            <Icon name="brush" size={14} />
            <span className="btn-label">编辑</span>
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>
            <Icon name="refresh" size={14} />
            <span className="btn-label">{loading ? '生成中…' : '刷新本页'}</span>
          </button>
          {building ? (
            <button
              className="btn btn-ghost btn-sm"
              onClick={onCancelRender}
              title="停止整章渲染，已完成的页面会保留"
            >
              <Icon name="close" size={14} />
              <span className="btn-label">取消渲染</span>
            </button>
          ) : (
            <button
              className="btn btn-ghost btn-sm"
              onClick={onRenderAll}
              title="按页顺序重新生成整章效果图"
            >
              <Icon name="export" size={14} />
              <span className="btn-label">渲染整章</span>
            </button>
          )}
          <button
            className="btn btn-ghost btn-sm"
            onClick={onScrollView}
            title="按页序纵向连看整章，滚动通读"
          >
            <Icon name="glossary" size={14} />
            <span className="btn-label">整章连看</span>
          </button>
        </div>
      </div>

      <div className="canvas-stage" ref={stageRef}>
        <div className="canvas-page" ref={pageRef} style={{ width: w, height: h }}>
          {view === 'compare' && compareMode === 'side' ? (
            <div className="compare-side">
              <div className="side-pane">
                <img src={page.image_url} alt="" draggable={false} />
                <span className="side-label">原图</span>
              </div>
              <div className="side-pane">
                <img src={finalSrc} alt="" draggable={false} />
                <span className="side-label">汉化</span>
              </div>
            </div>
          ) : (
            <>
              {(view === 'original' || view === 'compare') && (
                <img className="layer" src={page.image_url} alt="" draggable={false} />
              )}
              {(view === 'final' || view === 'compare') && (
                <img
                  className="layer"
                  src={finalSrc}
                  alt=""
                  draggable={false}
                  style={view === 'compare' ? { clipPath: `inset(0 0 0 ${split}%)` } : undefined}
                />
              )}

              {view === 'compare' && (
                <>
                  <div className="split-line" style={{ left: `${split}%` }} />
                  <div
                    className="split-handle"
                    style={{ left: `${split}%` }}
                    onPointerDown={startDrag}
                    role="slider"
                    aria-label="卷帘位置"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(split)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowLeft') setSplit((s) => Math.max(0, s - 5))
                      if (e.key === 'ArrowRight') setSplit((s) => Math.min(100, s + 5))
                    }}
                  >
                    <Icon name="arrow" size={14} />
                  </div>
                </>
              )}

              {showBoxes && boxes}

              {loading && (
                <div className="canvas-loading">
                  <span className="spinner" aria-hidden="true" />
                  正在生成汉化效果图…
                </div>
              )}
              {!loading && view === 'final' && !hasFinal && !page.items?.length && (
                <div className="canvas-hint">本页没有识别到文本</div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="canvas-footer">
        <button className="btn btn-ghost btn-sm" onClick={onPrev} disabled={idx <= 0}>
          <Icon name="left" size={14} />
          上一页
        </button>
        <span className="muted">
          第 {idx + 1} / {count} 页{' '}
          <span className="footer-page-name" data-i18n-skip>{page.name}</span>
        </span>
        <button className="btn btn-ghost btn-sm" onClick={onNext} disabled={idx >= count - 1}>
          下一页
          <Icon name="right" size={14} />
        </button>
      </div>
    </section>
  )
}
