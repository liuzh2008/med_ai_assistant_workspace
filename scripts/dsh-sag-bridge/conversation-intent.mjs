/**
 * 05-lite 意图路由适配器（本地契约实现）。
 *
 * 生产将由 Qwen3.5-4B route profile 返回相同结构；这里只做确定性测试适配，
 * 不加载临床工具、不创建目标执行任务。
 */

const TARGETS = {
  ADMISSION_RECORD: {
    target: 'ADMISSION_RECORD',
    label: '入院记录',
    action: '生成入院记录草稿',
    displayMode: 'formatted',
  },
  FIRST_PROGRESS: {
    target: 'FIRST_PROGRESS',
    label: '首次病程',
    action: '生成首次病程记录草稿',
    displayMode: 'formatted',
  },
  PREOP_DISCUSSION: {
    target: 'PREOP_DISCUSSION',
    label: '术前讨论',
    action: '生成术前讨论记录草稿',
    displayMode: 'formatted',
  },
  EGFR: {
    target: 'EGFR',
    label: 'eGFR 估算',
    action: '分析 eGFR',
    displayMode: 'inline',
  },
}

export const CONVERSATION_ROUTE_MODEL = {
  model: 'qwen3.5-4b',
  runtime: 'cpu',
  allowedTools: [],
}

export function recognizeConversationIntent(text) {
  if (!text || !String(text).trim()) return null
  const normalized = String(text).trim().toLowerCase()
  if (normalized.includes('egfr') || normalized.includes('gfr')) return { ...TARGETS.EGFR }
  if (normalized.includes('首次病程')) return { ...TARGETS.FIRST_PROGRESS }
  if (normalized.includes('术前讨论')) return { ...TARGETS.PREOP_DISCUSSION }
  if (normalized.includes('入院记录')) return { ...TARGETS.ADMISSION_RECORD }
  return null
}

/**
 * 路由 profile 不携带任何临床工具；这是 profile 装配校验的契约。
 */
export function routeProfileIsClinicalToolFree(profile = CONVERSATION_ROUTE_MODEL) {
  return Array.isArray(profile.allowedTools) && profile.allowedTools.length === 0
}
