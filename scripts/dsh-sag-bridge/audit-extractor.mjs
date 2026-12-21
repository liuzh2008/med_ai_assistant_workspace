/**
 * DSHAuditExtractor（Node 侧）。
 *
 * 只从 Web follow/page 事件提取内部审计元数据：工具调用、SAG 检索次数/路径范围、
 * 工具与回合耗时、失败原因。不读取、不改写、不输出临床正文，也不生成审计附录。
 * 结果只回传 Java，由 Java 写入 AI_DIRECT_TASK.AuditJson。
 */

import { auditEvents } from './session-audit.mjs';

/**
 * 统计工具调用与结果配对耗时（只保留元数据，不保留 arguments/result 内容）。
 */
export function toolDurationsOf(events) {
  const list = Array.isArray(events) ? events : [];
  const calls = new Map();
  const durations = [];
  for (const event of list) {
    if (event?.type === 'tool/call') {
      const callId = event.data?.callId;
      if (callId === undefined || callId === null) continue;
      calls.set(callId, { callId, name: event.data?.name ?? '?', callTime: event.time });
      continue;
    }
    if (event?.type === 'tool/result') {
      const callId = event.data?.message?.toolCallId;
      const call = callId === undefined ? undefined : calls.get(callId);
      if (call === undefined) continue;
      durations.push({
        callId: call.callId,
        name: call.name,
        durationMs: Number.isFinite(call.callTime) && Number.isFinite(event.time)
          ? event.time - call.callTime : null,
        isError: event.data?.message?.isError === true || event.data?.error !== undefined,
      });
      calls.delete(callId);
    }
  }
  return durations;
}

/**
 * 回合耗时：取本轮最后一个 turn/start 到 turn/end。
 */
export function turnDurationOf(events) {
  const list = Array.isArray(events) ? events : [];
  let startTime;
  let endTime;
  for (const event of list) {
    if (event?.type === 'turn/start') startTime = event.time;
    if (event?.type === 'turn/end') endTime = event.time;
  }
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return null;
  return endTime - startTime;
}

/**
 * 提取内部审计元数据（只读）。
 *
 * @param {{
 *   events: object[],
 *   patientRoot: string,
 *   allowed: string[],
 *   required: Record<string, number>,
 *   durationMs?: number | null,
 *   sessionId?: string | null,
 *   source?: 'follow' | 'page' | string,
 * }} input
 * @returns {object}
 */
export function extractAudit({
  events, patientRoot, allowed, required, durationMs = null, sessionId = null, source = 'follow',
}) {
  const list = Array.isArray(events) ? events : [];
  const base = auditEvents(list, { patientRoot, allowed, required });
  const failedChecks = Object.entries(base.checks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
  return {
    ...base,
    sessionId,
    durationMs,
    source,
    turnDurationMs: turnDurationOf(list),
    toolDurations: toolDurationsOf(list),
    failedChecks,
  };
}
