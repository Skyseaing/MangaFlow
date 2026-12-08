import { useEffect, useRef, useState } from 'react'
import { putSettings, scanLocalModels, testSettings } from '../api'

export default function SettingsDialog({ open, settings, onSaved, onClose }) {
  const ref = useRef(null)
  const [tab, setTab] = useState('online')
  const [online, setOnline] = useState({})
  const [local, setLocal] = useState({})
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [services, setServices] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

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
    setTab(settings.engine === 'local' ? 'local' : 'online')
    setTestResult(null)
    setServices(null)
    setError('')
  }, [open, settings])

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

  const draftPayload = () => ({
    engine: tab,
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

  const doSave = async () => {
    setSaving(true)
    setError('')
    try {
      const saved = await putSettings(draftPayload())
      onSaved?.(saved)
      ref.current?.close()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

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
          ✕
        </button>
      </div>

      <div className="settings-tabs">
        <button
          className={tab === 'online' ? 'active' : ''}
          onClick={() => setTab('online')}
        >
          在线 API
        </button>
        <button
          className={tab === 'local' ? 'active' : ''}
          onClick={() => setTab('local')}
        >
          本地离线模型
        </button>
      </div>

      <div className="settings-body">
        {tab === 'online' ? (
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
        ) : (
          <>
            <div className="scan-row">
              <button className="ghost" onClick={doScan} disabled={scanning}>
                {scanning ? '扫描中…' : '扫描本机模型服务'}
              </button>
              <span className="hint">自动探测 Ollama / LM Studio / llama.cpp / vLLM</span>
            </div>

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
                      {svc.models.map((m) => (
                        <button
                          key={m}
                          className={'model-chip' + (local.model === m ? ' active' : '')}
                          onClick={() => pickModel(svc, m)}
                        >
                          {m}
                        </button>
                      ))}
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
            </div>

            <p className="hint">
              本地模型完全离线运行；首次翻译会慢一些（模型加载），之后正常。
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
          当前启用：{settings?.engine === 'local' ? '本地模型' : '在线 API'}
        </span>
        <div className="foot-actions">
          <button className="ghost" onClick={doTest} disabled={testing}>
            {testing ? '测试中…' : '测试连接'}
          </button>
          <button className="primary" onClick={doSave} disabled={saving}>
            {saving ? '保存中…' : '保存并启用'}
          </button>
        </div>
      </div>
    </dialog>
  )
}