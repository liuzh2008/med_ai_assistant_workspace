import test from 'node:test'
import assert from 'node:assert/strict'

import {
  executeConversationTarget,
  planConversationTarget
} from '../conversation-target.mjs'

test('conversationTarget_需要计划确认_返回问题后结束', () => {
  const plan = planConversationTarget({ target: 'ADMISSION_RECORD', params: { needPlan: true } })
  assert.equal(plan.status, 'NEEDS_CONFIRM')
  assert.equal(plan.questions.length, 1)
})

test('conversationTarget_目标已确认_返回可执行plan', () => {
  const plan = planConversationTarget({ target: 'EGFR', params: {} })
  assert.equal(plan.status, 'READY')
  assert.deepEqual(plan.questions, [])
})

test('conversationTarget_execute_独立执行并返回结果引用', () => {
  const result = executeConversationTarget({ target: 'EGFR', params: {}, taskId: 42 })
  assert.equal(result.phase, 'EXECUTE')
  assert.equal(result.displayMode, 'inline')
  assert.equal(result.resultRef.taskId, 42)
  assert.match(result.content, /契约测试适配/)
})

test('conversationTarget_执行缺少任务ID_拒绝', () => {
  assert.throws(() => executeConversationTarget({ target: 'EGFR' }), /任务ID/)
})
