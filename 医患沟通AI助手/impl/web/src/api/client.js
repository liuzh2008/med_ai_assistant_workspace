// 原生 fetch 封装：同源相对路径 /api，不写死端口，不引入 axios。
// 统一把非 2xx 与网络异常转成可读的 ApiError；默认弹 ElMessage.error。
import { ElMessage } from 'element-plus'

const TIMEOUT_MS = 20000

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

function extractMessage(payload, status) {
  if (payload && typeof payload === 'object') {
    const candidate =
      payload.message ||
      payload.error ||
      payload.detail ||
      payload.title ||
      payload.reason
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  if (typeof payload === 'string' && payload.trim()) return payload.trim().slice(0, 200)
  return `请求失败（HTTP ${status}）`
}

async function request(method, path, body, opts = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || TIMEOUT_MS)
  const init = {
    method,
    headers: { Accept: 'application/json' },
    signal: controller.signal
  }
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let response
  try {
    response = await fetch(path, init)
  } catch (err) {
    clearTimeout(timer)
    const aborted = err && err.name === 'AbortError'
    const message = aborted
      ? '请求超时，请检查后端服务是否可用'
      : '网络错误：无法连接后端服务，请稍后重试'
    if (!opts.silent) ElMessage.error(message)
    throw new ApiError(message, 0, null)
  }
  clearTimeout(timer)

  const text = await response.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch (e) {
      payload = text
    }
  }

  if (!response.ok) {
    const message = extractMessage(payload, response.status)
    if (!opts.silent) ElMessage.error(message)
    throw new ApiError(message, response.status, payload)
  }

  return payload
}

export function get(path, opts) {
  return request('GET', path, undefined, opts)
}

export function post(path, body, opts) {
  return request('POST', path, body === undefined ? {} : body, opts)
}

function sessionPath(id, suffix = '') {
  return `/api/sessions/${encodeURIComponent(id)}${suffix}`
}

export const api = {
  health: (opts) => get('/api/health', opts),
  catalog: (opts) => get('/api/catalog', opts),
  createSession: (payload, opts) => post('/api/sessions', payload, opts),
  sendTurn: (id, payload, opts) => post(sessionPath(id, '/turns'), payload, opts),
  getSession: (id, opts) => get(sessionPath(id), opts),
  getReport: (id, opts) => get(sessionPath(id, '/report'), opts),
  getPlayback: (id, opts) => get(sessionPath(id, '/playback'), opts),
  exitSession: (id, reason, opts) => post(sessionPath(id, '/exit'), { reason }, opts)
}

export default api
