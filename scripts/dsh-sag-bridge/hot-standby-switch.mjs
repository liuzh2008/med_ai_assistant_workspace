/**
 * 分册 06：热备切换编排（只做编排/验收，不重复实现复制/恢复原语）。
 *
 * 计划切换：健康检查 B → drain A（不再领取新任务）→ 等待 A 当前 turn 完成并静默
 *   → 调用 03 的 SessionHandoff 原语把 A 的当前/最近 session 交给 B → B 恢复
 *   → 原子换角（A standby / B active）→ 停止 A → 可选补新热备 C。
 * 故障切换：A 不可用时 B 接管；无法确认 A 静默时不等待、不复制，B 以新 session 接管，
 *   旧 session 留作审计；B 健康检查失败时保留 A active，不提前停止可用实例。
 *
 * 本模块不启动 DSH 进程（进程启动/停止由 processes 适配器负责），也不决定任务调度；
 * 它只维护角色切换所需的 drain/静默/交接/回退状态机与审计记录。
 */

import { handoffSession, HANDOFF_FAILURES } from './session-handoff.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeError(error) {
  if (!error) return '未知错误';
  const message = error?.message ?? String(error);
  return message.replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

export const SWITCH_FAILURES = {
  INVALID_INPUT: 'INVALID_INPUT',
  PAIR_NOT_FOUND: 'PAIR_NOT_FOUND',
  ALREADY_SWITCHING: 'ALREADY_SWITCHING',
  TARGET_UNHEALTHY: 'TARGET_UNHEALTHY',
  DRAIN_TIMEOUT: 'DRAIN_TIMEOUT',
  STATE_PERSIST_FAILED: 'STATE_PERSIST_FAILED',
  UNEXPECTED_ERROR: 'UNEXPECTED_ERROR',
};

export class HotStandbySwitchController {
  /**
   * @param {{
   *   pool: import('./instance-pool.mjs').DSHInstancePool,
   *   clientFor?: (instance: object) => Promise<any>|any,
   *   taskTracker?: {waitForIdle?: Function, inFlightCount?: Function},
   *   processes?: {stop?: Function, isRunning?: Function},
   *   provider?: string|null, model?: string|null,
   *   handoff?: Function,
   *   healthCheck?: (instance: object) => Promise<boolean>,
   *   quietMs?: number, quietTimeoutMs?: number, quietPollMs?: number,
   *   drainTimeoutMs?: number, handoffTimeoutMs?: number,
   *   switchTaskThreshold?: number,
   *   createStandby?: (pairId: string, previous: object) => Promise<object|null>,
   *   onPoolChanged?: (instances: object[]) => Promise<void>|void,
   *   refillRetryMs?: number,
   *   logger?: Pick<Console,'info'|'warn'|'error'>, alertSink?: (alert: object) => void,
   *   now?: () => number,
   * }} options
   */
  constructor({
    pool, clientFor = null, taskTracker = null, processes = null,
    provider = null, model = null, handoff = handoffSession, healthCheck = null,
    quietMs = 300, quietTimeoutMs = 15_000, quietPollMs = 50,
    drainTimeoutMs = 60_000, handoffTimeoutMs = 15_000,
    switchTaskThreshold = 0, createStandby = null, onPoolChanged = null,
    refillRetryMs = 30_000,
    logger = console, alertSink = null, now = () => Date.now(),
  }) {
    if (!pool) throw new Error('HotStandbySwitchController 缺少实例池');
    if (typeof handoff !== 'function') throw new Error('HotStandbySwitchController 缺少 handoff 原语');
    this.pool = pool;
    this.clientFor = clientFor;
    this.taskTracker = taskTracker;
    this.processes = processes;
    this.provider = provider;
    this.model = model;
    this.handoff = handoff;
    this.healthCheck = healthCheck;
    this.quietMs = quietMs;
    this.quietTimeoutMs = quietTimeoutMs;
    this.quietPollMs = quietPollMs;
    this.drainTimeoutMs = drainTimeoutMs;
    this.handoffTimeoutMs = handoffTimeoutMs;
    this.switchTaskThreshold = switchTaskThreshold;
    this.createStandby = createStandby;
    this.onPoolChanged = onPoolChanged;
    this.refillRetryMs = Math.max(0, Number(refillRetryMs) || 0);
    this.logger = logger;
    this.alertSink = alertSink;
    this.now = now;
    this._draining = new Set();
    this._switching = new Set();
    this._refilling = new Set();
    this._refillPending = new Map();
    this._taskCounts = new Map();
    this._pending = new Set();
    this._history = [];
  }

