/**
 * 05-lite 目标阶段适配器（本地契约实现）。
 *
 * 每个 plan/execute 都是独立 QA 轮次；不保存用户/pending，也不依赖上一轮 DSH session。
 * 当前输出是测试适配，不调用真实门诊/病历工具。
 */

export const CONVERSATION_PHASES = Object.freeze({
  PLAN: 'PLAN',
  EXECUTE: 'EXECUTE',
})

export function planConversationTarget({ target, params = {} } = {}) {
  if (!target) throw new Error('缺少对话目标')
  if (target === 'ADMISSION_RECORD' && params.needPlan === true) {
    return {
      phase: CONVERSATION_PHASES.PLAN,
      status: 'NEEDS_CONFIRM',
      questions: ['请确认入院记录生成范围'],
    }
  }
  return {
    phase: CONVERSATION_PHASES.PLAN,
    status: 'READY',
    questions: [],
  }
}

/**
 * 执行阶段不读取 pending；所有确认参数必须由任务载荷传入。
 */
export function executeConversationTarget({ target, params = {}, taskId } = {}) {
  if (!target) throw new Error('缺少对话目标')
  if (!taskId) throw new Error('缺少任务ID')
  if (target === 'EGFR') {
    return {
      target,
      phase: CONVERSATION_PHASES.EXECUTE,
      taskId,
      displayMode: 'inline',
      content: '## eGFR 估算（DSH 目标适配器）\n\n> 当前为契约测试适配，不执行真实临床计算。',
      resultRef: { taskId, target },
    }
  }
  return {
    target,
    phase: CONVERSATION_PHASES.EXECUTE,
    taskId,
    displayMode: 'formatted',
    content: '## 目标结果（DSH 目标适配器）\n\n> 当前为契约测试适配，不生成真实病历。',
    resultRef: { taskId, target },
  }
}
