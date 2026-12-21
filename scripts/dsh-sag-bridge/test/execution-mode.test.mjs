import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXECUTION_MODE_CLI,
  EXECUTION_MODE_WEB,
  isCliEnabled,
  isWorkerEnabled,
  normalizeExecutionMode,
  resolveExecutionMode,
} from '../execution-mode.mjs';
import { workerConfigFromEnv } from '../worker.mjs';

test('执行路径默认 cli，显式 web 时启用 worker', () => {
  assert.equal(resolveExecutionMode({}), EXECUTION_MODE_CLI);
  assert.equal(resolveExecutionMode({ BRIDGE_EXECUTION_MODE: 'WEB' }), EXECUTION_MODE_WEB);
  assert.equal(normalizeExecutionMode(' cli '), EXECUTION_MODE_CLI);
});

test('cli 与 web 互斥，不能同时启用', () => {
  const cli = normalizeExecutionMode('cli');
  const web = normalizeExecutionMode('web');
  assert.equal(isCliEnabled(cli), true);
  assert.equal(isWorkerEnabled(cli), false);
  assert.equal(isCliEnabled(web), false);
  assert.equal(isWorkerEnabled(web), true);
});

test('非法执行路径模式显式失败', () => {
  assert.throws(() => normalizeExecutionMode('both'), /只能为 cli 或 web/);
  assert.throws(() => resolveExecutionMode({ BRIDGE_EXECUTION_MODE: 'worker' }), /只能为 cli 或 web/);
});

test('web 模式缺少 Java 地址或 API key 时 worker 拒绝启动', () => {
  assert.throws(
    () => workerConfigFromEnv({ BRIDGE_EXECUTION_MODE: 'web' }),
    /缺少 BRIDGE_JAVA_BASE_URL/,
  );
  assert.throws(
    () => workerConfigFromEnv({
      BRIDGE_EXECUTION_MODE: 'web',
      BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    }),
    /缺少 DSH_WORKER_API_KEY/,
  );
});

test('cli 模式下 worker 配置拒绝启动', () => {
  assert.throws(
    () => workerConfigFromEnv({ BRIDGE_EXECUTION_MODE: 'cli' }),
    /不是 web/,
  );
});
