import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

export const DISCLAIMER_STORAGE_KEY = 'comic_translator_disclaimer_accepted_v1'

const SECTIONS = [
  {
    title: '一、工具中立与盗版漫画版权免责',
    items: [
      '1. 不提供任何资源：本软件仅提供 OCR 识别、文字擦除、AI 辅助翻译与排版的技术能力，本身不包含、不存储亦不分发任何漫画、图片或其他受版权保护的内容。',
      '2. 素材合法性由用户自负：所有待处理文件均由用户在本地自行导入。用户须确保所处理的素材来源合法（如拥有著作权、已获授权，或严格属于所在国家/地区著作权法规定的“个人学习、研究或欣赏”等合理使用范围）。',
      {
        highlight: true,
        text: '3. 严禁侵权与传播：严禁使用本软件对未获授权的盗版漫画进行批量汉化、公开传播、引流或用于任何商业盈利目的。若用户违反法律法规，利用本软件翻译、传播盗版或侵权内容，由此引发的一切版权纠纷、行政处罚及民事/刑事责任，均由使用者本人独立承担，开发者及项目贡献者不承担任何直接或连带责任。',
      },
    ],
  },
  {
    title: '二、左侧工具栏索引网站与外部工具免责',
    items: [
      {
        highlight: true,
        text: '1. 仅供参考，不代表开发者立场：本软件左侧工具栏所列出的外部网站索引、导航链接及第三方工具，均仅作公开信息整理与技术参考之用，与开发者个人立场、观点及利益完全无关，亦不构成开发者对相关网站、工具及其所载内容的任何推荐、背书、授权或合法性保证。',
      },
      '2. 独立主体与风险自负：上述外部网站及第三方工具均由独立第三方运营维护，开发者对其内容合规性、版权归属、安全性、可用性及隐私政策无任何控制权。用户点击访问、下载或使用相关外部资源系自主行为，须自行遵守所在国家/地区的法律法规，并独立承担由此产生的一切版权风险、网络安全风险及法律责任；若相关链接涉及侵权或违规，请及时联系开发者予以移除。',
    ],
  },
  {
    title: '三、禁止二次打包与商业倒卖',
    items: [
      '1. 本项目在 GitHub 免费开源，仅供个人学习与技术交流使用。',
      {
        highlight: true,
        text: '2. 严禁任何个人或组织对本项目进行二次打包、封装（如制作“一键整合包”“付费网盘版”“魔改收费版”）、篡改开源信息或在闲鱼、淘宝、社交平台、付费社群等渠道进行转售、倒卖或任何形式的收费传播。',
      },
      '3. 严禁利用本项目对外提供有偿代翻、批量商业汉化或搭建付费在线服务。对于违规倒卖与商业侵权行为，项目作者保留追究法律责任的权利。',
    ],
  },
  {
    title: '四、AI 模型与生成内容免责',
    items: [
      '1. 译文结果由用户自行配置的本地离线模型或第三方在线 API 自动生成，不代表开发者立场。开发者不对译文的准确性、适用性及内容合规性作任何担保。',
      '2. 使用第三方在线 API 时，数据隐私与费用受对应服务商条款约束；使用本地模型时，所有运算均在用户本机完成，开发者无法获取亦不留存任何用户数据。',
    ],
  },
  {
    title: '五、按“现状”提供',
    items: [
      '本软件按“现状（AS IS）”提供，不附带任何明示或默示的担保。因环境配置、模型输出异常或用户操作不当导致的任何损失，开发者不承担赔偿责任。',
    ],
  },
]

export default function DisclaimerModal({ open, mode = 'first', onAccept, onClose }) {
  const ref = useRef(null)
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  useEffect(() => {
    if (open) setChecked(false)
  }, [open])

  const manual = mode === 'manual'

  return (
    <dialog
      ref={ref}
      className="dialog disclaimer-dialog"
      aria-labelledby="disclaimer-title"
      onCancel={(e) => e.preventDefault()}
    >
      <header className="disclaimer-head">
        <span className="disclaimer-warn" aria-hidden="true">
          ⚠️
        </span>
        <h2 id="disclaimer-title">开源使用须知与免责声明</h2>
        {manual && (
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        )}
      </header>

      <div className="disclaimer-body">
        <p className="disclaimer-lead">
          本项目为开源的本地辅助图像处理与文本翻译工具。您在下载、部署或使用本软件前，请仔细阅读以下条款；继续使用即视为您已充分理解并同意全部内容。
        </p>

        {SECTIONS.map((sec) => (
          <section key={sec.title} className="disclaimer-section">
            <h3>{sec.title}</h3>
            {sec.items.map((item) =>
              typeof item === 'string' ? (
                <p key={item.slice(0, 24)} className="disclaimer-item">
                  {item}
                </p>
              ) : (
                <p key={item.text.slice(0, 24)} className="disclaimer-item disclaimer-callout">
                  {item.text}
                </p>
              ),
            )}
          </section>
        ))}
      </div>

      <footer className="disclaimer-foot">
        {manual ? (
          <div className="disclaimer-actions">
            <button type="button" className="disclaimer-accept" onClick={onClose}>
              我知道了
            </button>
          </div>
        ) : (
          <>
            <label className="disclaimer-ack">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
              <span>我已阅读并充分理解以上全部条款，自愿承担使用本软件及相关外部链接的一切责任</span>
            </label>
            <div className="disclaimer-actions">
              <button
                type="button"
                className="disclaimer-accept"
                disabled={!checked}
                onClick={onAccept}
                title={checked ? '同意并继续使用' : '请先勾选上方确认项'}
              >
                同意并继续使用
              </button>
            </div>
          </>
        )}
      </footer>
    </dialog>
  )
}
