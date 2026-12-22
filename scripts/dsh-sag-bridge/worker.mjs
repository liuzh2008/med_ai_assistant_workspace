/**
 * DSH Web worker（Node 侧）。
 *
 * 仅在 BRIDGE_EXECUTION_MODE=web 时运行：维护 N 活跃 + N 热备实例池，只在有空闲活跃
 * 槽位时向 Java 主控领取任务；每个任务在指定活跃实例上新建 DSH Web session，
 * 通过 session/follow 等待结果，完成后回传正文与内部审计。
 * 每个活跃实例同一时刻最多一个业务 session（SingleActiveGate 强制）。
 */

import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { buildDshPrompt } from './prompt-adapter.mjs';
import { resolveTask, withEvidenceRequirement } from './task-catalog.mjs';
import { DSHInstancePool } from './instance-pool.mjs';
import { SingleActiveGate } from './slot-gate.mjs';
import { JavaWorkerClient } from './java-worker-client.mjs';
import { DshWebClient } from './dsh-web-client.mjs';
import { DshSessionRuntime } from './session-runtime.mjs';
import { resolvePatientKbRoot, resolvePatientRoot } from './patient-root.mjs';
import { EXECUTION_MODE_WEB, isWorkerEnabled, resolveExecutionMode } from './execution-mode.mjs';
import { HotStandbySwitchController } from './hot-standby-switch.mjs';
import {
  HotStandbyHealthMonitor,
  createClientHealthProbe,
  createFailoverHandler,
} from './health-monitor.mjs';
import { CapacityGuard, sampleResources } from './capacity-guard.mjs';
import { createSystemdLifecycleFromEnv } from './systemd-lifecycle.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeError(error) {
  if (!error) return '未知错误';
  const message = error?.message ?? String(error);
  return message.replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

function parseTaskKinds(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return ['diagnosis', 'treatment', 'record'];
  }
  const kinds = String(raw).split(',').map((value) => value.trim()).filter(Boolean);
  return kinds.length > 0 ? kinds : ['diagnosis', 'treatment', 'record'];
}

function positiveNumber(value, fallback, field) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${field} 必须为正数，当前值: ${value}`);
  }
  return number;
}

function nonNegativeNumber(value, fallback, field) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${field} 必须为非负数，当前值: ${value}`);
  }
  return number;
}

function positiveInteger(value, fallback, field) {
  const number = positiveNumber(value, fallback, field);
  if (!Number.isInteger(number)) throw new Error(`${field} 必须为正整数，当前值: ${value}`);
  return number;
}

