import test from 'node:test'
import assert from 'node:assert/strict'

import { workerConfigFromEnv } from '../worker.mjs'
import { resolveTask } from '../task-catalog.mjs'
import { buildDshPrompt } from '../prompt-adapter.mjs'

function config(taskKinds) {
  return workerConfigFromEnv({
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    DSH_WORKER_API_KEY: 'test-key',
    BRIDGE_WORKER_TASK_KINDS: taskKinds
  })
}

test('conversationWorker_启用QA_领取QA任务', () => {
  const result = config('QA')
  assert.deepEqual(result.supportedTaskKinds, ['QA'])
})

test('conversationWorker_默认worker_不领取QA_断言配置未启用', () => {
  const result = workerConfigFromEnv({
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    DSH_WORKER_API_KEY: 'test-key'
  })
  assert.equal(result.supportedTaskKinds.includes('QA'), false)
  assert.deepEqual(result.supportedTaskKinds, ['diagnosis', 'treatment', 'record'])
})

test('conversationWorker_保留路由与目标阶段配置', () => {
  const result = config('QA')
  assert.equal(result.route, 'sag-wiki/dsh')
  assert.equal(result.executionMode, 'web')
})

test('conversationWorker_QA通用目标_可解析并构造QA提示', () => {
  const task = resolveTask({ taskKind: 'qa', templateName: 'AI问答', retrievalMode: 'B' })
  assert.ok(task)
  assert.equal(task.taskKind, 'qa')
  assert.deepEqual(task.allowed, ['patient'])
  const prompt = buildDshPrompt({
    task,
    patientRoot: '/patient/P1',
    templateContent: '按已确认目标执行 eGFR。',
    taskContext: '{"target":"EGFR"}'
  })
  assert.match(prompt, /QA 目标执行/)
  assert.match(prompt, /EGFR/)
})

test('conversationWorker_术前讨论记录_传递术式上下文', () => {
  const task = resolveTask({ taskKind: 'record', docSlug: 'preop-discussion', templateName: '术前讨论记录', retrievalMode: 'B' })
  assert.ok(task)
  assert.equal(task.inputClass, 'I0')
  const prompt = buildDshPrompt({
    task,
    patientRoot: '/patient/P1',
    templateContent: '按术前讨论记录模板生成。',
    taskContext: '{"target":"PREOP_DISCUSSION","params":{"procedure":"冠脉造影术"}}'
  })
  assert.match(prompt, /冠脉造影术/)
})
