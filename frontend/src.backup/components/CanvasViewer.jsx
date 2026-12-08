import { useEffect, useRef, useState } from 'react'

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
  onToggleBoxes,
  onCompareMode,
  onPrev,
  onNext,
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
        >
          <span className="box-num">{i + 1}</span>
        </div>
      ))}
    </div>
  )

  return (
    <section className="canvas">
      <div className="canvas-toolbar">
        <div className="zoom-group">
          <button onClick={() => zoomBy(-10)} title="缩小">
            －
          </button>
          <button onClick={fit} title="适应窗口">
            适应
          </button>
          <button onClick={() => setZoom(100)} title="原始尺寸">
            100%
          </button>
          <button onClick={() => zoomBy(10)} title="放大">
            ＋
          </button>
          <span className="zoom-label">{zoom}%</span>
        </div>

        <label className="switch">
          <input type="checkbox" checked={showBoxes} onChange={onToggleBoxes} />
          <span>显示气泡框</span>
        </label>

        {view === 'compare' && (
          <div className="seg-group">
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

        <div className="toolbar-right">
          <button className="ghost" onClick={onRefresh} disabled={loading}>
            刷新本页效果图
          </button>
          <button className="ghost" onClick={onRenderAll} disabled={building}>
            {building ? '渲染中…' : '渲染整章效果图'}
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
                  <div className="split-handle" style={{ left: `${split}%` }} onPointerDown={startDrag}>
                    <span>⇄</span>
                  </div>
                </>
              )}

              {showBoxes && boxes}

              {loading && <div className="canvas-loading">正在生成汉化效果图…</div>}
              {!loading && view === 'final' && !hasFinal && !page.items?.length && (
                <div className="canvas-hint">本页没有识别到文本</div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="canvas-footer">
        <button className="ghost" onClick={onPrev} disabled={idx <= 0}>
          ‹ 上一页
        </button>
        <span className="muted">
          第 {idx + 1} / {count} 页 · {page.name}
        </span>
        <button className="ghost" onClick={onNext} disabled={idx >= count - 1}>
          下一页 ›
        </button>
      </div>
    </section>
  )
}