import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

const PLACEHOLDER = '每行一条，格式：英文=中文（例如：Fairy Tail=妖精的尾巴）'

function parseLines(text) {
  const out = {}
  for (const line of String(text || '').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#') || !t.includes('=')) continue
    const [k, ...rest] = t.split('=')
    const key = k.trim()
    const val = rest.join('=').trim()
    if (key && val) out[key] = val
  }
  return out
}

const textOf = (group) =>
  Object.entries(group || {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')

export default function GlossaryDialog({ open, groups, active, onSave, onClose, saving, notify }) {
  const ref = useRef(null)
  const fileRef = useRef(null)
  const draftRef = useRef({})
  const [groupName, setGroupName] = useState('')
  const [text, setText] = useState('')
  const [newName, setNewName] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  useEffect(() => {
    if (!open) return
    const src = groups || {}
    draftRef.current = Object.fromEntries(
      Object.entries(src).map(([k, v]) => [k, { ...v }]),
    )
    const next = active && draftRef.current[active] ? active : Object.keys(draftRef.current)[0] || '默认'
    if (!draftRef.current[next]) draftRef.current[next] = {}
    setGroupName(next)
    setText(textOf(draftRef.current[next]))
    setNewName('')
  }, [open, groups, active])

  if (!open) return null

  const flush = () => {
    draftRef.current[groupName] = parseLines(text)
    return draftRef.current
  }

  const switchGroup = (next) => {
    if (next === groupName) return
    const d = flush()
    setGroupName(next)
    setText(textOf(d[next]))
  }

  const addGroup = () => {
    const name = newName.trim()
    if (!name) return
    if (draftRef.current[name] != null) {
      notify?.(`分组「${name}」已存在`, 'err')
      return
    }
    flush()
    draftRef.current[name] = {}
    setGroupName(name)
    setText('')
    setNewName('')
  }

  const removeGroup = () => {
    const names = Object.keys(draftRef.current)
    if (names.length <= 1) {
      notify?.('至少要保留一个分组', 'err')
      return
    }
    flush()
    delete draftRef.current[groupName]
    const next = Object.keys(draftRef.current)[0]
    setGroupName(next)
    setText(textOf(draftRef.current[next]))
  }

  const download = (name, content, type) => {
    const blob = new Blob([content], { type })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }

  const exportTxt = () => {
    flush()
    download(`术语表-${groupName}.txt`, textOf(draftRef.current[groupName]), 'text/plain;charset=utf-8')
    notify?.('已导出当前分组（.txt）')
  }

  const exportJson = () => {
    const d = flush()
    download(
      '漫画术语表.json',
      JSON.stringify({ groups: d, active: groupName }, null, 2),
      'application/json',
    )
    notify?.('已导出全部术语表（.json）')
  }

  const importFile = async (file) => {
    if (!file) return
    try {
      const raw = await file.text()
      if (/\.json$/i.test(file.name)) {
        const data = JSON.parse(raw)
        if (data && typeof data === 'object' && data.groups && typeof data.groups === 'object') {
          let first = ''
          for (const [k, v] of Object.entries(data.groups)) {
            let name = k
            if (draftRef.current[name] != null) name = `${k} (导入)`
            draftRef.current[name] = { ...(v || {}) }
            if (!first) first = name
          }
          if (data.active && draftRef.current[data.active] && data.active === first) {
            setText(textOf(draftRef.current[first]))
          }
          setGroupName(first || groupName)
          setText(textOf(draftRef.current[first || groupName]))
          notify?.(`已导入 ${Object.keys(data.groups).length} 个分组`)
        } else if (data && typeof data === 'object') {
          draftRef.current[groupName] = { ...data }
          setText(textOf(draftRef.current[groupName]))
          notify?.('已导入当前分组（.json）')
        }
      } else {
        draftRef.current[groupName] = parseLines(raw)
        setText(raw)
        notify?.('已导入当前分组（.txt）')
      }
    } catch (e) {
      notify?.('导入失败：文件格式不正确', 'err')
    }
  }

  const save = () => {
    const d = flush()
    if (!Object.keys(d).length) d['默认'] = {}
    onSave(d, groupName)
  }

  const count = Object.keys(parseLines(text)).length
  const names = Object.keys(draftRef.current)

  return (
    <dialog
      ref={ref}
      className="dialog dialog-glossary"
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>术语表</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="glossary-bar">
          <label className="glossary-group">
            <span>分组</span>
            <select value={groupName} onChange={(e) => switchGroup(e.target.value)}>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}（{Object.keys(draftRef.current[n] || {}).length} 条）
                </option>
              ))}
            </select>
          </label>
          <div className="glossary-group-add">
            <input
              value={newName}
              placeholder="新建分组名"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addGroup()
                }
              }}
            />
            <button className="btn btn-ghost btn-sm" onClick={addGroup} disabled={!newName.trim()}>
              新建分组
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={removeGroup}
              disabled={names.length <= 1}
              title="删除当前分组（至少保留一个）"
            >
              删除分组
            </button>
          </div>
        </div>

        <p className="muted">
          每行一条「英文=中文」，重译为中文时强制使用这些译名；不同作品放不同分组，避免人名串词。
        </p>

        <textarea
          className="glossary-input"
          rows={10}
          value={text}
          aria-label="术语表内容"
          onChange={(e) => setText(e.target.value)}
          placeholder={PLACEHOLDER}
        />

        <div className="glossary-tools">
          <span className="muted">当前分组 {count} 条</span>
          <div className="glossary-actions">
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.json"
              hidden
              onChange={(e) => {
                importFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
              从文件导入
            </button>
            <button className="btn btn-ghost btn-sm" onClick={exportTxt} title="导出当前分组（每行 英文=中文）">
              导出 .txt
            </button>
            <button className="btn btn-ghost btn-sm" onClick={exportJson} title="导出全部分组，含分组结构">
              导出 .json
            </button>
          </div>
        </div>

        <div className="edit-actions end">
          <button className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
