import { useEffect, useState } from 'react'
import Icon from './Icon'

const STAGE_LABEL = {
  detect: '检测文字',
  ocr: '识别原文',
  loading_model: '加载模型',
  translating: '翻译中',
  render: '嵌字渲染',
  done: '完成',
  error: '出错',
}

/** 顶部实时进度横幅：阶段文案 + 平滑进度条 + 已耗时 + 当前译文预览 + 取消。 */
export default function TranslateProgress({ task, onCancel }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!task) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [task])

  if (!task) return null

  const pct = Math.max(0, Math.min(100, Math.round(task.percent || 0)))
  const seconds = Math.max(0, Math.round((now - (task.startedAt || now)) / 1000))
  const stage = STAGE_LABEL[task.stage] || '处理中'

  return (
    <section className="task-banner" role="status" aria-live="polite">
      <div className="task-head">
        <span className="task-stage">{stage}</span>
        {task.page_count > 1 && (
          <span className="task-page">
            第 {(task.page_index || 0) + 1} / {task.page_count} 页
          </span>
        )}
        <span className="task-time">已耗时 {seconds}s</span>
        <button className="task-cancel" onClick={onCancel} aria-label="取消当前任务">
          <Icon name="close" size={13} />
          取消
        </button>
      </div>

      <div className="task-bar" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </div>

      <div className="task-foot">
        <span className="task-msg">{task.message || '处理中…'}</span>
        <span className="task-pct mono">{pct}%</span>
      </div>

      {task.preview ? <p className="task-preview">预览：{task.preview}</p> : null}
    </section>
  )
}
