/**
 * DSHResultStreamer（Node 侧）。
 *
 * 只负责跟进 session/follow 事件、收集最终正文和错误；不写数据库，不改写正文，
 * 不把审计附录拼进正文。SAG 工具审计由 DSHAuditExtractor 独立提取。
 */

/**
 * 从 DSH message.content 中提取纯文本（与发布版 DSH 的 v2 内容块一致）。
 */
export function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (typeof block === 'string') return block;
      if (block?.type === 'text' && typeof block.text === 'string') return block.text;
      return '';
    })
    .join('');
}

export class ResultStreamer {
  constructor({ onEvent } = {}) {
    this.events = [];
    this.finalContent = null;
    this.turnEnd = null;
    this.error = null;
    this.closed = false;
    this._onEvent = typeof onEvent === 'function' ? onEvent : null;
    this._watchers = new Set();
  }

  _notify() {
    for (const watcher of [...this._watchers]) watcher();
  }

  add(event) {
    if (!event || typeof event !== 'object') return;
    this.events.push(event);
    if (event.type === 'turn/end') {
      this.turnEnd = event;
    } else if (event.type === 'assistant/message' && event.data?.interrupted !== true) {
      const text = textOfContent(event.data?.message?.content);
      if (text) this.finalContent = text;
    }
    if (this._onEvent) {
      try {
        this._onEvent(event);
      } catch {
        // 下游观察者失败不影响会话事件收集
      }
    }
    this._notify();
  }

  addError(error) {
    this.error = error instanceof Error ? error : new Error(String(error));
    this._notify();
  }

  close() {
    this.closed = true;
    this._notify();
  }

  /**
   * 等待本轮 turn/end；超时或中止时 reject（调用方负责 session/cancel）。
   */
  waitForTurnEnd({ timeoutMs = 900_000, signal } = {}) {
    return new Promise((resolve, reject) => {
      let timer;
      const finish = (error, value) => {
        if (timer) clearTimeout(timer);
        this._watchers.delete(check);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve(value);
      };
      const onAbort = () => finish(new Error('DSH session 已取消'));
      const check = () => {
        if (this.turnEnd !== null) return finish(undefined, this.turnEnd);
        if (this.error !== null) return finish(this.error);
        if (this.closed) return finish(new Error('session/follow 在 turn/end 前关闭'));
        return undefined;
      };
      if (signal?.aborted) {
        finish(new Error('DSH session 已取消'));
        return;
      }
      this._watchers.add(check);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        const timeout = new Error(`等待 DSH turn/end 超时（${timeoutMs} ms）`);
        timeout.code = 'DSH_TIMEOUT';
        finish(timeout);
      }, timeoutMs);
      check();
    });
  }
}
