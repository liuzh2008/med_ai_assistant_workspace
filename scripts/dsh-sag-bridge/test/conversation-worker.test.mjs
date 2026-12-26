import test from 'node:test'
import assert from 'node:assert/strict'

import { workerConfigFromEnv } from '../worker.mjs'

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
