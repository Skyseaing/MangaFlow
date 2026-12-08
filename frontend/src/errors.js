// 把技术报错翻译成用户能看懂的中文，并给出一个善后动作。
const TECH = /Failed to fetch|NetworkError|Load failed|fetch failed|Network request failed/i
const SERVER = /HTTP 5\d\d|Internal Server Error/i
const LOCAL_MODEL = /ollama|11434|本地模型|模型未就绪|翻译服务/i

export function humanizeError(text) {
  const s = String(text || '')
  if (!s) return ''
  if (LOCAL_MODEL.test(s)) return '未检测到本地模型服务，请先启动 Ollama'
  if (TECH.test(s)) return '网络连接失败，请确认本地服务已启动后重试'
  if (SERVER.test(s)) return '服务器处理出错，请稍后重试（详情可看后端日志）'
  return s
}

export function errorAction(text) {
  const s = String(text || '')
  if (LOCAL_MODEL.test(s)) return 'settings'
  if (TECH.test(s) || SERVER.test(s) || /失败/.test(s)) return 'retry'
  return null
}