function parseFlag(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

/** 读取 worker 配置；非 web 模式直接拒绝启动。 */
export function workerConfigFromEnv(env = process.env) {
  const mode = resolveExecutionMode(env);
  if (!isWorkerEnabled(mode)) {
    throw new Error('当前 BRIDGE_EXECUTION_MODE 不是 web，Web worker 不启动');
  }
  const javaBaseUrl = env.BRIDGE_JAVA_BASE_URL || env.MEDAI_BASE_URL;
  if (!javaBaseUrl) throw new Error('缺少 BRIDGE_JAVA_BASE_URL（Java 主控地址）');
  const apiKey = env.DSH_WORKER_API_KEY || env.BRIDGE_WORKER_API_KEY;
  if (!apiKey) throw new Error('缺少 DSH_WORKER_API_KEY（与 dsh.worker.api-key 一致）');
  const sagWikiRoot = env.SAG_WIKI_ROOT || '/srv/sag-wiki';
  const patientKbRel = env.SAG_PATIENT_KB_REL || 'instances/patient/kb';
  const leaseSeconds = Math.max(30,
    positiveNumber(env.BRIDGE_WORKER_LEASE_SECONDS, 120, 'BRIDGE_WORKER_LEASE_SECONDS'));
  const leaseMs = leaseSeconds * 1000;
  const heartbeatIntervalMs = Math.max(1000,
    positiveNumber(env.BRIDGE_WORKER_HEARTBEAT_MS, Math.round(leaseMs / 3), 'BRIDGE_WORKER_HEARTBEAT_MS'));
  const config = {
    executionMode: mode,
    javaBaseUrl,
    apiKey,
    workerId: env.BRIDGE_WORKER_ID || `dsh-worker-${os.hostname()}`,
    leaseSeconds,
    timeoutMs: Math.max(1000, positiveNumber(
      env.BRIDGE_WORKER_TIMEOUT_SECONDS || env.BRIDGE_TIMEOUT_SECONDS, 900,
      'BRIDGE_WORKER_TIMEOUT_SECONDS') * 1000),
    pollIntervalMs: Math.max(200, positiveNumber(env.BRIDGE_WORKER_POLL_MS, 1000,
      'BRIDGE_WORKER_POLL_MS')),
    heartbeatIntervalMs,
    supportedTaskKinds: parseTaskKinds(env.BRIDGE_WORKER_TASK_KINDS),
    patientKbRoot: resolvePatientKbRoot({ sagWikiRoot, patientKbRel }),
    runRoot: env.BRIDGE_RUN_ROOT || path.join(os.tmpdir(), 'dsh-sag-bridge-runs'),
    route: env.BRIDGE_ROUTE || 'sag-wiki/dsh',
    switchEnabled: parseFlag(env.BRIDGE_SWITCH_ENABLED),
    handoffProvider: env.DSH_HANDOFF_PROVIDER || null,
    handoffModel: env.DSH_HANDOFF_MODEL || null,
    switchTaskThreshold: nonNegativeNumber(env.BRIDGE_SWITCH_TASK_THRESHOLD, 0,
      'BRIDGE_SWITCH_TASK_THRESHOLD'),
    switchRefillRetryMs: nonNegativeNumber(env.BRIDGE_SWITCH_REFILL_RETRY_MS, 30_000,
      'BRIDGE_SWITCH_REFILL_RETRY_MS'),
    switchQuietMs: nonNegativeNumber(env.BRIDGE_SWITCH_QUIET_MS, 300, 'BRIDGE_SWITCH_QUIET_MS'),
    switchQuietTimeoutMs: positiveNumber(env.BRIDGE_SWITCH_QUIET_TIMEOUT_MS, 15_000,
      'BRIDGE_SWITCH_QUIET_TIMEOUT_MS'),
    switchDrainTimeoutMs: positiveNumber(env.BRIDGE_SWITCH_DRAIN_TIMEOUT_MS, 60_000,
      'BRIDGE_SWITCH_DRAIN_TIMEOUT_MS'),
    healthIntervalMs: positiveNumber(env.BRIDGE_HEALTH_INTERVAL_MS, 10_000,
      'BRIDGE_HEALTH_INTERVAL_MS'),
    healthTimeoutMs: positiveNumber(env.BRIDGE_HEALTH_TIMEOUT_MS, 3_000,
      'BRIDGE_HEALTH_TIMEOUT_MS'),
    healthFailureThreshold: positiveInteger(env.BRIDGE_HEALTH_FAILURE_THRESHOLD, 2,
      'BRIDGE_HEALTH_FAILURE_THRESHOLD'),
    healthSuccessThreshold: positiveInteger(env.BRIDGE_HEALTH_SUCCESS_THRESHOLD, 1,
      'BRIDGE_HEALTH_SUCCESS_THRESHOLD'),
    failoverAttempts: positiveInteger(env.BRIDGE_FAILOVER_ATTEMPTS, 3, 'BRIDGE_FAILOVER_ATTEMPTS'),
    failoverRetryDelayMs: nonNegativeNumber(env.BRIDGE_FAILOVER_RETRY_DELAY_MS, 500,
      'BRIDGE_FAILOVER_RETRY_DELAY_MS'),
    capacityIntervalMs: positiveNumber(env.BRIDGE_CAPACITY_INTERVAL_MS, 30_000,
      'BRIDGE_CAPACITY_INTERVAL_MS'),
    capacityPressureCooldownMs: nonNegativeNumber(env.BRIDGE_CAPACITY_PRESSURE_COOLDOWN_MS, 60_000,
      'BRIDGE_CAPACITY_PRESSURE_COOLDOWN_MS'),
    capacityWorkerMemoryBytes: nonNegativeNumber(env.BRIDGE_CAPACITY_WORKER_MEMORY_BYTES, 2 * 1024 * 1024 * 1024,
      'BRIDGE_CAPACITY_WORKER_MEMORY_BYTES'),
    capacityDiskFreeBytes: nonNegativeNumber(env.BRIDGE_CAPACITY_DISK_FREE_BYTES, 2 * 1024 * 1024 * 1024,
      'BRIDGE_CAPACITY_DISK_FREE_BYTES'),
    capacityInstanceMemoryBytes: nonNegativeNumber(env.BRIDGE_CAPACITY_INSTANCE_MEMORY_BYTES, null,
      'BRIDGE_CAPACITY_INSTANCE_MEMORY_BYTES'),
  };
  if (config.switchEnabled && (!config.handoffProvider || !config.handoffModel)) {
    throw new Error('BRIDGE_SWITCH_ENABLED 需要同时配置 DSH_HANDOFF_PROVIDER 与 DSH_HANDOFF_MODEL（加载旧 session 需要恢复模型）');
  }
  return config;
}

export class DshWorker {
  /**
   * @param {{
   *   pool: DSHInstancePool, gate?: SingleActiveGate,
   *   javaClient: JavaWorkerClient,
   *   runtimeProvider: (instance: object) => Promise<any>,
   *   patientRootResolver: (patientId: string) => string,
   *   workspaceRoot: string, leaseSeconds: number, heartbeatIntervalMs: number,
   *   pollIntervalMs: number, supportedTaskKinds: string[], executionMode: string,
   *   cleanupWorkspace?: boolean, logger?: Pick<Console,'info'|'warn'|'error'>,
   * }} options
   */
  constructor({
    pool, gate, controller = null, javaClient, runtimeProvider, patientRootResolver, workspaceRoot,
    leaseSeconds = 120, heartbeatIntervalMs = 40_000, pollIntervalMs = 1000,
    supportedTaskKinds = ['diagnosis', 'treatment', 'record'],
    executionMode = EXECUTION_MODE_WEB, cleanupWorkspace = true, logger = console,
  }) {
    if (!pool) throw new Error('DshWorker 缺少实例池');
    if (!javaClient) throw new Error('DshWorker 缺少 Java worker 客户端');
    if (typeof runtimeProvider !== 'function') throw new Error('DshWorker 缺少 runtimeProvider');
    if (typeof patientRootResolver !== 'function') throw new Error('DshWorker 缺少 patientRootResolver');
    if (!workspaceRoot) throw new Error('DshWorker 缺少工作区根目录');
    if (executionMode !== EXECUTION_MODE_WEB) {
      throw new Error('DshWorker 只能在 BRIDGE_EXECUTION_MODE=web 时构造');
    }
    this.pool = pool;
    this.controller = controller;
    this.gate = gate ?? new SingleActiveGate(pool.activeInstances().map((instance) => instance.id));
    this.javaClient = javaClient;
    this.runtimeProvider = runtimeProvider;
    this.patientRootResolver = patientRootResolver;
    this.workspaceRoot = workspaceRoot;
    this.leaseSeconds = leaseSeconds;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.pollIntervalMs = pollIntervalMs;
    this.supportedTaskKinds = [...supportedTaskKinds];
    this.cleanupWorkspace = cleanupWorkspace;
    this.logger = logger;
    this._claiming = new Set();
    this._inFlight = new Set();
    this._inFlightByInstance = new Map();
    this._running = false;
    this._loopPromise = null;
  }

  /** 当前在途（已领取、turn 未结束）的任务数。 */
  inFlightCount(instanceId) {
    return this._inFlightByInstance.get(instanceId) ?? 0;
  }

  /**
   * 等待实例当前 turn 完成（drain 后由切换编排调用）。
   * 返回 true 表示已空闲；超时返回 false。
   */
  async waitForIdle(instanceId, { timeoutMs = 60_000, pollMs = 25 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (this._claiming.has(instanceId) || this.inFlightCount(instanceId) > 0) {
      if (Date.now() >= deadline) return false;
      await sleep(pollMs);
    }
    return true;
  }

  _acceptsNewTasks(instance) {
    if (typeof this.controller?.isAccepting === 'function') {
      return this.controller.isAccepting(instance.id);
    }
    return true;
  }

  _syncGate(active) {
    if (typeof this.gate.reconfigure !== 'function') return;
    const ids = active.map((instance) => instance.id);
    if (typeof this.gate.ids !== 'function') {
      this.gate.reconfigure(ids);
      return;
    }
    const current = this.gate.ids();
    const same = current.length === ids.length && current.every((id) => ids.includes(id));
    if (!same) this.gate.reconfigure(ids);
  }

  _log(level, event, fields = {}) {
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields });
    const method = typeof this.logger[level] === 'function' ? level : 'info';
    this.logger[method](line);
  }

  async warmup() {
    const active = this.pool.activeInstances();
    await Promise.all(active.map((instance) => this.runtimeProvider(instance)));
    return { active: active.map((instance) => instance.id), standby: this.pool.standbyInstances().map((i) => i.id) };
  }

  /**
   * 领取一轮任务。默认等待本轮启动的执行结束（便于测试/优雅停止）；
   * 后台循环使用 waitForCompletion=false，避免一个长任务阻塞其它槽位。
   */
  async runOnce({ waitForCompletion = true } = {}) {
    if (typeof this.controller?.retryPendingRefills === 'function') {
      try {
        await this.controller.retryPendingRefills();
      } catch (error) {
        this._log('warn', 'worker.refill-retry.failed', { error: safeError(error) });
      }
    }
    const active = this.pool.activeInstances();
    this._syncGate(active);
    const free = active.filter((instance) => this._acceptsNewTasks(instance)
      && this.gate.isFree(instance.id) && !this._claiming.has(instance.id));
    const started = [];
    for (const instance of free) {
      const release = this.gate.tryAcquire(instance.id, 'claiming');
      if (release === null) continue;
      this._claiming.add(instance.id);
      const claimPromise = (async () => {
        try {
          const tasks = await this.javaClient.claim({
            slots: 1,
            dshInstanceId: instance.id,
            leaseSeconds: this.leaseSeconds,
            supportedTaskKinds: this.supportedTaskKinds,
          });
          if (!Array.isArray(tasks) || tasks.length === 0) {
            release();
            return null;
          }
          const task = tasks[0];
          if (tasks.length > 1) {
            for (const extra of tasks.slice(1)) {
              try {
                await this.javaClient.fail(extra.taskId, {
                  errorMessage: 'worker 槽位与领取数量不一致',
                  dshInstanceId: instance.id,
                });
              } catch (error) {
                this._log('warn', 'worker.claim.extra-fail-failed', {
                  taskId: extra.taskId, error: safeError(error),
                });
              }
            }
          }
          this._log('info', 'worker.task.claimed', {
            taskId: task.taskId, instanceId: instance.id, templateName: task.templateName,
          });
          this._claiming.delete(instance.id);
          this._inFlightByInstance.set(instance.id, this.inFlightCount(instance.id) + 1);
          const execution = this._executeTask(instance, task, release);
          this._inFlight.add(execution);
          execution.finally(() => this._inFlight.delete(execution));
          return execution;
        } catch (error) {
          release();
          this._log('warn', 'worker.claim.failed', {
            instanceId: instance.id, error: safeError(error),
          });
          return null;
        } finally {
          this._claiming.delete(instance.id);
        }
      })();
      started.push(claimPromise);
    }
    if (!waitForCompletion) return started;
    await Promise.allSettled(started);
    return started;
  }

  async _executeTask(instance, task, release) {
    let sessionId = null;
    let auditJson = null;
    let cancelledByJava = false;
    let leaseLost = false;
    let succeeded = false;
    let input;
    let workspace = null;
    const startedAt = Date.now();
    const abort = new AbortController();
    let heartbeatTimer = null;
    let heartbeatInFlight = false;
    const heartbeatOnce = async () => {
      if (heartbeatInFlight) return;
      heartbeatInFlight = true;
      try {
        const heartbeat = await this.javaClient.heartbeat(task.taskId, this.leaseSeconds);
        if (heartbeat?.status === 'CANCELLED') cancelledByJava = true;
        if (heartbeat?.renewed === false
          || (heartbeat?.status && heartbeat.status !== 'PROCESSING')) {
          if (heartbeat?.status === 'CANCELLED') cancelledByJava = true;
          else leaseLost = true;
          abort.abort();
        }
      } catch (error) {
        if (error?.status === 409 || error?.status === 404) {
          leaseLost = true;
          abort.abort();
        } else {
          this._log('warn', 'worker.heartbeat.failed', {
            taskId: task.taskId, error: safeError(error),
          });
        }
      } finally {
        heartbeatInFlight = false;
      }
    };
    try {
      if (this.heartbeatIntervalMs > 0) {
        heartbeatTimer = setInterval(() => { void heartbeatOnce(); }, this.heartbeatIntervalMs);
        // 不 unref：任务在途期间心跳定时器必须保持 event loop 活跃。
      }
      const inputResponse = await this.javaClient.input(task.taskId);
      input = inputResponse?.request ?? inputResponse;
      if (!input || typeof input !== 'object') throw new Error('Java 未返回任务输入');

      const catalogTask = resolveTask({
        taskKind: input.taskKind,
        docSlug: input.docSlug,
        templateName: input.templateName,
        retrievalMode: input.retrievalMode,
      });
      if (!catalogTask) throw new Error('不支持的 Prompt 模板/任务类型');
      const taskDef = withEvidenceRequirement(catalogTask, input.evidencePack);
      const patientRoot = this.patientRootResolver(input.patientId);
      const prompt = buildDshPrompt({
        task: taskDef,
        patientRoot,
        templateContent: input.templateContent,
        taskContext: input.taskContext,
        retrievalMode: input.retrievalMode,
        evidencePack: input.evidencePack,
        history: input.history,
      });

      await fs.mkdir(this.workspaceRoot, { recursive: true, mode: 0o700 });
      workspace = await fs.mkdtemp(path.join(this.workspaceRoot, `task-${task.taskId}-`));
      const runtime = await this.runtimeProvider(instance);
      const result = await runtime.execute({
        prompt,
        cwd: workspace,
        allowed: taskDef.allowed,
        required: taskDef.required,
        patientRoot,
        signal: abort.signal,
      });
      sessionId = result.sessionId;
      const audit = result.audit ?? {};
      auditJson = JSON.stringify(audit);
      if (Array.isArray(audit.failedChecks) && audit.failedChecks.length > 0) {
        throw new Error(`DSH 会话未通过 SAG 审计: ${audit.failedChecks.join(',')}`);
      }
      try {
        await this.javaClient.complete(task.taskId, {
          content: result.content,
          route: result.route,
          templateVersion: input.templateVersion ?? null,
          dshInstanceId: instance.id,
          dshSessionId: sessionId,
          auditJson,
        });
      } catch (error) {
        if (error?.status === 409) leaseLost = true;
        throw error;
      }
      succeeded = true;
      this._log('info', 'worker.task.done', {
        taskId: task.taskId, instanceId: instance.id, templateName: task.templateName,
        sessionId, durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      if (error?.status === 409 || error?.status === 404) leaseLost = true;
      if (cancelledByJava || leaseLost) {
        this._log('info', 'worker.task.aborted', {
          taskId: task.taskId, instanceId: instance.id,
          cancelledByJava, leaseLost, error: safeError(error),
        });
        return;
      }
      try {
        await this.javaClient.fail(task.taskId, {
          errorMessage: safeError(error),
          dshInstanceId: instance.id,
          dshSessionId: sessionId,
          auditJson,
        });
      } catch (failError) {
        this._log('warn', 'worker.task.fail-callback-failed', {
          taskId: task.taskId, error: safeError(failError),
        });
      }
      this._log('warn', 'worker.task.failed', {
        taskId: task.taskId, instanceId: instance.id, templateName: task.templateName,
        sessionId, durationMs: Date.now() - startedAt, error: safeError(error),
      });
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      this._inFlightByInstance.set(instance.id, Math.max(0, this.inFlightCount(instance.id) - 1));
      if (workspace && this.cleanupWorkspace) {
        await fs.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
      }
      release();
      if (succeeded) this._notifyTaskCompleted(instance);
    }
  }

  _notifyTaskCompleted(instance) {
    if (typeof this.controller?.noteTaskCompleted !== 'function') return;
    try {
      const pending = this.controller.noteTaskCompleted(instance.id, { success: true });
      if (pending && typeof pending.catch === 'function') {
        pending.catch((error) => this._log('warn', 'worker.task-threshold-switch.failed', {
          instanceId: instance.id, error: safeError(error),
        }));
      }
    } catch (error) {
      this._log('warn', 'worker.task-threshold-switch.failed', {
        instanceId: instance.id, error: safeError(error),
      });
    }
  }

  start() {
    if (this._running) return this;
    this._running = true;
    this.healthMonitor?.start();
    this.capacityGuard?.start();
    this._loopPromise = (async () => {
      while (this._running) {
        try {
          await this.runOnce({ waitForCompletion: false });
        } catch (error) {
          this._log('warn', 'worker.loop.error', { error: safeError(error) });
        }
        if (this._running) await sleep(this.pollIntervalMs);
      }
    })();
    return this;
  }

  async stop() {
    this._running = false;
    await this._loopPromise;
    await this.healthMonitor?.stop();
    await this.capacityGuard?.stop();
    await Promise.allSettled([...this._inFlight]);
  }

  status() {
    return {
      running: this._running,
      pool: this.pool.snapshot(),
      gate: this.gate.snapshot(),
      switch: this.controller?.status?.() ?? null,
      health: this.healthMonitor?.status?.() ?? null,
      capacity: this.capacityGuard?.status?.() ?? null,
    };
  }
}

/** 从环境变量构造真实 worker（使用 DSH Web 客户端与 Java 主控客户端）。 */
export function createWorkerFromEnv(env = process.env, { logger = console, lifecycle = null } = {}) {
  const config = workerConfigFromEnv(env);
  const pool = lifecycle
    ? new DSHInstancePool({ instances: lifecycle.currentInstances() })
    : DSHInstancePool.fromEnv(env);
  const javaClient = new JavaWorkerClient({
    baseUrl: config.javaBaseUrl,
    apiKey: config.apiKey,
    workerId: config.workerId,
  });
  const clientPromises = new Map();
  const clientFor = (instance) => {
    if (!clientPromises.has(instance.id)) {
      const promise = (async () => {
        const client = new DshWebClient({ launchUrl: instance.url });
        await client.authenticate();
        return client;
      })();
      clientPromises.set(instance.id, promise);
      promise.catch(() => {
        if (clientPromises.get(instance.id) === promise) clientPromises.delete(instance.id);
      });
    }
    return clientPromises.get(instance.id);
  };
  const runtimeCache = new Map();
  const runtimeProvider = async (instance) => {
    if (instance.role !== 'active') throw new Error(`实例 ${instance.id} 不是活跃实例，不能承接业务`);
    if (!runtimeCache.has(instance.id)) {
      const client = await clientFor(instance);
      runtimeCache.set(instance.id, new DshSessionRuntime({
        client, timeoutMs: config.timeoutMs, route: config.route,
      }));
    }
    return runtimeCache.get(instance.id);
  };
  const pruneInstanceCaches = (instances) => {
    const ids = new Set((Array.isArray(instances) ? instances : []).map((item) => String(item.id)));
    for (const id of [...clientPromises.keys()]) {
      if (!ids.has(id)) clientPromises.delete(id);
    }
    for (const id of [...runtimeCache.keys()]) {
      if (!ids.has(id)) runtimeCache.delete(id);
    }
  };
  const worker = new DshWorker({
    pool,
    javaClient,
    runtimeProvider,
    patientRootResolver: (patientId) => resolvePatientRoot(config.patientKbRoot, patientId),
    workspaceRoot: config.runRoot,
    leaseSeconds: config.leaseSeconds,
    heartbeatIntervalMs: config.heartbeatIntervalMs,
    pollIntervalMs: config.pollIntervalMs,
    supportedTaskKinds: config.supportedTaskKinds,
    executionMode: config.executionMode,
    logger,
  });
  if (!config.switchEnabled) return worker;

  const controller = new HotStandbySwitchController({
    pool,
    clientFor,
    taskTracker: worker,
    provider: config.handoffProvider,
    model: config.handoffModel,
    quietMs: config.switchQuietMs,
    quietTimeoutMs: config.switchQuietTimeoutMs,
    drainTimeoutMs: config.switchDrainTimeoutMs,
    switchTaskThreshold: config.switchTaskThreshold,
    refillRetryMs: config.switchRefillRetryMs,
    processes: lifecycle?.processes ?? null,
    createStandby: lifecycle
      ? (pairId, previous) => lifecycle.createStandby(pairId, previous)
      : null,
    onPoolChanged: lifecycle
      ? async (instances) => {
        await lifecycle.saveInstances(instances);
        pruneInstanceCaches(instances);
      }
      : null,
    logger,
  });
  worker.controller = controller;
  const healthMonitor = new HotStandbyHealthMonitor({
    pool,
    probe: createClientHealthProbe(clientFor),
    intervalMs: config.healthIntervalMs,
    timeoutMs: config.healthTimeoutMs,
    failureThreshold: config.healthFailureThreshold,
    successThreshold: config.healthSuccessThreshold,
    onActiveUnhealthy: createFailoverHandler({
      controller,
      attempts: config.failoverAttempts,
      retryDelayMs: config.failoverRetryDelayMs,
      logger,
    }),
    logger,
  });
  worker.healthMonitor = healthMonitor;
  const capacityDiskPath = () => {
    if (existsSync(config.runRoot)) return config.runRoot;
    const parent = path.dirname(config.runRoot);
    return existsSync(parent) ? parent : os.tmpdir();
  };
  worker.capacityGuard = new CapacityGuard({
    sample: () => sampleResources({ diskPath: capacityDiskPath() }),
    thresholds: {
      workerMemoryBytes: config.capacityWorkerMemoryBytes,
      diskFreeBytes: config.capacityDiskFreeBytes,
      instanceMemoryBytes: config.capacityInstanceMemoryBytes,
    },
    intervalMs: config.capacityIntervalMs,
    pressureCooldownMs: config.capacityPressureCooldownMs,
    onPressure: (violations) => {
      for (const violation of violations) {
        if (violation.kind !== 'instance-memory' || !violation.instanceId) continue;
        const instance = pool.get(violation.instanceId);
        if (instance?.role === 'active') {
          void controller.requestSwitch(instance.pairId, { reason: 'memory-pressure' });
        }
      }
    },
    logger,
  });
  return worker;
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  (async () => {
    workerConfigFromEnv(process.env);
    const lifecycle = createSystemdLifecycleFromEnv(process.env);
    if (lifecycle) await lifecycle.prepare();
    const worker = createWorkerFromEnv(process.env, { lifecycle });
    await worker.warmup();
    worker.start();
    console.log(JSON.stringify({
      at: new Date().toISOString(),
      event: 'worker.started',
      workerId: process.env.BRIDGE_WORKER_ID || `dsh-worker-${os.hostname()}`,
      mode: process.env.BRIDGE_EXECUTION_MODE || 'web',
    }));
    const shutdown = async () => {
      await worker.stop();
      process.exit(0);
    };
    process.on('SIGINT', () => { void shutdown(); });
    process.on('SIGTERM', () => { void shutdown(); });
  })().catch((error) => {
    console.error(JSON.stringify({
      at: new Date().toISOString(), event: 'worker.start.failed', error: safeError(error),
    }));
    process.exit(1);
  });
}
