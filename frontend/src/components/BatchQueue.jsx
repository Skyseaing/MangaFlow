import Icon from './Icon'

const STATUS_TEXT = {
  queued: '排队中',
  processing: '处理中',
  done: '完成',
  error: '失败',
  cancelled: '已取消',
}

const FINISHED = ['done', 'error', 'cancelled']

export default function BatchQueue({ jobs, running, onClear }) {
  if (!jobs.length) return null
  const total = jobs.length
  const done = jobs.filter((j) => j.status === 'done').length
  const failed = jobs.filter((j) => j.status === 'error').length
  const finishedCount = jobs.filter((j) => FINISHED.includes(j.status)).length
  const active = jobs.find((j) => j.status === 'processing')
  const finished = !running && finishedCount === total

  return (
    <section className="batch-queue" aria-label="批量排队">
      <header className="batch-head">
        <span className="batch-title">
          <Icon name="refresh" size={15} />
          <strong>批量排队</strong>
        </span>
        <span className="batch-sub">
          {finished
            ? `全部结束 · ${done} 本完成${failed ? ` · ${failed} 本失败` : ''}`
            : active
              ? `正在处理：${active.filename}`
              : '等待开始…'}
        </span>
        <span className="batch-count">
          {finishedCount} / {total}
        </span>
      </header>
      <div className="batch-bar">
        <span style={{ width: `${total ? (finishedCount / total) * 100 : 0}%` }} />
      </div>
      <ul className="batch-list">
        {jobs.map((j) => (
          <li key={j.id} className={`batch-row ${j.status}`}>
            <span className={`batch-dot ${j.status}`} />
            <span className="batch-name" title={j.filename}>
              {j.filename}
            </span>
            <span className="batch-state">{STATUS_TEXT[j.status] || j.status}</span>
            {j.status === 'done' && (
              <span className="batch-meta">
                {j.pages} 页 · {j.items} 条
              </span>
            )}
            {j.status === 'error' && (
              <span className="batch-err" title={j.error || ''}>
                {j.error || '处理失败'}
              </span>
            )}
          </li>
        ))}
      </ul>
      {finished && (
        <div className="batch-actions">
          <button className="btn btn-ghost btn-sm" onClick={onClear}>
            清空记录
          </button>
        </div>
      )}
    </section>
  )
}