  _pair(pairId) {
    const pair = this.pool.pairs().find((entry) => entry.pairId === pairId);
    if (!pair) return null;
    const active = this.pool.get(pair.active);
    const standby = this.pool.get(pair.standby);
    if (!active || !standby) return null;
    return { pairId, active, standby };
  }

  _alert(level, event, fields = {}) {
    const alert = { at: new Date(this.now()).toISOString(), level, event, ...fields };
    if (typeof this.alertSink === 'function') {
      try { this.alertSink(alert); } catch { /* 告警接收器失败不影响切换 */ }
    }
    const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info';
    try {
      if (typeof this.logger?.[method] === 'function') this.logger[method](JSON.stringify(alert));
    } catch { /* 日志失败不影响切换 */ }
  }

  _record(entry) {
    const record = { at: new Date(this.now()).toISOString(), ...entry };
    this._history.push(record);
    if (this._history.length > 100) this._history.shift();
    return record;
  }

  /** 该实例当前是否可领取新任务（角色为 active、未被 drain、所在 pair 未在切换）。 */
  isAccepting(instanceId) {
    const instance = this.pool.get(instanceId);
    if (!instance) return false;
    if (this._switching.has(instance.pairId)) return false;
    return instance.role === 'active' && !this._draining.has(instanceId);
  }

  beginDrain(instanceId) {
    this._draining.add(instanceId);
  }

  endDrain(instanceId) {
    this._draining.delete(instanceId);
  }

  /**
   * 计划切换（维护/升级/阈值）。
   * @returns {Promise<object>} 成功 ok=true；失败 ok=false + reason，且保留当前 active。
   */
  requestSwitch(pairId, { reason = 'manual', sessionId = null } = {}) {
    if (this._switching.has(pairId) || this._refilling.has(pairId)) {
      return Promise.resolve({
        ok: false, pairId, trigger: reason, reason: SWITCH_FAILURES.ALREADY_SWITCHING,
      });
    }
    if (!this._pair(pairId)) {
      return Promise.resolve({
        ok: false, pairId, trigger: reason, reason: SWITCH_FAILURES.PAIR_NOT_FOUND,
      });
    }
    return this._track(this._run({ pairId, kind: 'planned', reason, sessionId }));
  }

  /**
   * 故障切换：不等待 A 的在途任务；无法确认 A 静默时 B 新建 session 接管。
   */
  requestFailover(pairId, { reason = 'health-check', sessionId = null } = {}) {
    if (this._switching.has(pairId) || this._refilling.has(pairId)) {
      return Promise.resolve({
        ok: false, pairId, trigger: reason, reason: SWITCH_FAILURES.ALREADY_SWITCHING,
      });
    }
    if (!this._pair(pairId)) {
      return Promise.resolve({
        ok: false, pairId, trigger: reason, reason: SWITCH_FAILURES.PAIR_NOT_FOUND,
      });
    }
    return this._track(this._run({ pairId, kind: 'failover', reason, sessionId }));
  }

  _track(promise) {
    if (!promise || typeof promise.then !== 'function') return promise;
    this._pending.add(promise);
    const cleanup = () => this._pending.delete(promise);
    promise.then(cleanup, cleanup);
    return promise;
  }

