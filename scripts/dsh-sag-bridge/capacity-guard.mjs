/**
 * 分册 06 T3：内存/磁盘容量守卫与压力触发。
 *
 * 监控 worker 进程内存、磁盘剩余空间、可选实例内存；超过阈值时输出结构化告警，
 * 并可回调 onPressure（例如触发计划切换/限流）。采样函数与阈值均可注入，便于测试。
 */

import fs from 'node:fs';
import process from 'node:process';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeError(error) {
  if (!error) return '未知错误';
  const message = error?.message ?? String(error);
  return String(message).replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

export const DEFAULT_CAPACITY_THRESHOLDS = {
  workerMemoryBytes: 2 * 1024 * 1024 * 1024,
  diskFreeBytes: 2 * 1024 * 1024 * 1024,
  instanceMemoryBytes: null,
};

/** 采集一次资源快照（内存/磁盘；可选按实例 rss）。 */
export function sampleResources({
  memoryUsage = process.memoryUsage,
  statfs = fs.statfsSync,
  diskPath = process.cwd(),
  instanceMemoryBytes = null,
} = {}) {
  const memory = memoryUsage() ?? {};
  const stats = statfs(diskPath);
  const blockSize = Number(stats?.bsize ?? 0);
  const blocks = Number(stats?.blocks ?? 0);
  const availableBlocks = Number(stats?.bavail ?? stats?.bfree ?? 0);
  const diskFreeBytes = availableBlocks * blockSize;
  const diskTotalBytes = blocks * blockSize;
  return {
    workerMemoryBytes: Number(memory.rss ?? 0),
    heapUsedBytes: Number(memory.heapUsed ?? 0),
    diskPath,
    diskFreeBytes,
    diskTotalBytes,
    diskFreeRatio: diskTotalBytes > 0 ? diskFreeBytes / diskTotalBytes : null,
    instanceMemoryBytes: instanceMemoryBytes ?? null,
  };
}

export class CapacityGuard {
  /**
   * @param {{
   *   sample?: () => object|Promise<object>,
   *   thresholds?: {workerMemoryBytes?: number|null, diskFreeBytes?: number|null,
   *     instanceMemoryBytes?: number|null},
   *   intervalMs?: number, pressureCooldownMs?: number,
   *   onPressure?: (violations: object[]) => void,
   *   alertSink?: (alert: object) => void,
   *   logger?: Pick<Console,'info'|'warn'|'error'>,
   *   now?: () => number,
   * }} options
   */
  constructor({
    sample = null, thresholds = {}, intervalMs = 30_000, pressureCooldownMs = 60_000,
    onPressure = null, alertSink = null, logger = console, now = () => Date.now(),
  } = {}) {
    this.sample = typeof sample === 'function'
      ? sample
      : (() => sampleResources({ diskPath: process.cwd() }));
    this.thresholds = { ...DEFAULT_CAPACITY_THRESHOLDS, ...thresholds };
    this.intervalMs = intervalMs;
    this.pressureCooldownMs = pressureCooldownMs;
    this.onPressure = onPressure;
    this.alertSink = alertSink;
    this.logger = logger;
    this.now = now;
    this._running = false;
    this._timer = null;
    this._current = null;
    this._lastResult = null;
    this._lastAlertSignature = null;
    this._lastPressureSignature = null;
    this._lastPressureAt = 0;
  }

  _emit(level, event, fields = {}) {
    const alert = { at: new Date(this.now()).toISOString(), level, event, ...fields };
    if (typeof this.alertSink === 'function') {
      try { this.alertSink(alert); } catch { /* ignore */ }
    }
    const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info';
    try {
      if (typeof this.logger?.[method] === 'function') this.logger[method](JSON.stringify(alert));
    } catch { /* ignore */ }
  }

  _evaluate(sample) {
    const violations = [];
    const thresholds = this.thresholds;
    if (thresholds.workerMemoryBytes > 0
      && sample.workerMemoryBytes > thresholds.workerMemoryBytes) {
      violations.push({
        kind: 'worker-memory',
        actual: sample.workerMemoryBytes,
        threshold: thresholds.workerMemoryBytes,
      });
    }
    if (thresholds.diskFreeBytes > 0
      && sample.diskFreeBytes !== null && sample.diskFreeBytes !== undefined
      && sample.diskFreeBytes < thresholds.diskFreeBytes) {
      violations.push({
        kind: 'disk-free',
        actual: sample.diskFreeBytes,
        threshold: thresholds.diskFreeBytes,
      });
    }
    if (thresholds.instanceMemoryBytes > 0
      && sample.instanceMemoryBytes && typeof sample.instanceMemoryBytes === 'object') {
      for (const [instanceId, bytes] of Object.entries(sample.instanceMemoryBytes)) {
        if (Number(bytes) > thresholds.instanceMemoryBytes) {
          violations.push({
            kind: 'instance-memory',
            instanceId,
            actual: Number(bytes),
            threshold: thresholds.instanceMemoryBytes,
          });
        }
      }
    }
    return violations;
  }

  async checkOnce() {
    const at = new Date(this.now()).toISOString();
    let result;
    try {
      const sample = await this.sample();
      const violations = this._evaluate(sample);
      result = { ok: violations.length === 0, at, sample, violations };
    } catch (error) {
      result = {
        ok: false,
        at,
        sample: null,
        violations: [{ kind: 'sample-failed', detail: safeError(error) }],
      };
    }
    this._lastResult = result;
    if (result.ok) {
      if (this._lastAlertSignature !== null) {
        this._emit('info', 'capacity.ok', {});
      }
      this._lastAlertSignature = null;
      this._lastPressureSignature = null;
      this._lastPressureAt = 0;
      return result;
    }
    const now = this.now();
    const signature = result.violations
      .map((violation) => `${violation.kind}:${violation.instanceId ?? ''}`)
      .sort().join('|');
    if (signature !== this._lastAlertSignature) {
      this._lastAlertSignature = signature;
      this._emit('warn', 'capacity.pressure', {
        violations: result.violations.map((violation) => ({ ...violation })),
      });
    }
    const cooldownElapsed = now - this._lastPressureAt >= this.pressureCooldownMs;
    if (signature !== this._lastPressureSignature || cooldownElapsed) {
      this._lastPressureSignature = signature;
      this._lastPressureAt = now;
      if (typeof this.onPressure === 'function') {
        try {
          this.onPressure(result.violations.map((violation) => ({ ...violation })));
        } catch (error) {
          this._emit('warn', 'capacity.pressure-callback-failed', { detail: safeError(error) });
        }
      }
    }
    return result;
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
          this._emit('warn', 'capacity.check-failed', { detail: safeError(error) });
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
    return { running: this._running, lastResult: this._lastResult };
  }
}
