// 所有后端枚举 → 中文的唯一映射文件。
// 视图/组件只从这里取文案，禁止在模板里写裸枚举。

export const JUDGMENT_LABELS = {
  CONNECTED: '接住',
  EVASIVE: '敷衍',
  PROMISING: '承诺',
  CHARACTERIZING: '定性',
  GIVING_FACTS: '给事实',
  GIVING_PROCEDURE: '给程序',
  COUNTER: '反问',
  SILENT: '沉默'
}

// 判定对应的视觉色调，ChatBubble / StatePanel 共用
export const JUDGMENT_TONES = {
  CONNECTED: 'ok',
  EVASIVE: 'warn',
  PROMISING: 'danger',
  CHARACTERIZING: 'violet',
  GIVING_FACTS: 'info',
  GIVING_PROCEDURE: 'cyan',
  COUNTER: 'danger',
  SILENT: 'muted'
}

export const TREND_LABELS = {
  UP: { label: '上升', arrow: '↑' },
  FLAT: { label: '持平', arrow: '→' },
  DOWN: { label: '缓和', arrow: '↓' }
}

export const CHECKLIST_LABELS = {
  MISSING: '漏了',
  MENTIONED: '提到',
  EMPHASIZED: '强调过'
}

export const CHECKLIST_TONES = {
  MISSING: 'muted',
  MENTIONED: 'info',
  EMPHASIZED: 'primary'
}

export const STAGE_LABELS = {
  ACKNOWLEDGE_EMOTION: '承接情绪',
  GIVE_FACTS: '给事实',
  DISCUSS_PROCEDURE: '谈程序',
  CLOSE: '收尾'
}

export const HINT_LEVEL_LABELS = {
  NOVICE: '新手（给答案）',
  GUIDED: '进阶（只给禁令）',
  EXAM: '考核（零提示）'
}

export const MODE_LABELS = {
  1: '稳',
  2: '暖',
  3: '冷'
}

export const LEVEL_LABELS = {
  BASIC: '基础',
  ADVANCED: '进阶',
  EXPERT: '高阶'
}

export const SOURCE_TYPE_LABELS = {
  card: '卡片',
  hint: '提示',
  procedure: '程序'
}

export const RISK_LABELS = {
  low: '低风险',
  medium: '中风险',
  high: '高风险'
}

export const RISK_TONES = {
  low: 'ok',
  medium: 'warn',
  high: 'danger'
}

export function labelOf(map, value, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback
  return map[value] || String(value)
}

export function speakerLabel(speaker, personaName) {
  if (!speaker) return '—'
  if (speaker === 'DOCTOR') return '医生'
  if (speaker === 'PATIENT') return '家属'
  if (String(speaker).startsWith('P-')) {
    return personaName ? `家属 · ${personaName}` : '家属'
  }
  return String(speaker)
}

export function isDoctorSpeaker(speaker) {
  return speaker === 'DOCTOR'
}