  async _notifyPoolChanged() {
    if (typeof this.onPoolChanged !== 'function') return { ok: true };
    try {
      await this.onPoolChanged(this.pool.all());
      return { ok: true };
    } catch (error) {
      this._alert('error', 'switch.state-persist-failed', { error: safeError(error) });
      return { ok: false, error: safeError(error) };
    }
  }

  _markRefillPending(pairId, standby, reason) {
    const previous = this._refillPending.get(pairId);
    const attempts = (previous?.attempts ?? 0) + 1;
    const delay = this.refillRetryMs <= 0
      ? 0
      : Math.min(30 * 60_000, this.refillRetryMs * (2 ** Math.min(attempts - 1, 6)));
    const nextAttemptAt = this.now() + delay;
    this._refillPending.set(pairId, {
      pairId,
      standbyId: standby.id,
      attempts,
      lastReason: reason,
      nextAttemptAt,
    });
    this._alert('warn', 'switch.refill-pending', {
      pairId, standbyId: standby.id, attempts, nextAttemptAt,
    });
  }

  async _attemptRefill(pairId, state) {
    const pair = this._pair(pairId);
    if (!pair) {
      this._refillPending.delete(pairId);
      return { ok: false, reason: 'PAIR_NOT_FOUND' };
    }
    if (pair.standby.id !== state.standbyId) {
      this._refillPending.delete(pairId);
      return { ok: false, reason: 'STANDBY_CHANGED' };
    }
    if (typeof this.createStandby !== 'function') {
      this._refillPending.delete(pairId);
      return { ok: false, reason: 'NOT_CONFIGURED' };
    }
    this._refilling.add(pairId);
    try {
      if (typeof this.processes?.stop === 'function') {
        let running = null;
        if (typeof this.processes.isRunning === 'function') {
          try { running = await this.processes.isRunning(pair.standby.id); } catch { running = null; }
        }
        if (running !== false) {
          try {
            await this.processes.stop({ ...pair.standby });
          } catch (error) {
            this._markRefillPending(pairId, pair.standby, safeError(error));
            return { ok: false, reason: 'STOP_FAILED', error: safeError(error) };
          }
          if (typeof this.processes.isRunning === 'function') {
            let after = null;
            try { after = await this.processes.isRunning(pair.standby.id); } catch { after = null; }
            if (after !== false) {
              this._markRefillPending(pairId, pair.standby, '旧 standby 未确认停止');
              return { ok: false, reason: 'STOP_FAILED' };
            }
          }
        }
      }
      let next;
      try {
        next = await this.createStandby(pairId, { ...pair.standby });
      } catch (error) {
        this._markRefillPending(pairId, pair.standby, safeError(error));
        return { ok: false, reason: 'CREATE_FAILED', error: safeError(error) };
      }
      if (!next) {
        this._markRefillPending(pairId, pair.standby, 'createStandby 返回空');
        return { ok: false, reason: 'CREATE_FAILED' };
      }
      this.pool.replaceInstance(pair.standby.id, next);
      const stateResult = await this._notifyPoolChanged();
      if (!stateResult.ok) {
        this._alert('warn', 'switch.state-after-refill-failed', { pairId, error: stateResult.error });
      }
      this._refillPending.delete(pairId);
      this._alert('info', 'switch.refill-recovered', { pairId, standbyId: next.id });
      return { ok: true, pairId, standbyId: next.id };
    } finally {
      this._refilling.delete(pairId);
    }
  }

  async retryPendingRefills() {
    if (this._refillPending.size === 0) return { retried: 0, succeeded: 0, results: [] };
    const results = [];
    for (const [pairId, state] of [...this._refillPending]) {
      if (this._switching.has(pairId) || this._refilling.has(pairId)) continue;
      if (this.now() < state.nextAttemptAt) continue;
      const result = await this._attemptRefill(pairId, state);
      results.push({ pairId, ...result });
    }
    return {
      retried: results.length,
      succeeded: results.filter((item) => item.ok).length,
      results,
    };
  }

