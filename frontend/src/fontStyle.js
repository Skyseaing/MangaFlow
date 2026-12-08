// 译文字体样式：本地持久化（localStorage），随翻译/预览/导出请求传给后端。
export const FONT_STYLE_KEY = 'mh.fontStyle'

export const DEFAULT_FONT_STYLE = {
  font_path: '', // 空 = 后端默认字体（微软雅黑）
  font_size_mode: 'auto', // auto | fixed
  font_scale: 1, // auto 模式缩放倍率 0.7 ~ 1.5
  font_size: 24, // fixed 模式字号 px 12 ~ 48
  font_weight: 'normal', // normal | bold
}

export function normalizeFontStyle(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const numScale = Number(s.font_scale)
  const numSize = Number(s.font_size)
  return {
    font_path: typeof s.font_path === 'string' ? s.font_path : '',
    font_size_mode: s.font_size_mode === 'fixed' ? 'fixed' : 'auto',
    font_scale: Number.isFinite(numScale)
      ? Math.round(Math.min(1.5, Math.max(0.7, numScale)) * 10) / 10
      : 1,
    font_size: Number.isFinite(numSize)
      ? Math.min(48, Math.max(12, Math.round(numSize)))
      : 24,
    font_weight: s.font_weight === 'bold' ? 'bold' : 'normal',
  }
}

export function loadFontStyle() {
  try {
    const raw = localStorage.getItem(FONT_STYLE_KEY)
    return normalizeFontStyle(raw ? JSON.parse(raw) : null)
  } catch {
    return { ...DEFAULT_FONT_STYLE }
  }
}

export function saveFontStyle(style) {
  try {
    localStorage.setItem(FONT_STYLE_KEY, JSON.stringify(normalizeFontStyle(style)))
  } catch {
    /* 隐私模式/存储被禁用时忽略 */
  }
}
