/**
 * CLI / Web worker 执行路径二选一开关（分册 03 T0-4）。
 *
 * - cli：沿用 /generate → 每任务隔离 DSH CLI；worker 不启动。
 * - web：由 Node worker 领取 Java 任务并通过常驻 DSH Web session API 执行；
 *         /generate 明确拒绝，避免旧 CLI 调度器与新 worker 同时消费。
 *
 * 该开关只治理执行路径；任务来源（AI_DIRECT_TASK / PROMPTS）由分册 01 的
 * ai.direct-task.source-mode 单独治理。
 */

export const EXECUTION_MODE_CLI = 'cli';
export const EXECUTION_MODE_WEB = 'web';

export function normalizeExecutionMode(value) {
  const normalized = value === undefined || value === null || String(value).trim() === ''
    ? EXECUTION_MODE_CLI
    : String(value).trim().toLowerCase();
  if (normalized !== EXECUTION_MODE_CLI && normalized !== EXECUTION_MODE_WEB) {
    throw new Error(`执行路径模式只能为 cli 或 web，当前值: ${value}`);
  }
  return normalized;
}

export function resolveExecutionMode(env = process.env) {
  return normalizeExecutionMode(env.BRIDGE_EXECUTION_MODE);
}

export function isCliEnabled(mode) {
  return mode === EXECUTION_MODE_CLI;
}

export function isWorkerEnabled(mode) {
  return mode === EXECUTION_MODE_WEB;
}