  /**
   * 任务完成计数：达到阈值时触发计划切换（T3 / 方案“连续任务数达到阈值”）。
   * 只有在阈值 > 0 时生效；standby 不计数。
   */
  noteTaskCompleted(instanceId, { success = true } = {}) {
    if (!success || !(this.switchTaskThreshold > 0)) return null;
    const instance = this.pool.get(instanceId);
    if (!instance || instance.role !== 'active') return null;
    const count = (this._taskCounts.get(instance.pairId) ?? 0) + 1;
    this._taskCounts.set(instance.pairId, count);
    if (count < this.switchTaskThreshold) return null;
    return this.requestSwitch(instance.pairId, { reason: 'task-threshold' });
  }

  async whenIdle() {
    await Promise.allSettled([...this._pending]);
  }

  async _checkTarget(instance) {
    if (typeof this.healthCheck === 'function') {
      try {
        const healthy = await this.healthCheck(instance);
        return { ok: healthy === undefined ? true : Boolean(healthy), checked: true };
      } catch (error) {
        return { ok: false, checked: true, error: safeError(error) };
      }
    }
    if (typeof this.clientFor === 'function') {
      try {
        const client = await this.clientFor(instance);
        if (!client || typeof client.listSessions !== 'function') {
          return { ok: false, checked: true, error: '目标实例客户端不可用' };
        }
        await client.listSessions();
        return { ok: true, checked: true };
      } catch (error) {
        return { ok: false, checked: true, error: safeError(error) };
      }
    }
    return { ok: true, checked: false };
  }

  async _waitForIdle(instanceId) {
    if (typeof this.taskTracker?.waitForIdle !== 'function') return true;
    try {
      return await this.taskTracker.waitForIdle(instanceId, { timeoutMs: this.drainTimeoutMs });
    } catch {
      return false;
    }
  }

  async _sourceSafe(active) {
    let running = null;
    try {
      if (typeof this.processes?.isRunning === 'function') running = await this.processes.isRunning(active.id);
    } catch { running = null; }
    // 故障切换只有确认 A 进程已停止时才复制旧 session；
    // 进程仍在运行或无法确认状态时保守回退新 session，避免 A 在复制后继续写入造成双写。
    return running === false;
  }

  async _handoffOnce(active, standby, sessionId) {
    if (!active.home || !standby.home) {
      return { ok: false, reason: HANDOFF_FAILURES.INVALID_INPUT, detail: 'A/B 缺少独立 DSH_HOME' };
    }
    if (typeof this.clientFor !== 'function') {
      return { ok: false, reason: HANDOFF_FAILURES.INVALID_INPUT, detail: '缺少 B 的 Web 客户端' };
    }
    let client;
    try {
      client = await this.clientFor(standby);
    } catch (error) {
      return { ok: false, reason: HANDOFF_FAILURES.NOT_LISTED, detail: safeError(error) };
    }
    if (!client) {
      return { ok: false, reason: HANDOFF_FAILURES.NOT_LISTED, detail: 'B 的 Web 客户端不可用' };
    }
    try {
      return await this.handoff({
        sourceHome: active.home,
        targetHome: standby.home,
        sessionId,
        targetClient: client,
        provider: this.provider ?? undefined,
        model: this.model ?? undefined,
        restore: Boolean(this.provider && this.model),
        quietMs: this.quietMs,
        timeoutMs: this.handoffTimeoutMs,
        pollIntervalMs: 50,
      });
    } catch (error) {
      return { ok: false, reason: 'HANDOFF_ERROR', detail: safeError(error) };
    }
  }

