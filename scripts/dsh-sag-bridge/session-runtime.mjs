/**
 * DSHSessionRuntime（Node 侧）。
 *
 * 在常驻 DSH Web 实例上执行一次任务：
 *   session/create（不传 sessionId）→ 打开 session/follow → session/prompt
 *   → 等待 turn/end → 提取正文与内部审计 → 关闭 follow。
 * 超时/中止时调用 session/cancel。每个任务使用新 session，不复用跨轮上下文。
 */

import { extractAudit } from './audit-extractor.mjs';
import { ResultStreamer } from './result-streamer.mjs';

export const DEFAULT_ROUTE = 'sag-wiki/dsh';

function safeError(error) {
  if (!error) return '未知错误';
  const message = error.message ?? String(error);
  return message.replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

export class DshSessionRuntime {
  /**
   * @param {{client: import('./dsh-web-client.mjs').DshWebClient, timeoutMs?: number,
   *   route?: string, usePageForAudit?: boolean}} options
   */
  constructor({ client, timeoutMs = 900_000, route = DEFAULT_ROUTE, usePageForAudit = true }) {
    if (!client) throw new Error('DSHSessionRuntime 缺少 DSH Web 客户端');
    this.client = client;
    this.timeoutMs = timeoutMs;
    this.route = route || DEFAULT_ROUTE;
    this.usePageForAudit = usePageForAudit;
  }

  /**
   * 优先用 session/page 读取已持久化事件做审计；page 不支持/不完整时退回 follow 事件。
   * 审计只取元数据，不接触临床正文。
   */
  async _auditEvents(streamer, sessionId) {
    let events = streamer.events;
    let source = 'follow';
    if (this.usePageForAudit && typeof this.client.page === 'function') {
      const lastSeq = events.reduce((max, event) => (
        Number.isFinite(event?.seq) && event.seq > max ? event.seq : max
      ), -1);
      if (lastSeq >= 0) {
        try {
          const page = await this.client.page({
            sessionId, throughSeq: lastSeq, maxMessages: 500,
          });
          if (page && page.hasMore !== true && Array.isArray(page.records)) {
            const pageEvents = page.records
              .filter((record) => record?.type === 'event' && record.event !== undefined)
              .map((record) => record.event);
            if (pageEvents.length > 0) {
              events = pageEvents;
              source = 'page';
            }
          }
        } catch {
          // page 不可用时保留 follow 审计，不让任务因此失败
        }
      }
    }
    return { events, source };
  }

  /**
   * @param {{
   *   prompt: string, cwd?: string, allowed: string[], required: Record<string, number>,
   *   patientRoot: string, signal?: AbortSignal, onEvent?: (event: object) => void,
   * }} input
   */
  async execute({ prompt, cwd, allowed, required, patientRoot, signal, onEvent }) {
    if (!prompt || !String(prompt).trim()) throw new Error('缺少 DSH prompt');
    if (!patientRoot) throw new Error('缺少患者根目录');
    const startedAt = Date.now();
    const created = await this.client.createSession({ cwd });
    const sessionId = created?.sessionId;
    if (!sessionId) throw new Error('session/create 未返回 sessionId');

    let follow;
    let streamer;
    let cancelled = false;
    const failWith = (message, cause) => {
      const error = new Error(message);
      if (cause) error.cause = cause;
      error.sessionId = sessionId;
      if (streamer) {
        error.audit = extractAudit({
          events: streamer.events,
          patientRoot,
          allowed,
          required,
          durationMs: Date.now() - startedAt,
          sessionId,
        });
      }
      error.cancelled = cancelled;
      return error;
    };
    const cancelBestEffort = async () => {
      try {
        cancelled = true;
        await this.client.cancel(sessionId);
      } catch {
        // 取消失败不覆盖原始错误；租约/超时仍由 Java 控制面兜底
      }
    };

    try {
      try {
        follow = await this.client.openFollow(sessionId);
      } catch (error) {
        throw failWith(`打开 session/follow 失败: ${safeError(error)}`, error);
      }
      streamer = new ResultStreamer({ onEvent });
      let seen = 0;
      const pump = () => {
        while (seen < follow.events.length) {
          streamer.add(follow.events[seen]);
          seen += 1;
        }
        if (follow.error !== undefined) streamer.addError(follow.error);
        else if (follow.closed) streamer.close();
      };
      follow.onEvent(pump);
      pump();

      try {
        await this.client.prompt({ sessionId, text: prompt });
      } catch (error) {
        await cancelBestEffort();
        throw failWith(`session/prompt 失败: ${safeError(error)}`, error);
      }

      let turnEnd;
      try {
        turnEnd = await streamer.waitForTurnEnd({ timeoutMs: this.timeoutMs, signal });
      } catch (error) {
        await cancelBestEffort();
        if (error?.code === 'DSH_TIMEOUT') {
          throw failWith(`DSH 执行超时（${Math.round(this.timeoutMs / 1000)}s）`, error);
        }
        throw failWith(`DSH session 等待失败: ${safeError(error)}`, error);
      }

      const reason = turnEnd?.data?.reason;
      const reasonKind = reason?.kind ?? null;
      if (reasonKind !== null && reasonKind !== 'completed') {
        const detail = reason?.error?.message ? `：${String(reason.error.message).slice(0, 200)}` : '';
        throw failWith(`DSH 回合未正常完成: ${reasonKind}${detail}`);
      }
      const content = streamer.finalContent;
      if (!content || !content.trim()) {
        throw failWith('DSH 最终回复为空');
      }
      const durationMs = Date.now() - startedAt;
      const auditSource = await this._auditEvents(streamer, sessionId);
      const audit = extractAudit({
        events: auditSource.events,
        patientRoot,
        allowed,
        required,
        durationMs,
        sessionId,
        source: auditSource.source,
      });
      return {
        content,
        route: this.route,
        sessionId,
        audit,
        durationMs,
        turnEndReason: reasonKind,
      };
    } finally {
      try { follow?.close(); } catch { /* ignore */ }
    }
  }
}
