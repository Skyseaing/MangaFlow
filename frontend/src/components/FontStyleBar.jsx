import { useEffect, useState } from 'react'
import { getFonts } from '../api'
import { DEFAULT_FONT_STYLE, normalizeFontStyle } from '../fontStyle'

function baseName(path) {
  return String(path || '').split(/[\\/]/).pop()
}

export default function FontStyleBar({ value, disabled, onChange }) {
  const [fonts, setFonts] = useState([])
  const [defaultFont, setDefaultFont] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    getFonts()
      .then((r) => {
        if (!alive) return
        setFonts(r.fonts || [])
        setDefaultFont(r.default || '')
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  const style = normalizeFontStyle(value || DEFAULT_FONT_STYLE)
  const patch = (part) => onChange?.(normalizeFontStyle({ ...style, ...part }))
  const projectFonts = fonts.filter((f) => f.source === 'project')
  const systemFonts = fonts.filter((f) => f.source !== 'project')

  return (
    <section className="font-style" aria-label="文字样式">
      <div className="fs-head">
        <span className="fs-title">文字样式</span>
        <span className="fs-hint">改动立即重排本页</span>
      </div>

      <select
        className="fs-font"
        value={style.font_path || ''}
        aria-label="译文字体"
        disabled={disabled || loading}
        onChange={(e) => patch({ font_path: e.target.value })}
      >
        <option value="">默认（{defaultFont ? baseName(defaultFont) : '微软雅黑'}）</option>
        {projectFonts.length > 0 && (
          <optgroup label="项目字体">
            {projectFonts.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name || baseName(f.path)}
              </option>
            ))}
          </optgroup>
        )}
        {systemFonts.length > 0 && (
          <optgroup label="系统字体">
            {systemFonts.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name || baseName(f.path)}
              </option>
            ))}
          </optgroup>
        )}
      </select>

      <div className="fs-row">
        <div className="seg seg-xs" role="group" aria-label="字号模式">
          <button
            className={style.font_size_mode === 'auto' ? 'active' : ''}
            onClick={() => patch({ font_size_mode: 'auto' })}
            disabled={disabled}
          >
            自动
          </button>
          <button
            className={style.font_size_mode === 'fixed' ? 'active' : ''}
            onClick={() => patch({ font_size_mode: 'fixed' })}
            disabled={disabled}
          >
            固定
          </button>
        </div>

        {style.font_size_mode === 'auto' ? (
          <input
            type="range"
            min="0.7"
            max="1.5"
            step="0.1"
            value={style.font_scale}
            aria-label="字号缩放倍率"
            disabled={disabled}
            onChange={(e) => patch({ font_scale: e.target.value })}
          />
        ) : (
          <input
            type="range"
            min="12"
            max="48"
            step="1"
            value={style.font_size}
            aria-label="固定字号"
            disabled={disabled}
            onChange={(e) => patch({ font_size: e.target.value })}
          />
        )}

        <span className="fs-val">
          {style.font_size_mode === 'auto' ? `${Number(style.font_scale).toFixed(1)}×` : `${style.font_size}px`}
        </span>

        <div className="seg seg-xs" role="group" aria-label="字重">
          <button
            className={style.font_weight === 'normal' ? 'active' : ''}
            onClick={() => patch({ font_weight: 'normal' })}
            disabled={disabled}
          >
            常规
          </button>
          <button
            className={style.font_weight === 'bold' ? 'active' : ''}
            onClick={() => patch({ font_weight: 'bold' })}
            disabled={disabled}
          >
            加粗
          </button>
        </div>
      </div>
    </section>
  )
}