  async _handoffWithQuietRetry(active, standby, sessionId) {
    const deadline = this.now() + this.quietTimeoutMs;
    let result = await this._handoffOnce(active, standby, sessionId);
    while (!result?.ok
      && result?.reason === HANDOFF_FAILURES.SOURCE_NOT_QUIET
      && this.now() < deadline) {
      await sleep(this.quietPollMs);
      result = await this._handoffOnce(active, standby, sessionId);
    }
    return result;
  }

  _abort({ pairId, kind, reason, failureReason, startedAt, ...extra }) {
    const durationMs = Math.max(0, this.now() - startedAt);
    this._record({ pairId, kind, reason, ok: false, failureReason, durationMs, ...extra });
    this._alert('warn', 'switch.failed', { pairId, kind, reason, failureReason });
    return {
      ok: false, pairId, kind, trigger: reason, reason: failureReason, durationMs, ...extra,
    };
  }

  async _run({ pairId, kind, reason, sessionId }) {
    if (this._switching.has(pairId)) {
      return {
        ok: false, pairId, kind, trigger: reason, reason: SWITCH_FAILURES.ALREADY_SWITCHING,
      };
    }
    this._switching.add(pairId);
    const startedAt = this.now();
    const pair = this._pair(pairId);
    let drainedId = null;
    const clearDrain = () => {
      if (drainedId !== null) {
        this._draining.delete(drainedId);
        drainedId = null;
      }
    };
    try {
      if (!pair) {
        return this._abort({
          pairId, kind, reason, failureReason: SWITCH_FAILURES.PAIR_NOT_FOUND, startedAt,
        });
      }
      const { active, standby } = pair;
      this._taskCounts.set(pairId, 0);
      const timings = {};
      const mark = (key, startedAt) => {
        timings[`${key}Ms`] = Math.max(0, this.now() - startedAt);
      };

      // 1. 目标健康检查（先检查 B，避免为不可用目标 drain A）
      const targetStarted = this.now();
      const target = await this._checkTarget(standby);
      mark('targetHealth', targetStarted);
      if (!target.ok) {
        return this._abort({
          pairId, kind, reason, failureReason: SWITCH_FAILURES.TARGET_UNHEALTHY, startedAt,
          healthChecked: target.checked, activePreserved: true,
        });
      }

      // 2. drain A：不再领取新任务
      this._draining.add(active.id);
      drainedId = active.id;

      // 3. 计划切换等待 turn 完成；故障切换不等待
      const drainStarted = this.now();
      if (kind === 'planned') {
        const idle = await this._waitForIdle(active.id);
        if (!idle) {
          clearDrain();
          return this._abort({
            pairId, kind, reason, failureReason: SWITCH_FAILURES.DRAIN_TIMEOUT, startedAt,
            activePreserved: true, timings,
          });
        }
      }
      mark('drain', drainStarted);

      // 4. 交接旧 session 或回退新 session
      const handoffStarted = this.now();
      let handoffResult = null;
      let mode = 'new-session';
      if (kind === 'planned') {
        handoffResult = await this._handoffWithQuietRetry(active, standby, sessionId);
      } else if (await this._sourceSafe(active)) {
        handoffResult = await this._handoffOnce(active, standby, sessionId);
      } else {
        handoffResult = {
          ok: false,
          reason: HANDOFF_FAILURES.SOURCE_NOT_QUIET,
          detail: '无法确认 A 静默，回退新 session',
        };
      }
      if (handoffResult?.ok) mode = 'handoff';
      mark('handoff', handoffStarted);
      if (!handoffResult?.ok) {
        this._alert('warn', 'switch.fallback', {
          pairId, kind, reason: handoffResult?.reason ?? 'UNKNOWN', mode: 'new-session',
        });
      }

      // 5. 交接后再次确认 B 健康；不健康则保留 A active
      const afterCheckStarted = this.now();
      const afterHandoff = await this._checkTarget(standby);
      mark('afterHandoffHealth', afterCheckStarted);
      if (!afterHandoff.ok) {
        clearDrain();
        return this._abort({
          pairId, kind, reason, failureReason: SWITCH_FAILURES.TARGET_UNHEALTHY, startedAt,
          healthChecked: afterHandoff.checked, activePreserved: true, handoff: handoffResult,
        });
      }

      // 6. 原子换角：同一对不出现两个 active
      const roles = this.pool.swapRoles(pairId);
      const stateAtSwap = await this._notifyPoolChanged();
      if (!stateAtSwap.ok) {
        // 状态持久化失败时先不停止旧 active，回退角色，避免重启后角色错乱。
        try { this.pool.swapRoles(pairId); } catch { /* ignore */ }
        clearDrain();
        return this._abort({
          pairId, kind, reason, failureReason: SWITCH_FAILURES.STATE_PERSIST_FAILED, startedAt,
          activePreserved: true, handoff: handoffResult, timings, stateError: stateAtSwap.error,
        });
      }
      clearDrain();

      // 7. 停止旧 active（不提前停，避免停掉可用实例）
      const stopStarted = this.now();
      let stop = 'not-configured';
      if (typeof this.processes?.stop === 'function') {
        try {
          await this.processes.stop({ ...active });
          stop = 'stopped';
        } catch (error) {
          stop = 'failed';
          this._alert('warn', 'switch.stop-failed', { pairId, error: safeError(error) });
        }
      }
      mark('stop', stopStarted);

      // 8. 补新空热备 C（可选；进程启动由调用方注入）
      const refillStarted = this.now();
      let refill = 'not-configured';
      if (typeof this.createStandby === 'function') {
        try {
          const next = await this.createStandby(pairId, { ...active });
          if (!next) {
            refill = 'skipped';
          } else {
            this.pool.replaceInstance(active.id, next);
            refill = 'started';
            const stateAfterRefill = await this._notifyPoolChanged();
            if (!stateAfterRefill.ok) {
              this._alert('warn', 'switch.state-after-refill-failed', { pairId, error: stateAfterRefill.error });
            }
          }
        } catch (error) {
          refill = 'failed';
          this._alert('warn', 'switch.refill-failed', { pairId, error: safeError(error) });
          this._markRefillPending(pairId, active, safeError(error));
        }
      }
      mark('refill', refillStarted);

      const authoritative = mode === 'handoff' ? 'target' : 'target-new-session';
      const result = {
        ok: true,
        pairId,
        kind,
        reason,
        mode,
        sessionId: handoffResult?.sessionId ?? sessionId,
        handoff: handoffResult,
        authoritative,
        healthChecked: target.checked,
        roles,
        stop,
        refill,
        timings,
        durationMs: Math.max(0, this.now() - startedAt),
      };
      this._record({
        pairId, kind, reason, ok: true, mode, authoritative,
        stop, refill, timings, durationMs: result.durationMs,
      });
      this._alert('info', 'switch.completed', {
        pairId, kind, reason, mode, stop, refill, durationMs: result.durationMs,
      });
      return result;
    } catch (error) {
      clearDrain();
      return this._abort({
        pairId, kind, reason, failureReason: SWITCH_FAILURES.UNEXPECTED_ERROR,
        startedAt, error: safeError(error),
      });
    } finally {
      this._switching.delete(pairId);
    }
  }

  status() {
    return {
      pairs: this.pool.pairs().map((pair) => ({
        pairId: pair.pairId,
        active: pair.active,
        standby: pair.standby,
        accepting: this.isAccepting(pair.active),
        draining: this._draining.has(pair.active),
        switching: this._switching.has(pair.pairId),
        refillPending: this._refillPending.has(pair.pairId),
        taskCount: this._taskCounts.get(pair.pairId) ?? 0,
      })),
      switching: [...this._switching],
      draining: [...this._draining],
      refillPending: [...this._refillPending.values()],
      history: this._history.slice(-20),
      lastSwitch: this._history.at(-1) ?? null,
    };
  }
}

export { HotStandbySwitchController as SwitchController };
