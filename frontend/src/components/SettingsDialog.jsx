import { useEffect, useMemo, useRef, useState } from 'react'
import { getFonts, getHardware, pullLocalModel, putSettings, scanLocalModels, testSettings } from '../api'
import { LOCAL_MODEL_PROFILES, findModelProfile } from '../localModelProfiles'
import { DEFAULT_FONT_STYLE, normalizeFontStyle, saveFontStyle } from '../fontStyle'
import Icon from './Icon'
import { useLang } from '../i18n'

const DEFAULT_FEW_SHOT = `EN: Hey, wait up! You're not going in there alone, are you?
CN: 喂，等等！你真要一个人进去？

EN: Huff... Ngh... Sorry... I can't hold on any longer...
CN: 呼……唔……抱歉……我扛不住了……

EN: Don't get the wrong idea. I'm only doing this for the money.
CN: 别误会，我可不是为了你，纯粹为了钱。`

const TONE_PRESETS = [
  { id: 'fansub', label: '专业汉化组（自然口语、贴合情绪）' },
  { id: 'casual', label: '轻松日常口语' },
  { id: 'custom', label: '自定义（自己填写风格要求）' },
]

export default function SettingsDialog({ open, settings, fontStyle, onSaved, onFontSaved, onClose }) {
  const ref = useRef(null)
  const [tab, setTab] = useState('online')
  const { lang } = useLang()
  const [targetLang, setTargetLang] = useState(
    settings?.translate?.target_lang || lang,
  )

  useEffect(() => {
    setTargetLang(settings?.translate?.target_lang || lang)
  }, [settings, lang])
  const [tone, setTone] = useState({
    style: settings?.translate?.style || 'fansub',
    custom: settings?.translate?.style_custom || '',
    notes: settings?.translate?.character_notes || '',
    fewShot: settings?.translate?.few_shot || DEFAULT_FEW_SHOT,
    polish: Boolean(settings?.translate?.enable_polish),
  })

  useEffect(() => {
    setTone({
      style: settings?.translate?.style || 'fansub',
      custom: settings?.translate?.style_custom || '',
      notes: settings?.translate?.character_notes || '',
      fewShot: settings?.translate?.few_shot || DEFAULT_FEW_SHOT,
      polish: Boolean(settings?.translate?.enable_polish),
    })
  }, [settings])
  const [online, setOnline] = useState({})
  const [local, setLocal] = useState({})
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [services, setServices] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // 本机硬件 / 模型下载
  const [hw, setHw] = useState(null)
  const [hwLoading, setHwLoading] = useState(false)
  const [pulling, setPulling] = useState(false)
  const [pull, setPull] = useState(null)
  const pullAbortRef = useRef(null)
  const pullSamplesRef = useRef([])
  // 文字样式（存 localStorage，不走 settings.json）
  const [styleDraft, setStyleDraft] = useState({ ...DEFAULT_FONT_STYLE })
  const [fonts, setFonts] = useState([])
  const [fontsLoading, setFontsLoading] = useState(false)
  const [defaultFont, setDefaultFont] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  // 每次打开时用已保存的设置重置草稿
  useEffect(() => {
    if (!open || !settings) return
    setOnline({ ...settings.online, api_key: '' })
    setLocal({ ...settings.local })
    setStyleDraft(normalizeFontStyle(fontStyle || DEFAULT_FONT_STYLE))
    setTab(settings.engine === 'local' ? 'local' : 'online')
    setTestResult(null)
    setServices(null)
    setError('')
    setPull(null)
    setPulling(false)
    pullAbortRef.current?.abort()
    pullAbortRef.current = null
  }, [open, settings, fontStyle])

  // 字体列表只在需要时拉一次
  useEffect(() => {
    if (!open || fonts.length) return
    setFontsLoading(true)
    getFonts()
      .then((r) => {
        setFonts(r.fonts || [])
        setDefaultFont(r.default || '')
      })
      .catch(() => {})
      .finally(() => setFontsLoading(false))
  }, [open, fonts.length])

  // 打开本地页时静默检测一次硬件（只试一次，失败也不打扰）
  const hwTriedRef = useRef(false)
  useEffect(() => {
    if (!open) {
      hwTriedRef.current = false
      return
    }
    if (tab !== 'local' || hwTriedRef.current) return
    hwTriedRef.current = true
    setHwLoading(true)
    getHardware()
      .then((r) => setHw(r))
      .catch(() => {})
      .finally(() => setHwLoading(false))
  }, [open, tab])

  const PERF_MODES = [
    ['eco', '节能防卡'],
    ['balanced', '均衡'],
    ['turbo', '极速满载'],
  ]

  // 按本机硬件推荐性能模式：turbo（显存≥12 且 内存≥24）/ balanced（显存≥6 且 内存≥16）/ eco
  const perfRec = useMemo(() => {
    const v = hw?.vram_gb
    const r = hw?.ram_gb
    if (v == null && r == null) return null
    const vram = Number(v) || 0
    const ram = Number(r) || 0
    let id = 'eco'
    if (vram >= 12 && ram >= 24) id = 'turbo'
    else if (vram >= 6 && ram >= 16) id = 'balanced'
    const parts = []
    if (vram > 0) parts.push(`${vram}GB 显存`)
    if (ram > 0) parts.push(`${ram}GB 内存`)
    return {
      id,
      label: PERF_MODES.find((m) => m[0] === id)?.[1] || '',
      text: parts.join(' · '),
      hasGpu: vram > 0,
    }
  }, [hw])

  const currentPerf = local.performance || 'balanced'

  const presets = settings?.online?.presets || []
  const localPresets = settings?.local?.presets || []
  const curPreset = presets.find((p) => p.id === online.provider) || presets[0]

  const selectProvider = (id) => {
    const p = presets.find((x) => x.id === id)
    setOnline((o) => ({
      ...o,
      provider: id,
      base_url: p?.base_url || '',
      model: p?.model || o.model,
    }))
  }

  const patchStyle = (patch) => setStyleDraft((s) => ({ ...s, ...patch }))

  const draftPayload = () => ({
    engine: tab === 'tone' ? (settings?.engine || 'online') : tab,
    online: {
      provider: online.provider,
      api_key: online.api_key || '',
      base_url: online.base_url,
      model: online.model,
    },
    local: {
      framework: local.framework,
      base_url: local.base_url,
      model: local.model,
      concurrent: local.performance === 'turbo' ? 2 : 1,
      performance: local.performance || 'balanced',
      gpu: local.gpu !== false,
    },
    translate: {
      target_lang: targetLang,
      style: tone.style,
      style_custom: tone.custom,
      character_notes: tone.notes,
      few_shot: tone.fewShot === DEFAULT_FEW_SHOT ? '' : tone.fewShot,
      enable_polish: tone.polish,
    },
  })

  const doTest = async () => {
    setTesting(true)
    setTestResult(null)
    setError('')
    try {
      const r = await testSettings(draftPayload())
      setTestResult(r)
    } catch (e) {
      setTestResult({ ok: false, message: e.message })
    } finally {
      setTesting(false)
    }
  }

  const doScan = async () => {
    setScanning(true)
    setError('')
    try {
      const r = await scanLocalModels()
      setServices(r.services || [])
    } catch (e) {
      setError(e.message)
    } finally {
      setScanning(false)
    }
  }

  const pickModel = (svc, model) => {
    setLocal({ framework: svc.framework, base_url: svc.base_url, model })
    setTab('local')
    setTestResult(null)
  }

  const detectHardware = async (silent = false) => {
    setHwLoading(true)
    try {
      const r = await getHardware()
      setHw(r)
    } catch (e) {
      if (!silent) setError(e.message)
    } finally {
      setHwLoading(false)
    }
  }

  const startPull = async (profile) => {
    if (!profile) return
    const model = profile.ollamaName
    const ctrl = new AbortController()
    pullAbortRef.current = ctrl
    pullSamplesRef.current = []
    setPull({ status: '正在准备下载', completed: 0, total: 0, percent: 0 })
    setPulling(true)
    setError('')
    try {
      await pullLocalModel(
        {
          base_url: local.base_url || hw?.base_url || 'http://127.0.0.1:11434',
          model,
        },
        (ev) => {
          if (ev.stage === 'error') {
            setPull((p) => ({ ...(p || {}), error: ev.message || '下载失败' }))
            return
          }
          if (ev.stage === 'done') {
            setPull((p) => ({ ...(p || {}), percent: 100, status: '下载完成' }))
            return
          }
          const now = performance.now()
          const samples = pullSamplesRef.current
          if (typeof ev.completed === 'number' && ev.completed > 0) {
            samples.push({ t: now, c: ev.completed })
            while (samples.length > 2 && now - samples[0].t > 4000) samples.shift()
          }
          let speed = null
          if (samples.length >= 2) {
            const first = samples[0]
            const last = samples[samples.length - 1]
            const dt = (last.t - first.t) / 1000
            if (dt >= 0.4) speed = Math.max(0, (last.c - first.c) / dt)
          }
          setPull((p) => {
            const next = { ...(p || {}), ...ev, speed }
            next.eta =
              speed && speed > 0 && next.total > 0
                ? Math.max(0, (next.total - (next.completed || 0)) / speed)
                : null
            return next
          })
        },
        ctrl.signal,
      )
      // 完成：填进模型名并刷新已安装列表（卡片会自动变成「✓ 已安装」）
      setLocal((l) => ({ ...l, model }))
      await detectHardware(true)
      setPull(null)
    } catch (e) {
      if (e?.name === 'AbortError') {
        setPull(null)
        return
      }
      setPull((p) => ({ ...(p || {}), error: e.message || '下载失败' }))
    } finally {
      setPulling(false)
      if (pullAbortRef.current === ctrl) pullAbortRef.current = null
    }
  }

  const cancelPull = () => {
    pullAbortRef.current?.abort()
    pullAbortRef.current = null
    pullSamplesRef.current = []
    setPulling(false)
    setPull(null)
  }

  const doSave = async () => {
    // 文字样式只写 localStorage，保存后立即重排当前页
    if (tab === 'style') {
      const next = normalizeFontStyle(styleDraft)
      saveFontStyle(next)
      onFontSaved?.(next)
      try {
        const saved = await putSettings(draftPayload())
        onSaved?.(saved)
      } catch (e) {
        setError(e.message)
        return
      }
      ref.current?.close()
      return
    }
    setSaving(true)
    setError('')
    try {
      const saved = await putSettings(draftPayload())
      try {
        localStorage.setItem('mh.translatePrefs', JSON.stringify(saved.translate || {}))
      } catch {
        /* 忽略隐私模式等不可写场景 */
      }
      onSaved?.(saved)
      ref.current?.close()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const projectFonts = fonts.filter((f) => f.source === 'project')
  const systemFonts = fonts.filter((f) => f.source !== 'project')
  const fontName = fonts.find((f) => f.path === styleDraft.font_path)?.name || '默认字体'
  const sizeText =
    styleDraft.font_size_mode === 'fixed'
      ? `${styleDraft.font_size}px`
      : `${Number(styleDraft.font_scale).toFixed(1)}×`
  const weightText = styleDraft.font_weight === 'bold' ? '加粗' : '常规'

  const installedSet = new Set((hw?.installed_models || []).map(normModel))
  const profileState = (p) => {
    if (!hw) return null
    if (installedSet.has(normModel(p.ollamaName))) return { tone: 'ok', label: '✓ 已安装' }
    if ((hw.vram_gb || 0) >= p.vramGB) return { tone: 'ok', label: '✓ 推荐安装（流畅）' }
    if ((hw.ram_gb || 0) >= p.sizeGB * 2) return { tone: 'warn', label: '⚠ 仅内存运行（较慢）' }
    return { tone: 'off', label: '✕ 配置不足' }
  }
  const activeProfile = local.model?.trim() ? findModelProfile(local.model) : null
  const activeInstalled = activeProfile ? installedSet.has(normModel(activeProfile.ollamaName)) : false
  const pullPercent = pull ? Math.min(100, Math.round(pull.percent ?? 0)) : 0
  const pullLine = !pull
    ? ''
    : pull.error
      ? `下载失败：${pull.error}`
      : pull.total > 0
        ? `正在下载权重 · ${fmtBytes(pull.completed)} / ${fmtBytes(pull.total)} (${pullPercent}%)` +
          (pull.speed
            ? ` · ${fmtSpeed(pull.speed)} · ${fmtEta(pull.eta) || '计算剩余时间中…'}`
            : ' · 计算剩余时间中…')
        : `${pull.status || '正在准备下载'}…`

  return (
    <dialog
      ref={ref}
      className="settings-dialog"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close()
      }}
    >
      <div className="settings-head">
        <h2>翻译设置</h2>
        <button className="icon-btn" onClick={() => ref.current?.close()} title="关闭">
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="settings-tabs">
        <button
          className={tab === 'online' ? 'active' : ''}
          onClick={() => setTab('online')}
        >
          在线 API
        </button>
        <button className={tab === 'local' ? 'active' : ''} onClick={() => setTab('local')}>
          本地离线模型
        </button>
        <button className={tab === 'tone' ? 'active' : ''} onClick={() => setTab('tone')}>
          翻译风格
        </button>
      </div>

      <div className="settings-body">
        {tab === 'online' && (
          <>
            <label className="field">
              <span>服务商</span>
              <select value={online.provider || ''} onChange={(e) => selectProvider(e.target.value)}>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>API 地址</span>
              <input
                value={online.base_url || ''}
                onChange={(e) => setOnline((o) => ({ ...o, base_url: e.target.value }))}
                placeholder="https://api.example.com/v1"
              />
            </label>

            <label className="field">
              <span>模型名</span>
              <input
                value={online.model || ''}
                onChange={(e) => setOnline((o) => ({ ...o, model: e.target.value }))}
                placeholder={curPreset?.model || 'deepseek-chat'}
              />
            </label>

            <label className="field">
              <span>API 密钥</span>
              <input
                type="password"
                value={online.api_key || ''}
                onChange={(e) => setOnline((o) => ({ ...o, api_key: e.target.value }))}
                placeholder={
                  online.has_key ? `已保存（${online.key_masked}），留空则保持不变` : (curPreset?.key_hint || 'sk-...')
                }
              />
            </label>

            <p className="hint">
              密钥只保存在本机 data/settings.json，不会上传。支持任何 OpenAI 兼容接口。
            </p>
          </>
        )}

        {tab === 'tone' && (
          <>
            <label className="field">
              <span>译文语言</span>
              <div className="seg" role="group" aria-label="目标译文语言">
                <button
                  className={targetLang === 'zh-CN' ? 'active' : ''}
                  onClick={() => setTargetLang('zh-CN')}
                >
                  简体中文
                </button>
                <button
                  className={targetLang === 'zh-TW' ? 'active' : ''}
                  onClick={() => setTargetLang('zh-TW')}
                >
                  繁体中文
                </button>
              </div>
            </label>

            <label className="field">
              <span>翻译风格</span>
              <select value={tone.style} onChange={(e) => setTone((t) => ({ ...t, style: e.target.value }))}>
                {TONE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            {tone.style === 'custom' && (
              <label className="field">
                <span>自定义风格要求</span>
                <textarea
                  rows={3}
                  value={tone.custom}
                  onChange={(e) => setTone((t) => ({ ...t, custom: e.target.value }))}
                  placeholder="例如：像日本汉化组那样口语化，台词短、带点痞气；不要翻译腔，别用书面语。"
                />
                <p className="hint">这段要求会作为风格规则交给翻译模型；越具体，越贴合你的漫画语境。</p>
              </label>
            )}

            <label className="field">
              <span>角色与语气备注（可选）</span>
              <textarea
                rows={3}
                value={tone.notes}
                onChange={(e) => setTone((t) => ({ ...t, notes: e.target.value }))}
                placeholder="例如：主角说话直来直去，爱开玩笑；搭档语气温柔，偶尔吐槽。两人是老朋友，对话轻松。"
              />
            </label>

            <details className="few-shot">
              <summary>自定义汉化范例（Few-shot，可选）</summary>
              <textarea
                rows={7}
                value={tone.fewShot}
                onChange={(e) => setTone((t) => ({ ...t, fewShot: e.target.value }))}
              />
              <p className="hint">
                按「英文原文 → 中文译文」成对写 3~5 组，能让模型快速锚定语感；清空则使用内置默认范例。
              </p>
            </details>

            <label className="switch">
              <input
                type="checkbox"
                checked={tone.polish}
                onChange={(e) => setTone((t) => ({ ...t, polish: e.target.checked }))}
              />
              <span className="switch-track"><span className="switch-thumb" /></span>
              <span className="switch-label">
                精翻润色模式：翻译时直接输出更自然的润色稿（单次推理，不再二次润色）。也可用顶栏「口吻润色」单独润色已译页面，自动跳过短句与锁定条目
              </span>
            </label>
          </>
        )}

        {tab === 'local' && (
          <>
            <div className="scan-row">
              <button className="ghost" onClick={doScan} disabled={scanning}>
                {scanning ? '扫描中…' : '扫描本机模型服务'}
              </button>
              <button className="ghost" onClick={() => detectHardware()} disabled={hwLoading}>
                {hwLoading ? '检测中…' : '检测本机配置'}
              </button>
              <span className="hint">自动探测 Ollama / LM Studio / llama.cpp / vLLM</span>
            </div>

            {hw && (
              <div className="hw-bar">
                <span>
                  {hw.gpu_name
                    ? `${hw.gpu_name} · ${hw.vram_gb} GB 显存`
                    : '未检测到 NVIDIA 独显'}
                </span>
                <span className="hw-sep">|</span>
                <span>{hw.ram_gb ? `${hw.ram_gb} GB 内存` : '内存未知'}</span>
                <span className="hw-sep">|</span>
                <span className={hw.ollama_running ? 'ok' : 'warn'}>
                  {hw.ollama_running ? 'Ollama 运行中' : 'Ollama 未运行'}
                </span>
              </div>
            )}

            {hw && !hw.ollama_running && (
              <div className="hw-guide">
                <b>未检测到本地运行环境 Ollama</b>
                <p>安装并保持后台运行后，就能在这里一键下载模型；不装也可以继续用在线 API。</p>
                <div className="hw-guide-actions">
                  <a
                    className="btn btn-primary"
                    href="https://ollama.com/download"
                    target="_blank"
                    rel="noreferrer"
                  >
                    前往官网下载
                  </a>
                  <a
                    className="btn btn-ghost"
                    href="https://ollama.com/download/OllamaSetup.exe"
                    rel="noreferrer"
                  >
                    直接下载 Windows 版
                  </a>
                  <button className="recheck-btn" onClick={() => detectHardware()} disabled={hwLoading}>
                    我已安装，重新检测
                  </button>
                </div>
              </div>
            )}

            {services && services.length === 0 && (
              <p className="hint warn-text">
                没有发现本机推理服务。请先启动 Ollama（默认 11434）或 LM Studio（默认 1234），
                也可以手动填写下方地址和模型名。
              </p>
            )}

            {services && services.length > 0 && (
              <div className="local-services">
                {services.map((svc) => (
                  <div className="local-service" key={svc.id}>
                    <div className="svc-title">
                      <b>{svc.label}</b>
                      <span className="muted">{svc.base_url}</span>
                    </div>
                    <div className="svc-models">
                      {svc.models.map((m) => {
                        const prof = findModelProfile(m)
                        return (
                          <button
                            key={m}
                            className={'model-chip' + (local.model === m ? ' active' : '')}
                            title={
                              prof
                                ? `${prof.displayName} · ${prof.tags.join(' / ')} · ${prof.size} ${prof.vram}`
                                : `${m} · 暂无预设说明`
                            }
                            onClick={() => pickModel(svc, m)}
                          >
                            {m}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="local-manual">
              <label className="field">
                <span>服务类型</span>
                <select
                  value={local.framework || 'ollama'}
                  onChange={(e) => setLocal((l) => ({ ...l, framework: e.target.value }))}
                >
                  {localPresets.map((p) => (
                    <option key={p.id} value={p.framework}>
                      {p.label}（{p.framework === 'ollama' ? 'Ollama 接口' : 'OpenAI 兼容'}）
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>服务地址</span>
                <input
                  value={local.base_url || ''}
                  onChange={(e) => setLocal((l) => ({ ...l, base_url: e.target.value }))}
                  placeholder="http://127.0.0.1:11434"
                />
              </label>
              <label className="field">
                <span>模型名</span>
                <input
                  value={local.model || ''}
                  onChange={(e) => setLocal((l) => ({ ...l, model: e.target.value }))}
                  placeholder="例如 qwen2.5:7b / llama3.1:8b"
                />
              </label>

              <div className="field">
                <div className="perf-head">
                  <span>性能模式</span>
                  {perfRec && (
                    <span className="perf-tip">
                      {perfRec.text
                        ? `根据本机 ${perfRec.text}，推荐使用「${perfRec.label}」`
                        : `未识别到独显，推荐使用「${perfRec.label}」`}
                      {currentPerf !== perfRec.id && (
                        <button
                          type="button"
                          className="perf-apply"
                          title={`选中「${perfRec.label}」（点下方「保存并启用」生效）`}
                          onClick={() => setLocal((l) => ({ ...l, performance: perfRec.id }))}
                        >
                          一键切换为推荐
                        </button>
                      )}
                    </span>
                  )}
                </div>
                <div className="seg perf-seg">
                  {[
                    ['eco', '节能防卡', '检测/导出 1 线程 · 翻译 1 路 · ONNX 只用一半 CPU'],
                    ['balanced', '均衡', '检测/导出 2 线程 · 翻译 1 路 · 开启 GPU 时自动用显卡'],
                    ['turbo', '极速满载', '检测/导出最多 4 线程（GPU 下 2）· 翻译 2 路'],
                  ].map(([id, label, tip]) => (
                    <button
                      key={id}
                      type="button"
                      className={
                        (currentPerf === id ? 'active' : '') +
                        (perfRec?.id === id ? ' recommended' : '')
                      }
                      title={tip}
                      onClick={() => setLocal((l) => ({ ...l, performance: id }))}
                    >
                      {label}
                      {perfRec?.id === id && <em className="perf-rec">推荐</em>}
                    </button>
                  ))}
                </div>
                <div className="hint">
                  {(() => {
                    const mode = local.performance || 'balanced'
                    if (mode === 'eco') return '1 线程处理、翻译 1 路，CPU 只占一半——笔记本边用边跑不卡。'
                    if (mode === 'turbo') return '最多 4 线程、翻译 2 路，适合高配独显；显存吃紧请降回均衡。'
                    return '检测 2 线程、翻译 1 路，显卡可用时自动加速，绝大多数机器推荐。'
                  })()}
                </div>

                <label className="switch">
                  <input
                    type="checkbox"
                    checked={local.gpu !== false}
                    onChange={(e) => setLocal((l) => ({ ...l, gpu: e.target.checked }))}
                  />
                  <span className="switch-track"><span className="switch-thumb" /></span>
                  <span className="switch-label">ONNX 显卡加速（关闭后强制 CPU，适合老旧核显或与 Ollama 抢显存时回退）</span>
                </label>
              </div>

              <div className="model-presets" role="list" aria-label="预设本地模型">
                {LOCAL_MODEL_PROFILES.map((p) => {
                  const st = profileState(p)
                  return (
                    <button
                      key={p.id}
                      role="listitem"
                      className={
                        'preset-card' +
                        (findModelProfile(local.model)?.id === p.id ? ' active' : '')
                      }
                      title={p.description}
                      onClick={() => setLocal((l) => ({ ...l, model: p.ollamaName }))}
                    >
                      <span className="preset-name">{p.displayName}</span>
                      {st && <em className={'preset-status ' + st.tone}>{st.label}</em>}
                      <span className="preset-tags">
                        {p.tags.map((t) => (
                          <em key={t}>{t}</em>
                        ))}
                      </span>
                      <span className="preset-meta">
                        {p.size} · {p.vram}
                      </span>
                    </button>
                  )
                })}
              </div>

              {local.model?.trim() &&
                (activeProfile ? (
                  <div className="model-profile">
                    <div className="profile-head">
                      <b>{activeProfile.displayName}</b>
                      <span className="profile-meta">
                        {activeProfile.size} · {activeProfile.vram}
                      </span>
                    </div>
                    <div className="profile-tags">
                      {activeProfile.tags.map((t) => (
                        <em key={t}>{t}</em>
                      ))}
                    </div>
                    <p className="profile-desc">{activeProfile.description}</p>

                    {hw?.ollama_running && !activeInstalled && (
                      <div className="dl-zone">
                        {pull ? (
                          <div className="dl-panel">
                            <div className="dl-bar" role="progressbar" aria-valuenow={pullPercent}>
                              <div className="dl-fill" style={{ width: `${pullPercent}%` }} />
                            </div>
                            <p className={'dl-line' + (pull.error ? ' err' : '')}>{pullLine}</p>
                            {pull.error ? (
                              <button className="ghost dl-cancel" onClick={cancelPull}>
                                关闭
                              </button>
                            ) : (
                              <button className="ghost dl-cancel" onClick={cancelPull}>
                                取消下载
                              </button>
                            )}
                          </div>
                        ) : (
                          <button className="btn btn-primary dl-btn" onClick={() => startPull(activeProfile)}>
                            一键下载此模型
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="model-profile unknown">
                    暂无预设说明：{local.model}
                    <br />
                    不影响使用，仍按该模型名翻译。
                  </p>
                ))}
            </div>

            <p className="hint">
              本地模型完全离线运行；首次翻译会慢一些（模型加载），之后正常。
            </p>
          </>
        )}

        {tab === 'style' && (
          <>
            <div className="field">
              <span>译文语言</span>
              <div className="seg" role="group" aria-label="目标译文语言">
                <button
                  className={targetLang === 'zh-CN' ? 'active' : ''}
                  onClick={() => setTargetLang('zh-CN')}
                >
                  简体中文
                </button>
                <button
                  className={targetLang === 'zh-TW' ? 'active' : ''}
                  onClick={() => setTargetLang('zh-TW')}
                >
                  繁体中文
                </button>
              </div>
              <p className="hint">只影响新翻译与「重译本页」的嵌字，随设置一起保存。</p>
            </div>

            <label className="field">
              <span>字体</span>
              <select
                value={styleDraft.font_path || ''}
                onChange={(e) => patchStyle({ font_path: e.target.value })}
                disabled={fontsLoading}
              >
                <option value="">
                  {fontsLoading ? '正在读取字体…' : `默认（${defaultFont ? defaultFont.split(/[\\/]/).pop() : '微软雅黑'}）`}
                </option>
                {projectFonts.length > 0 && (
                  <optgroup label="项目字体（fonts/）">
                    {projectFonts.map((f) => (
                      <option key={f.id} value={f.path}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {systemFonts.length > 0 && (
                  <optgroup label="系统字体">
                    {systemFonts.map((f) => (
                      <option key={f.id} value={f.path}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>

            <div className="field">
              <span>字号</span>
              <div className="seg" role="group" aria-label="字号模式">
                <button
                  className={styleDraft.font_size_mode === 'auto' ? 'active' : ''}
                  onClick={() => patchStyle({ font_size_mode: 'auto' })}
                >
                  自动适配
                </button>
                <button
                  className={styleDraft.font_size_mode === 'fixed' ? 'active' : ''}
                  onClick={() => patchStyle({ font_size_mode: 'fixed' })}
                >
                  固定字号
                </button>
              </div>
              {styleDraft.font_size_mode === 'auto' ? (
                <div className="slider-row">
                  <input
                    type="range"
                    min="0.7"
                    max="1.5"
                    step="0.1"
                    value={styleDraft.font_scale}
                    onChange={(e) => patchStyle({ font_scale: Number(e.target.value) })}
                    aria-label="字号缩放倍率"
                  />
                  <span className="slider-val">{Number(styleDraft.font_scale).toFixed(1)}×</span>
                </div>
              ) : (
                <div className="slider-row">
                  <input
                    type="range"
                    min="12"
                    max="48"
                    step="1"
                    value={styleDraft.font_size}
                    onChange={(e) => patchStyle({ font_size: Number(e.target.value) })}
                    aria-label="固定字号"
                  />
                  <span className="slider-val">{styleDraft.font_size}px</span>
                </div>
              )}
            </div>

            <div className="field">
              <span>字重</span>
              <div className="seg" role="group" aria-label="字重">
                <button
                  className={styleDraft.font_weight === 'normal' ? 'active' : ''}
                  onClick={() => patchStyle({ font_weight: 'normal' })}
                >
                  常规
                </button>
                <button
                  className={styleDraft.font_weight === 'bold' ? 'active' : ''}
                  onClick={() => patchStyle({ font_weight: 'bold' })}
                >
                  加粗
                </button>
              </div>
            </div>

            <p className="hint">
              改完保存会立即按新样式重排当前页的嵌字，不会重新调用 AI 翻译。
              字体列表来自项目 fonts/ 目录与 Windows 系统字体。
            </p>
          </>
        )}

        {error && <p className="hint warn-text">错误：{error}</p>}
        {testResult && (
          <p className={'test-result ' + (testResult.ok ? 'ok' : 'err')}>
            {testResult.ok
              ? `连接成功 · ${testResult.latency_ms}ms · 示例译文：${testResult.sample}`
              : `测试失败：${testResult.message}`}
          </p>
        )}
      </div>

      <div className="settings-foot">
        <span className="muted">
          {tab === 'style'
            ? `字体样式：${fontName} · ${sizeText} · ${weightText}`
            : `当前启用：${
                settings?.engine === 'local'
                  ? `本地 · ${settings.local?.model || '未选模型'}`
                  : `在线 API${settings?.online?.model ? ` · ${settings.online.model}` : ''}`
              }`}
        </span>
        <div className="foot-actions">
          {tab !== 'style' && (
            <button className="ghost" onClick={doTest} disabled={testing}>
              {testing ? '测试中…' : '测试连接'}
            </button>
          )}
          <button className="primary" onClick={doSave} disabled={saving}>
            {tab === 'style' ? '保存样式' : saving ? '保存中…' : '保存并启用'}
          </button>
        </div>
      </div>
    </dialog>
  )
}

// ---- 本地模型下载：辅助格式化 ----

const normModel = (name) => String(name || '').trim().toLowerCase().replace(/:latest$/, '')

const fmtBytes = (bytes) => {
  const n = Number(bytes) || 0
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${Math.max(1, Math.round(n / 1024 ** 2))} MB`
  if (n > 0) return `${Math.max(1, Math.round(n / 1024))} KB`
  return '0 B'
}

const fmtSpeed = (bps) => {
  const n = Number(bps) || 0
  if (n <= 0) return ''
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(n / 1024))} KB/s`
}

const fmtEta = (sec) => {
  if (sec == null || !Number.isFinite(Number(sec))) return ''
  const n = Number(sec)
  if (n < 4) return '即将完成'
  if (n >= 120) {
    const m = Math.floor(n / 60)
    const s = Math.round(n % 60)
    return `预计还需 ${m} 分 ${s} 秒`
  }
  return `预计还需 ${Math.round(n)} 秒`
}
