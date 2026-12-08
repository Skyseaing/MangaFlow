import { useEffect, useRef } from 'react'
import Icon from './Icon'

const SECTIONS = [
  {
    title: '一、第一次用：先选翻译方式',
    items: [
      ['在线 API（小白推荐）', '点右上角「翻译设置」→ 选 DeepSeek 等服务商，填入 API Key 并点「测试连接」→「保存并启用」，速度快、不挑电脑配置。'],
      ['本地离线模型（免费离线）', '安装并启动 Ollama 后，点「扫描本机模型服务」选择模型，完全断网可用。'],
    ],
  },
  {
    title: '二、3 步汉化一本漫画',
    items: [
      ['拖入漫画文件', '把 JPG/PNG/WebP 图片、PDF 或 CBZ 压缩包直接拖进首页虚线框，长条漫会自动切片。'],
      ['等待自动处理', '页面会实时显示识别、擦字与翻译进度；本地大模型首次加载显存约需 5–15 秒，之后会变快。'],
      ['校对并导出成品', '顶部切「效果图 / 原图 / 对比」检查，满意后点右上角「预览并导出」下载 PDF / CBZ / PNG。'],
    ],
  },
  {
    title: '三、本地模型怎么选',
    items: [
      [
        'qwen2.5-14b · 高质量翻译',
        '英/日双语强、口语化自然，长句与俚语处理更顺，适合高质量精翻（建议 12G+ 显存）。',
      ],
      ['qwen2.5:latest · 轻量高速', '省显存、速度快，适合普通全年龄漫画快速机翻（8G 显存即可）。'],
      ['gemma3:4b · 轻量辅助', '体积小但中文较弱且审核严，仅适合全年龄轻量辅助。'],
    ],
  },
  {
    title: '四、进阶精修与实用工具',
    items: [
      ['人工精修与画笔', '右侧点译文直接改字（Ctrl+Enter 保存），复杂背景残留可用画笔补擦，不满意可锁定好句子后「重译本页」。'],
      ['字体样式与术语表', '顶部可调译文字体、大小与粗细；「术语表」可提前固定角色译名，防止前后不统一。'],
      ['网页抓图插件', '首页左侧工具栏内置 Chrome 扩展包与图文教程，一键把网页漫画打包成 PDF/CBZ 再拖进来。'],
      ['常用快捷键', '← / → 翻页，1 / 2 / 3 切视图，Space 快速对比原图，Esc 取消编辑。'],
    ],
  },
  {
    title: '五、卡住了怎么办',
    items: [
      ['连不上本地模型', '检查电脑右下角 Ollama 是否已启动（127.0.0.1:11434），再点一次「扫描本机模型服务」。'],
      ['第一页特别慢', '本地大模型首次加载进显存需约 10 秒，加载完成后后续页面速度很快。'],
      ['艺术字识别不准', '低置信度条目会自动标黄，在右侧校对面板直接手动改字即可。'],
    ],
  },
]

export default function GuideDialog({ open, onClose }) {
  const ref = useRef(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="dialog dialog-guide"
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      onCancel={() => onClose()}
    >
      <div className="guide-body">
        <header className="dialog-head">
          <h2>新手指南</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭指南">
            <Icon name="close" size={16} />
          </button>
        </header>

        <p className="guide-lead">
          从一张漫画到一页能看的中文，通常只要三步；下面的内容也可以随时回来查。
        </p>

        {SECTIONS.map((sec) => (
          <section className="guide-sec" key={sec.title}>
            <h3>{sec.title}</h3>
            <ul className="guide-list">
              {sec.items.map(([label, desc], i) => (
                <li className="guide-item" key={label}>
                  <span className="guide-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <strong>{label}</strong>
                    <p>{desc}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </dialog>
  )
}
