// 本地 Ollama 模型的展示元数据（仅前端展示，不影响实际请求参数）。
//
// 怎么扩展：在 LOCAL_MODEL_PROFILES 里追加一项即可。
// - aliases：用于匹配“带或不带 :latest 后缀”的模型名，全部小写；
// - ollamaName：填进“模型名”输入框的原始名称，必须与 Ollama 里完全一致；
// - 未命中任何一项的动态模型会自动降级为“暂无预设说明”，照常可用。

export const LOCAL_MODEL_PROFILES = [
  {
    id: 'qwen2.5-14b-abliterated',
    ollamaName: 'qwen2.5-14b-abliterated:latest',
    aliases: ['qwen2.5-14b-abliterated'],
    displayName: 'Qwen2.5 14B（高质量翻译版）',
    tags: ['主力推荐', '英/日双语强', '口语化佳'],
    size: '9.0 GB',
    sizeGB: 9.0,
    vram: '建议 ≥12GB 显存',
    vramGB: 12,
    description:
      '综合翻译质量最高，翻译腔最轻，对俚语、语气词和角色口吻拿捏自然，适合高质量精翻。',
  },
  {
    id: 'qwen2.5',
    ollamaName: 'qwen2.5:latest',
    aliases: ['qwen2.5', 'qwen2.5:7b'],
    displayName: 'Qwen2.5 7B（轻量高速版）',
    tags: ['高速轻量', '省显存', '全年龄'],
    size: '4.7 GB',
    sizeGB: 4.7,
    vram: '建议 ≥6GB 显存',
    vramGB: 6,
    description:
      '推理速度快、显存占用低，中文表达较自然，适合普通漫画快速批量机翻。',
  },
  {
    id: 'gemma3-4b',
    ollamaName: 'gemma3:4b',
    aliases: ['gemma3:4b'],
    displayName: 'Gemma 3 4B（轻量多模态）',
    tags: ['支持看图', '超低显存', '审核较严'],
    size: '3.3 GB',
    sizeGB: 3.3,
    vram: '建议 ≥4GB 显存',
    vramGB: 4,
    description:
      '唯一支持本地直接看图（多模态）的小模型，4B 尺寸中文口语化偏弱，适合轻量辅助与画面理解。',
  },
]

const normalize = (name) => String(name || '').trim().toLowerCase().replace(/:latest$/, '')

export function findModelProfile(name) {
  const key = normalize(name)
  if (!key) return null
  return LOCAL_MODEL_PROFILES.find((p) => p.aliases.includes(key)) || null
}
