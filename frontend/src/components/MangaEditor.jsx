import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { translateLine, patchItem } from '../api'

// 字体文件 → CSS 字体族（导出和画布内编辑共用）
const FONT_FAMILIES = {
  'msyh.ttc': '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  'msyhbd.ttc': '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  'simhei.ttf': 'SimHei, "Heiti SC", "Noto Sans SC", sans-serif',
  'simsun.ttc': 'SimSun, "Songti SC", "Noto Serif SC", serif',
  'simkai.ttf': 'KaiTi, "Kaiti SC", "Noto Serif SC", serif',
  'simfang.ttf': 'FangSong, "Noto Serif SC", serif',
}

const CJK_PUNCT = '，。！？；：、）】》」』…—～!?,.;:)]}'

function familyFor(path) {
  const name = String(path || '').split(/[\\/]/).pop().toLowerCase()
  return FONT_FAMILIES[name] || 'sans-serif'
}

const measureCanvas = document.createElement('canvas')

function wrapText(ctx, text, maxW) {
  const out = []
  for (const seg of String(text || '').replace(/\r/g, '').split('\n')) {
    if (!seg.trim()) continue
    let cur = ''
    const tokens = []
    let word = ''
    for (const ch of seg) {
      if (/[A-Za-z0-9'\-]/.test(ch)) {
        word += ch
      } else {
        if (word) {
          tokens.push(word)
          word = ''
        }
        tokens.push(ch)
      }
    }
    if (word) tokens.push(word)
    for (const tok of tokens) {
      const cand = cur + tok
      if (cur && ctx.measureText(cand).width > maxW) {
        if (tok.length === 1 && CJK_PUNCT.includes(tok)) cur = cand
        else {
          out.push(cur.trimEnd())
          cur = tok
        }
      } else {
        cur = cand
      }
    }
    if (cur.trim()) out.push(cur.trimEnd())
  }
  return out.length ? out : [String(text || '')]
}

function fitFontSize(text, w, h, family, weight) {
  const ctx = measureCanvas.getContext('2d')
  const start = Math.min(48, Math.max(8, Math.floor(h * 0.9)))
  for (let size = start; size >= 8; size--) {
    ctx.font = `${weight === 'bold' ? 'bold ' : ''}${size}px ${family}`
    const lines = wrapText(ctx, text, Math.max(8, w))
    const lineH = size * 1.28
    if (lines.length * lineH <= h && lines.every((l) => ctx.measureText(l).width <= Math.max(8, w))) {
      return size
    }
  }
  return 8
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

// 文字颜色：空值 = 自动（按背景亮度反色，与后端 _auto_color 同规则）
const COLOR_PRESETS = [
  { value: '', label: '自动（按背景亮度）' },
  { value: '#FFFFFF', label: '纯白' },
  { value: '#111111', label: '纯黑' },
  { value: '#E53935', label: '红色' },
  { value: '#FB8C00', label: '橙黄' },
  { value: '#1E88E5', label: '蓝色' },
]

const blockColor = (b) => b.color || b.autoColor || '#111111'

const isWhiteColor = (hex) => String(hex || '').toUpperCase() === '#FFFFFF'

export default function MangaEditor({ page, chapterId, fontStyle, onExit, onRefresh }) {
  const W = page.width || 800
  const H = page.height || 1200
  const baseUrl = page.clean_url || page.final_url || page.original_url

  const stageRef = useRef(null)
  const paintRef = useRef(null)
  const imgRef = useRef(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [mode, setMode] = useState('select')
  const [selectedId, setSelectedId] = useState(null)
  const [toast, setToast] = useState('')
  const [retranslating, setRetranslating] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [brushSize, setBrushSize] = useState(14)
  const [brushColor, setBrushColor] = useState('#ffffff')
  const strokesRef = useRef([])
  const [, forceDraw] = useState(0)

  const [blocks, setBlocks] = useState(() =>
    (page.items || []).map((it, i) => ({
      id: String(it.item_id || `b${i}`),
      x: it.bbox[0],
      y: it.bbox[1],
      w: Math.max(12, it.bbox[2] - it.bbox[0]),
      h: Math.max(12, it.bbox[3] - it.bbox[1]),
      text: it.translation || '',
      source: it.text || '',
      size: 0, // 0 = 自动
      kind: it.kind || 'dialogue',
      idx: i,
      color: it.color || null,
      autoColor: it.auto_color || null,
    })),
  )

  // 按底图 bbox 亮度算默认字色（与后端 _auto_color 同规则）
  const blocksRef = useRef(blocks)
  blocksRef.current = blocks

  // ---- 撤销 / 重做（本地历史栈：涂白、移动缩放、增删、改译文/颜色/字号，最多 20 步） ----
  const historyRef = useRef({ past: [], future: [] })
  const [, forceHistory] = useState(0)

  const snapshot = () => ({
    blocks: blocksRef.current.map((b) => ({ ...b })),
    strokes: strokesRef.current.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    })),
  })

  const commit = () => {
    const h = historyRef.current
    h.past.push(snapshot())
    if (h.past.length > 20) h.past.shift()
    h.future = []
    forceHistory((n) => n + 1)
  }

  const applySnapshot = (snap) => {
    setBlocks(snap.blocks.map((b) => ({ ...b })))
    strokesRef.current = snap.strokes.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    }))
    redraw()
    forceHistory((n) => n + 1)
  }

  const undo = () => {
    const h = historyRef.current
    if (!h.past.length) return
    h.future.push(snapshot())
    applySnapshot(h.past.pop())
  }

  const redo = () => {
    const h = historyRef.current
    if (!h.future.length) return
    h.past.push(snapshot())
    applySnapshot(h.future.pop())
  }

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k !== 'z' && k !== 'y') return
      const t = e.target
      const typing =
        t instanceof HTMLElement &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (typing) return // 输入框里保留浏览器原生撤销
      e.preventDefault()
      if (k === 'y' || (k === 'z' && e.shiftKey)) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const sampleAutoColors = useCallback(() => {
    const img = imgRef.current
    if (!img || !img.complete || !img.naturalWidth) return
    const cv = document.createElement('canvas')
    cv.width = W
    cv.height = H
    const ctx = cv.getContext('2d')
    ctx.drawImage(img, 0, 0, W, H)
    const map = {}
    for (const b of blocksRef.current) {
      const x = clamp(Math.floor(b.x), 0, W - 1)
      const y = clamp(Math.floor(b.y), 0, H - 1)
      const w = clamp(Math.floor(b.w), 1, W - x)
      const h = clamp(Math.floor(b.h), 1, H - y)
      if (w < 4 || h < 4) continue
      const dx = Math.floor(w * 0.1)
      const dy = Math.floor(h * 0.1)
      const data = ctx.getImageData(x + dx, y + dy, Math.max(1, w - dx * 2), Math.max(1, h - dy * 2)).data
      let sum = 0
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      }
      map[b.id] = sum / (data.length / 4) < 128 ? '#FFFFFF' : '#111111'
    }
    setBlocks((bs) => bs.map((b) => (b.autoColor ? b : { ...b, autoColor: map[b.id] || '#111111' })))
  }, [W, H])

  useEffect(() => {
    const img = imgRef.current
    if (!img) return
    if (img.complete && img.naturalWidth) sampleAutoColors()
    img.addEventListener('load', sampleAutoColors)
    return () => img.removeEventListener('load', sampleAutoColors)
  }, [sampleAutoColors])

  useEffect(() => {
    if (blocks.some((b) => !b.autoColor)) sampleAutoColors()
  }, [blocks, sampleAutoColors])

  const weight = fontStyle?.font_weight === 'bold' ? 'bold' : 'normal'
  const family = familyFor(fontStyle?.font_path)
  const scale = stage.w ? stage.w / W : 0.5

  // 适配画布
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const calc = () => {
      const box = el.parentElement?.getBoundingClientRect()
      if (!box) return
      const pad = 28
      const s = Math.min((box.width - pad) / W, (box.height - pad) / H, 1.1)
      setStage({ w: Math.round(W * s), h: Math.round(H * s) })
    }
    calc()
    const ro = new ResizeObserver(calc)
    if (el.parentElement) ro.observe(el.parentElement)
    return () => ro.disconnect()
  }, [W, H])

  // 重绘涂白层
  const redraw = useCallback(() => {
    const cv = paintRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const s of strokesRef.current) {
      ctx.strokeStyle = s.color
      ctx.lineWidth = s.size
      ctx.beginPath()
      s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.stroke()
    }
    forceDraw((n) => n + 1)
  }, [W, H])

  useEffect(() => {
    redraw()
  }, [redraw])

  const updateBlock = (id, patch) => setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)))
  const removeBlock = (id) => {
    commit()
    setBlocks((bs) => bs.filter((b) => b.id !== id))
    setSelectedId(null)
  }

  const addBlock = () => {
    commit()
    const b = {
      id: `new_${Date.now()}`,
      x: Math.round(W * 0.32),
      y: Math.round(H * 0.32),
      w: Math.round(W * 0.36),
      h: Math.round(H * 0.12),
      text: '双击右侧输入译文',
      source: '',
      size: 0,
      kind: 'dialogue',
    }
    setBlocks((bs) => [...bs, b])
    setSelectedId(b.id)
    setMode('select')
  }

  const selected = blocks.find((b) => b.id === selectedId) || null

  // ---- 画布坐标换算 ----
  const toImg = (e) => {
    const rect = stageRef.current.getBoundingClientRect()
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale }
  }

  // ---- 涂抹 ----
  const onStagePointerDown = (e) => {
    if (mode === 'brush') {
      commit()
      const p = toImg(e)
      strokesRef.current = [...strokesRef.current, { color: brushColor, size: brushSize, points: [p] }]
      setDrawing(true)
      redraw()
      e.currentTarget.setPointerCapture?.(e.pointerId)
      return
    }
    setSelectedId(null)
  }

  const onStagePointerMove = (e) => {
    if (!drawing || mode !== 'brush') return
    const p = toImg(e)
    const last = strokesRef.current[strokesRef.current.length - 1]
    if (!last) return
    last.points = [...last.points, p]
    redraw()
  }

  const onStagePointerUp = () => setDrawing(false)

  const undoStroke = () => {
    strokesRef.current = strokesRef.current.slice(0, -1)
    redraw()
  }

  const clearStrokes = () => {
    commit()
    strokesRef.current = []
    redraw()
  }

  // ---- 吸管 ----
  const pickColor = async () => {
    if (!imgRef.current) return
    const cv = document.createElement('canvas')
    cv.width = W
    cv.height = H
    const ctx = cv.getContext('2d')
    ctx.drawImage(imgRef.current, 0, 0, W, H)
    const center = { x: Math.round(selected?.x + selected?.w / 2 || W / 2), y: Math.round(selected?.y + selected?.h / 2 || H / 2) }
    const px = ctx.getImageData(clamp(center.x, 0, W - 1), clamp(center.y, 0, H - 1), 1, 1).data
    const hex = '#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
    setBrushColor(hex)
    setToast(`已吸取 ${hex}`)
  }

  // ---- 拖动 ----
  const onBlockPointerDown = (e, b) => {
    if (mode !== 'select') return
    e.stopPropagation()
    commit()
    setSelectedId(b.id)
    const start = { x: e.clientX, y: e.clientY, bx: b.x, by: b.y }
    const move = (ev) => {
      const dx = (ev.clientX - start.x) / scale
      const dy = (ev.clientY - start.y) / scale
      updateBlock(b.id, { x: clamp(start.bx + dx, 0, W - b.w), y: clamp(start.by + dy, 0, H - b.h) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const onResizePointerDown = (e, b) => {
    e.stopPropagation()
    commit()
    const start = { x: e.clientX, y: e.clientY, w: b.w, h: b.h }
    const move = (ev) => {
      const dx = (ev.clientX - start.x) / scale
      const dy = (ev.clientY - start.y) / scale
      updateBlock(b.id, { w: clamp(start.w + dx, 16, W - b.x), h: clamp(start.h + dy, 16, H - b.y) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---- 文字颜色 ----
  const changeColor = (hex) => {
    if (!selected) return
    commit()
    const next = hex || null
    const idx = blocks.find((b) => b.id === selected.id)?.idx
    if (idx == null) {
      updateBlock(selected.id, { color: next })
      setToast('手动新增的文本框暂未入库，导出时生效')
      return
    }
    updateBlock(selected.id, { color: next })
    patchItem(chapterId, { page_id: page.page_id, index: idx, color: next || '' })
      .then(() => onRefresh?.())
      .catch((e) => setToast('颜色保存失败：' + (e.message || e)))
  }

  // ---- 重翻此句 ----
  const retranslate = async () => {
    if (!selected) return
    setRetranslating(true)
    try {
      const r = await translateLine(selected.source || selected.text)
      if (r?.translation) {
        commit()
        updateBlock(selected.id, { text: r.translation })
      }
      else setToast('没有拿到译文')
    } catch (e) {
      setToast('重翻失败：' + (e.message || e))
    } finally {
      setRetranslating(false)
    }
  }

  // ---- 导出合成 ----
  const exportImage = () => {
    const img = imgRef.current
    if (!img || !img.complete) {
      setToast('底图还没加载好')
      return
    }
    const cv = document.createElement('canvas')
    cv.width = W
    cv.height = H
    const ctx = cv.getContext('2d')
    ctx.drawImage(img, 0, 0, W, H)
    const paint = paintRef.current
    if (paint) ctx.drawImage(paint, 0, 0, W, H)
    for (const b of blocks) {
      if (!b.text) continue
      const size = b.size || fitFontSize(b.text, b.w, b.h, family, weight)
      const fill = blockColor(b)
      ctx.font = `${weight === 'bold' ? 'bold ' : ''}${size}px ${family}`
      ctx.fillStyle = fill
      ctx.strokeStyle = isWhiteColor(fill) ? 'rgba(20,20,20,0.55)' : 'rgba(255,255,255,0.95)'
      ctx.lineWidth = isWhiteColor(fill) ? Math.max(1, size * 0.04) : Math.max(2, size * 0.07)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const lines = wrapText(ctx, b.text, b.w)
      const lineH = size * 1.28
      const startY = b.y + (b.h - lineH * lines.length) / 2 + lineH / 2
      lines.forEach((ln, i) => {
        ctx.strokeText(ln, b.x + b.w / 2, startY + i * lineH)
        ctx.fillText(ln, b.x + b.w / 2, startY + i * lineH)
      })
    }
    cv.toBlob((blob) => {
      if (!blob) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${page.page_id || 'page'}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
      setToast('已导出 PNG（原图分辨率）')
    }, 'image/png')
  }

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2400)
    return () => clearTimeout(t)
  }, [toast])

  const sizes = useMemo(
    () => Object.fromEntries(blocks.map((b) => [b.id, b.size || fitFontSize(b.text, b.w, b.h, family, weight)])),
    [blocks, family, weight],
  )

  return (
    <div className="editor">
      <div className="editor-bar">
        <button className="btn btn-ghost" onClick={onExit}>
          <Icon name="left" />
          退出编辑
        </button>
        <span className="ebar-sep" />
        <div className="seg" role="tablist" aria-label="编辑模式">
          <button
            role="tab"
            aria-selected={mode === 'select'}
            className={'seg-btn' + (mode === 'select' ? ' active' : '')}
            onClick={() => setMode('select')}
          >
            选择 / 编辑文字
          </button>
          <button
            role="tab"
            aria-selected={mode === 'brush'}
            className={'seg-btn' + (mode === 'brush' ? ' active' : '')}
            onClick={() => setMode('brush')}
          >
            涂白画笔
          </button>
        </div>

        {mode === 'brush' && (
          <>
            <span className="ebar-sep" />
            <label className="ebar-slider">
              笔刷
              <input
                type="range"
                min="4"
                max="48"
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
              />
              <span className="mono">{brushSize}</span>
            </label>
            <label className="ebar-color" title="画笔颜色">
              <input type="color" value={brushColor} onChange={(e) => setBrushColor(e.target.value)} />
            </label>
            <button className="btn btn-ghost" onClick={pickColor} title="吸取画布背景色">
              <Icon name="dropper" />
            </button>
            <button className="btn btn-ghost" onClick={clearStrokes} disabled={!strokesRef.current.length}>
              清空涂抹
            </button>
          </>
        )}

        <span className="ebar-sep" />
        <button className="btn btn-ghost" onClick={addBlock}>
          <Icon name="plus" />
          新增文本框
        </button>
        <button
          className="btn btn-ghost"
          onClick={undo}
          disabled={!historyRef.current.past.length}
          title="撤销上一步（Ctrl+Z）"
          aria-label="撤销"
        >
          <Icon name="undo" />
          撤销
        </button>
        <button
          className="btn btn-ghost"
          onClick={redo}
          disabled={!historyRef.current.future.length}
          title="重做（Ctrl+Y）"
          aria-label="重做"
        >
          <Icon name="redo" />
          重做
        </button>
        <span className="ebar-tip">
          {mode === 'brush'
            ? '左键涂抹盖住残留原字 · 拖动滑块调大小 · Ctrl+Z 撤销'
            : '拖动框体移位置 · 拖右下角调大小 · Ctrl+Z 撤销'}
        </span>
        <button className="btn btn-primary" onClick={exportImage}>
          <Icon name="download" size={15} />
          导出图片
        </button>
      </div>

      <div className="editor-body">
        <div className="editor-stage-wrap">
          <div
            className={'editor-stage' + (mode === 'brush' ? ' brush' : '')}
            ref={stageRef}
            style={{ width: stage.w || '100%', height: stage.h || 'auto' }}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onPointerCancel={onStagePointerUp}
          >
            <img ref={imgRef} src={baseUrl} alt="" draggable={false} className="editor-base" />
            <canvas ref={paintRef} width={W} height={H} className="editor-paint" />
            {blocks.map((b) => {
              const size = sizes[b.id] || 12
              return (
                <div
                  key={b.id}
                  className={'eblock' + (selectedId === b.id ? ' sel' : '')}
                  style={{
                    left: b.x * scale,
                    top: b.y * scale,
                    width: b.w * scale,
                    height: b.h * scale,
                    fontSize: size * scale,
                    lineHeight: 1.28,
                    fontFamily: family,
                    fontWeight: weight,
                    color: blockColor(b),
                    textShadow: isWhiteColor(blockColor(b))
                      ? '0 0 1px rgba(0,0,0,0.6)'
                      : '0 0 2px rgba(255,255,255,0.95)',
                  }}
                  onPointerDown={(e) => onBlockPointerDown(e, b)}
                >
                  <span className="eblock-text" data-i18n-skip>{b.text || '（空）'}</span>
                  {selectedId === b.id && (
                    <span
                      className="eblock-handle"
                      title="拖动调整文本框大小"
                      onPointerDown={(e) => onResizePointerDown(e, b)}
                    />
                  )}
                </div>
              )
            })}
          </div>
          {toast && <div className="editor-toast">{toast}</div>}
        </div>

        <aside className="editor-panel">
          {selected ? (
            <>
              <div className="ehead">
                <span className="etitle">文本框</span>
                <button className="btn btn-ghost" onClick={() => removeBlock(selected.id)} title="删除这个文本框">
                  <Icon name="trash" />
                  删除
                </button>
              </div>
              <div className="field">
                <label>原文</label>
                <div className="readonly">{selected.source || '（无原文）'}</div>
              </div>
              <div className="field">
                <label>译文</label>
                <textarea
                  rows={4}
                  value={selected.text}
                  onFocus={commit}
                  onChange={(e) => updateBlock(selected.id, { text: e.target.value })}
                />
              </div>
              <div className="field">
                <label>字号（0 = 自动适配）</label>
                <div className="row">
                  <input
                    type="number"
                    min="0"
                    max="72"
                    value={selected.size}
                    onFocus={commit}
                    onChange={(e) => updateBlock(selected.id, { size: Number(e.target.value) || 0 })}
                  />
                  <span className="hint">当前 {sizes[selected.id] || '—'}px</span>
                </div>
              </div>
              <div className="field">
                <label>文字颜色</label>
                <div className="color-row">
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c.value || 'auto'}
                      type="button"
                      className={
                        'swatch' +
                        (c.value ? '' : ' auto') +
                        ((selected.color || '') === c.value ? ' on' : '')
                      }
                      style={c.value ? { background: c.value } : undefined}
                      title={c.label}
                      onClick={() => changeColor(c.value)}
                    >
                      {c.value ? '' : '自动'}
                    </button>
                  ))}
                </div>
                <div className="row">
                  <input
                    type="color"
                    className="color-pick"
                    value={selected.color || selected.autoColor || '#111111'}
                    onChange={(e) => changeColor(e.target.value)}
                    aria-label="自定义文字颜色"
                  />
                  <input
                    key={selected.id + (selected.color || 'auto')}
                    className="hex-input"
                    defaultValue={selected.color || ''}
                    placeholder={selected.autoColor ? `自动 ${selected.autoColor}` : '自动'}
                    aria-label="文字颜色 HEX"
                    onChange={(e) => {
                      const v = e.target.value.trim()
                      if (/^#[0-9a-fA-F]{6}$/.test(v)) changeColor(v.toUpperCase())
                    }}
                  />
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => changeColor(null)}
                    disabled={!selected.color}
                  >
                    恢复自动
                  </button>
                </div>
                <p className="hint">默认按背景亮度反色：深色背景白字、浅色气泡黑字。</p>
              </div>
              <div className="row">
                <button className="btn btn-ghost" onClick={retranslate} disabled={retranslating || !selected.source}>
                  <Icon name="refresh" />
                  {retranslating ? '翻译中…' : '重翻此句'}
                </button>
              </div>
              <p className="hint">拖动文本框移动位置；拖右下角手柄调整大小。</p>
            </>
          ) : (
            <>
              <div className="ehead">
                <span className="etitle">编辑说明</span>
              </div>
              <ul className="etips">
                <li>「选择」模式下点击文字框可选中：改译文、拖位置、调大小、重翻或删除。</li>
                <li>「涂白画笔」可手动修补擦不干净的残影；支持撤销与吸管取色。</li>
                <li>导出时按原图分辨率合成：底图 + 涂白层 + 当前译文。</li>
              </ul>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
