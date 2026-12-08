import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'

const LS_KEY = 'ui_lang'
const CJK = /[\u3400-\u9fff]/

// opencc-js 体积较大，切到繁体时再按需加载，避免拖慢首屏
let converter = null
let converterLoading = null

function loadConverter() {
  if (converter) return Promise.resolve(converter)
  if (!converterLoading) {
    converterLoading = import('opencc-js').then((mod) => {
      const Factory = mod.Converter || (mod.default && mod.default.Converter)
      converter = Factory({ from: 'cn', to: 'twp' })
      return converter
    })
  }
  return converterLoading
}

/** 简体 → 繁体（台湾正体 + 用词）；非中文原样返回 */
export function convert(text) {
  if (!text || !CJK.test(text)) return text
  if (!converter) return text
  try {
    return converter(String(text)) || text
  } catch {
    return text
  }
}

const LangContext = createContext({
  lang: 'zh-CN',
  setLang: () => {},
  t: (text) => text,
})

export function useLang() {
  return useContext(LangContext)
}

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try {
      return localStorage.getItem(LS_KEY) === 'zh-TW' ? 'zh-TW' : 'zh-CN'
    } catch {
      return 'zh-CN'
    }
  })
  const store = useRef({ texts: new Map(), attrs: new Map() })
  const [ready, setReady] = useState(false)

  const setLang = useCallback((next) => {
    if (next !== 'zh-CN' && next !== 'zh-TW') return
    setLangState(next)
    try {
      localStorage.setItem(LS_KEY, next)
    } catch {
      /* 隐私模式下忽略 */
    }
  }, [])

  const t = useCallback((text) => (lang === 'zh-TW' ? convert(text) : text), [lang])

  useEffect(() => {
    if (lang !== 'zh-TW') {
      setReady(false)
      return
    }
    let alive = true
    loadConverter().then(() => {
      if (alive) setReady(true)
    })
    return () => {
      alive = false
    }
  }, [lang])

  useEffect(() => {
    document.documentElement.lang = lang
    const base = '漫画汉化器 · 校对工作台'
    document.title = lang === 'zh-TW' ? convert(base) : base
  }, [lang, ready])

  // 存量文案兜底：组件没有逐个 t() 包裹时，也能整体切成繁体。
  // 只处理文本节点与 placeholder/title/aria-label；用户内容（译文、文件名等）
  // 用 data-i18n-skip 标记跳过。
  useEffect(() => {
    const { texts, attrs } = store.current

    if (lang !== 'zh-TW') {
      // 切回简体：把仍是繁体结果的节点还原（React 不会主动改“看起来没变”的 DOM）。
      // 只还原“当前值仍等于转换结果”的节点，避免覆盖 React 刚刚写入的新文案。
      texts.forEach((source, node) => {
        if (!node.isConnected) return
        const cur = node.nodeValue
        if (cur !== source && cur === convert(source)) node.nodeValue = source
      })
      texts.clear()
      attrs.forEach((rec, el) => {
        if (!el.isConnected) return
        rec.forEach((source, attr) => {
          const cur = el.getAttribute(attr)
          if (cur !== source && cur === convert(source)) el.setAttribute(attr, source)
        })
      })
      attrs.clear()
      return undefined
    }
    if (!ready) return undefined

    const eligible = (node) => {
      const el = node.parentElement
      if (!el) return false
      if (el.closest('[data-i18n-skip]')) return false
      return !el.closest('textarea, script, style, input')
    }

    const translateNode = (node) => {
      if (!eligible(node)) return
      const cur = node.nodeValue
      if (!cur) return
      const known = texts.get(node)
      const source = known != null && convert(known) === cur ? known : cur
      texts.set(node, source)
      const next = convert(source)
      if (next !== cur) node.nodeValue = next
    }

    const translateAttrs = (el) => {
      if (!(el instanceof Element) || el.closest('[data-i18n-skip]')) return
      let rec = attrs.get(el)
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        const cur = el.getAttribute(attr)
        if (!cur || !CJK.test(cur)) continue
        if (!rec) {
          rec = new Map()
          attrs.set(el, rec)
        }
        const known = rec.get(attr)
        const source = known != null && convert(known) === cur ? known : cur
        rec.set(attr, source)
        const next = convert(source)
        if (next !== cur) el.setAttribute(attr, next)
      }
    }

    const walk = (root) => {
      if (!root) return
      if (root.nodeType === Node.TEXT_NODE) {
        translateNode(root)
        return
      }
      if (root instanceof Element) translateAttrs(root)
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let n = walker.nextNode()
      while (n) {
        translateNode(n)
        n = walker.nextNode()
      }
    }

    walk(document.body)

    const observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') {
          translateNode(m.target)
        } else if (m.type === 'attributes') {
          translateAttrs(m.target)
        } else {
          m.addedNodes.forEach((n) => walk(n))
        }
      }
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['placeholder', 'title', 'aria-label'],
    })
    return () => observer.disconnect()
  }, [lang, ready])

  return (
    <LangContext.Provider value={{ lang, setLang, t }}>{children}</LangContext.Provider>
  )
}
