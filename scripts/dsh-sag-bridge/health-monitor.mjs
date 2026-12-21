/**
 * 分册 06 T2：实例健康检查与故障切换触发。
 *
 * - 按间隔探测每个实例（默认 session/list，不创建业务 session）；
 * - 连续失败达到阈值才判定 unhealthy，连续成功达到阈值才恢复；
 * - 活跃实例 unhealthy 时触发一次故障切换回调（由调用方注入具体切换/重试策略）；
 * - 通过 alertSink 输出结构化告警，不包含带 bootstrap token 的 URL。
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeError(error) {
  if (!error) return '未知错误';
  const message = error?.message ?? String(error);
  return String(message).replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]')
    .replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

function emitAlert(alertSink, logger, level, event, fields = {}) {
  const alert = { at: new Date().toISOString(), level, event, ...fields };
  if (typeof alertSink === 'function') {
    try { alertSink(alert); } catch { /* 告警接收器失败不影响监控 */ }
  }
  const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info';
  try {
    if (typeof logger?.[method] === 'function') logger[method](JSON.stringify(alert));
  } catch { /* 日志失败不影响监控 */ }
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${timeoutMs}ms）`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class HotStandbyHealthMonitor {
  /**
   * @param {{
   *   pool: import('./instance-pool.mjs').DSHInstancePool,
   *   probe: (instance: object) => Promise<boolean>|boolean,
   *   intervalMs?: number, timeoutMs?: number,
   *   failureThreshold?: number, successThreshold?: number,
   *   onActiveUnhealthy?: (instance: object) => Promise<any>|any,
   *   alertSink?: (alert: object) => void,
   *   logger?: Pick<Console,'info'|'warn'|'error'>,
   * }} options
   */
  constructor({
    pool, probe, intervalMs = 10_000, timeoutMs = 3_000,
    failureThreshold = 2, successThreshold = 1,
    onActiveUnhealthy = null, alertSink = null, logger = console,
  }) {
    if (!pool) throw new Error('HotStandbyHealthMonitor 缺少实例池');
    if (typeof probe !== 'function') throw new Error('HotStandbyHealthMonitor 缺少 probe');
    if (!Number.isInteger(failureThreshold) || failureThreshold < 1) {
      throw new Error('failureThreshold 必须为正整数');
    }
    if (!Number.isInteger(successThreshold) || successThreshold < 1) {
      throw new Error('successThreshold 必须为正整数');
    }
    this.pool = pool;
    this.probe = probe;
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.failureThreshold = failureThreshold;
    this.successThreshold = successThreshold;
    this.onActiveUnhealthy = onActiveUnhealthy;
    this.alertSink = alertSink;
    this.logger = logger;
    this._states = new Map();
    this._running = false;
    this._timer = null;
    this._current = null;
    this._checking = false;
  }

  _ensure(instanceId) {
    if (!this._states.has(instanceId)) {
      this._states.set(instanceId, {
        healthy: true,
        hadFailure: false,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        lastCheckAt: null,
        lastError: null,
      });
    }
    return this._states.get(instanceId);
  }

  async _checkInstance(instance) {
    const state = this._ensure(instance.id);
    state.lastCheckAt = new Date().toISOString();
    let healthy;
    try {
      const value = await withTimeout(
        Promise.resolve().then(() => this.probe(instance)),
        this.timeoutMs,
        'health probe',
      );
      healthy = value === undefined ? true : Boolean(value);
      state.lastError = null;
    } catch (error) {
      healthy = false;
      state.lastError = safeError(error);
    }
    if (healthy) {
      state.consecutiveFailures = 0;
      state.consecutiveSuccesses += 1;
      if (!state.healthy && state.consecutiveSuccesses >= this.successThreshold) {
        state.healthy = true;
        if (state.hadFailure) {
          emitAlert(this.alertSink, this.logger, 'info', 'health.recovered', { instanceId: instance.id });
        }
        state.hadFailure = false;
      }
      return;
    }
    state.consecutiveSuccesses = 0;
    state.consecutiveFailures += 1;
    if (state.healthy && state.consecutiveFailures >= this.failureThreshold) {
      state.healthy = false;
      state.hadFailure = true;
      emitAlert(this.alertSink, this.logger, 'warn', 'health.unhealthy', {
        instanceId: instance.id,
        role: instance.role,
        consecutiveFailures: state.consecutiveFailures,
        detail: state.lastError,
      });
      if (instance.role === 'active' && typeof this.onActiveUnhealthy === 'function') {
        try {
          await this.onActiveUnhealthy({ ...instance });
        } catch (error) {
          emitAlert(this.alertSink, this.logger, 'warn', 'health.failover-callback-failed', {
            instanceId: instance.id, detail: safeError(error),
          });
        }
      }
    }
  }

  async checkOnce() {
    if (this._checking) return this.status();
    this._checking = true;
    try {
      const instances = this.pool.all();
      const known = new Set(instances.map((instance) => instance.id));
      for (const id of [...this._states.keys()]) {
        if (!known.has(id)) this._states.delete(id);
      }
      await Promise.all(instances.map((instance) => this._checkInstance(instance)));
      return this.status();
    } finally {
      this._checking = false;
    }
  }

  start() {
    if (this._running) return this;
    this._running = true;
    const tick = () => {
      if (!this._running) return;
      this._current = (async () => {
        try {
          await this.checkOnce();
        } catch (error) {
          emitAlert(this.alertSink, this.logger, 'warn', 'health.check-failed', {
            detail: safeError(error),
          });
        }
      })();
      this._current.finally(() => {
        if (this._running) this._timer = setTimeout(tick, this.intervalMs);
      });
    };
    tick();
    return this;
  }

  async stop() {
    this._running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    try { await this._current; } catch { /* ignore */ }
  }

  status() {
    return {
      running: this._running,
      instances: this.pool.all().map((instance) => {
        const state = this._ensure(instance.id);
        return {
          id: instance.id,
          role: instance.role,
          pairId: instance.pairId,
          healthy: state.healthy,
          consecutiveFailures: state.consecutiveFailures,
          consecutiveSuccesses: state.consecutiveSuccesses,
          lastCheckAt: state.lastCheckAt,
          lastError: state.lastError,
        };
      }),
    };
  }
}

/** 默认探针：通过已认证的 DSH Web 客户端调用 session/list（不会创建业务 session）。 */
export function createClientHealthProbe(clientFor) {
  if (typeof clientFor !== 'function') throw new Error('createClientHealthProbe 缺少 clientFor');
  return async (instance) => {
    const client = await clientFor(instance);
    if (!client || typeof client.listSessions !== 'function') {
      throw new Error('实例客户端不可用');
    }
    await client.listSessions();
    return true;
  };
}

/**
 * T2：活跃实例 unhealthy 后的故障切换重试策略。
 * 可重试失败按 attempts 重试；ALREADY_SWITCHING / PAIR_NOT_FOUND 直接返回不做无意义重试。
 */
export function createFailoverHandler({
  controller, attempts = 3, retryDelayMs = 500,
  alertSink = null, logger = console,
}) {
  if (!controller || typeof controller.requestFailover !== 'function') {
    throw new Error('createFailoverHandler 缺少 controller.requestFailover');
  }
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error('attempts 必须为正整数');
  return async (instance) => {
    let last = { ok: false, reason: 'NOT_ATTEMPTED' };
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        last = await controller.requestFailover(instance.pairId, { reason: 'health-check' });
      } catch (error) {
        last = { ok: false, reason: 'FAILOVER_ERROR', detail: safeError(error) };
      }
      if (last?.ok) return last;
      if (last?.reason === 'ALREADY_SWITCHING' || last?.reason === 'PAIR_NOT_FOUND') return last;
      if (attempt < attempts) await sleep(retryDelayMs);
    }
    emitAlert(alertSink, logger, 'error', 'failover.failed', {
      instanceId: instance.id,
      pairId: instance.pairId,
      attempts,
      lastReason: last?.reason ?? null,
    });
    return {
      ok: false,
      reason: 'FAILOVER_ATTEMPTS_EXHAUSTED',
      attempts,
      last,
    };
  };
}
