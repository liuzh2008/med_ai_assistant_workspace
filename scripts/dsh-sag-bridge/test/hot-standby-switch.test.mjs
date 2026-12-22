import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DSHInstancePool } from '../instance-pool.mjs';
import { HANDOFF_FAILURES, handoffSession } from '../session-handoff.mjs';
import {
  HotStandbySwitchController,
  SWITCH_FAILURES,
} from '../hot-standby-switch.mjs';

const silentLogger = { info() {}, warn() {}, error() {} };

function makePool(homeA = '/home/a1', homeB = '/home/b1') {
  return new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: homeA },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: homeB },
    ],
  });
}

function makeTracker() {
  return {
    idleCalls: [],
    inFlight: new Map(),
    result: true,
    async waitForIdle(instanceId, { timeoutMs } = {}) {
      this.idleCalls.push({ instanceId, timeoutMs });
      return this.result;
    },
    inFlightCount(instanceId) {
      return this.inFlight.get(instanceId) ?? 0;
    },
  };
}

function makeProcesses() {
  return {
    stopped: [],
    running: new Map([['a1', true], ['b1', true]]),
    async stop(instance) {
      this.stopped.push(instance.id);
      this.running.set(instance.id, false);
    },
    isRunning(instanceId) {
      return this.running.get(instanceId) ?? false;
    },
  };
}

function makeController(overrides = {}) {
  const pool = overrides.pool ?? makePool();
  const tracker = overrides.taskTracker ?? makeTracker();
  const processes = overrides.processes ?? makeProcesses();
  const alerts = [];
  const handoffCalls = [];
  const order = [];
  if (!overrides.taskTracker) {
    const original = tracker.waitForIdle.bind(tracker);
    tracker.waitForIdle = async (instanceId, options) => {
      order.push('idle');
      return original(instanceId, options);
    };
  }
  const defaultHandoff = async (input) => {
    handoffCalls.push(input);
    order.push('handoff');
    return {
      ok: true, sessionId: 's1', copyMs: 1, followEventCount: 3, authoritative: 'target',
    };
  };
  const controller = new HotStandbySwitchController({
    pool,
    clientFor: overrides.clientFor ?? ((instance) => ({ id: instance.id })),
    taskTracker: tracker,
    processes,
    provider: 'local-ninfer',
    model: 'qwen4-35b-a3b',
    handoff: overrides.handoff ?? defaultHandoff,
    healthCheck: overrides.healthCheck ?? (async () => true),
    quietMs: overrides.quietMs ?? 0,
    quietTimeoutMs: overrides.quietTimeoutMs ?? 60,
    quietPollMs: 10,
    drainTimeoutMs: overrides.drainTimeoutMs ?? 100,
    handoffTimeoutMs: 50,
    switchTaskThreshold: overrides.switchTaskThreshold ?? 0,
    createStandby: overrides.createStandby,
    onPoolChanged: overrides.onPoolChanged,
    refillRetryMs: overrides.refillRetryMs ?? 0,
    logger: silentLogger,
    alertSink: (alert) => alerts.push(alert),
  });
  return { controller, pool, tracker, processes, alerts, handoffCalls, order };
}

test('T0-2 计划切换：drain→等待静默→交接→B 接管→A 停止', async () => {
  const { controller, pool, tracker, processes, handoffCalls, order } = makeController();
  let acceptingWhileWaiting = null;
  tracker.waitForIdle = async (instanceId, options) => {
    order.push('idle');
    acceptingWhileWaiting = controller.isAccepting('a1');
    return true;
  };
  const originalStop = processes.stop.bind(processes);
  processes.stop = async (instance) => {
    order.push('stop');
    processes.rolesAtStop = pool.snapshot();
    return originalStop(instance);
  };
  const result = await controller.requestSwitch('p1', { reason: 'maintenance' });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'handoff');
  assert.equal(result.authoritative, 'target');
  assert.equal(result.sessionId, 's1');
  assert.equal(acceptingWhileWaiting, false, 'drain 期间 A 不再领取新任务');
  assert.deepEqual(order, ['idle', 'handoff', 'stop']);
  assert.equal(pool.roleOf('a1'), 'standby');
  assert.equal(pool.roleOf('b1'), 'active');
  assert.deepEqual(processes.rolesAtStop.active, ['b1'], '先换角再停止旧 active');
  assert.equal(processes.stopped.includes('a1'), true);
  assert.equal(controller.isAccepting('b1'), true);
  assert.equal(controller.isAccepting('a1'), false);
  assert.equal(handoffCalls.length, 1);
  const call = handoffCalls[0];
  assert.equal(call.sourceHome, '/home/a1');
  assert.equal(call.targetHome, '/home/b1');
  assert.equal(call.targetClient.id, 'b1');
  assert.equal(call.provider, 'local-ninfer');
  assert.equal(call.model, 'qwen4-35b-a3b');
  const status = controller.status();
  assert.equal(status.pairs[0].active, 'b1');
  assert.equal(status.switching.length, 0);
  assert.equal(status.lastSwitch.ok, true);
  assert.equal(status.lastSwitch.reason, 'maintenance');
});

test('T0-2 交接发现未静默时先重试，静默后才复制并接管', async () => {
  let calls = 0;
  const { controller, pool, handoffCalls } = makeController({
    handoff: async (input) => {
      handoffCalls.push(input);
      calls += 1;
      if (calls < 3) return { ok: false, reason: HANDOFF_FAILURES.SOURCE_NOT_QUIET };
      return { ok: true, sessionId: 's1', followEventCount: 4, authoritative: 'target' };
    },
  });
  const result = await controller.requestSwitch('p1');
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'handoff');
  assert.equal(handoffCalls.length, 3);
  assert.equal(pool.roleOf('b1'), 'active');
});

test('T0-3 默认加载旧 session：使用 03 的 SessionHandoff 原语且 B 为权威', async () => {
  const { controller, handoffCalls } = makeController();
  const result = await controller.requestSwitch('p1', { sessionId: 's1' });
  assert.equal(handoffCalls.length, 1);
  assert.deepEqual(result.handoff, {
    ok: true, sessionId: 's1', copyMs: 1, followEventCount: 3, authoritative: 'target',
  });
  assert.equal(result.authoritative, 'target');
  assert.equal(result.handoff.authoritative, 'target');
  assert.equal(handoffCalls[0].sessionId, 's1');
});

test('T0-4 交接无法安全获取时回退新 session，旧 session 保留且不阻塞任务', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-switch-fallback-'));
  try {
    const homeA = join(root, 'home-a');
    const homeB = join(root, 'home-b');
    const sessionDir = join(homeA, 'sessions', 's-old');
    mkdirSync(sessionDir, { recursive: true });
    mkdirSync(homeB, { recursive: true });
    const sourceFile = join(sessionDir, 'session.v4.jsonl.zstd');
    writeFileSync(sourceFile, 'session s-old\n', 'utf8');
    const pool = makePool(homeA, homeB);
    const { controller, processes } = makeController({
      pool,
      quietMs: 60_000,
      quietTimeoutMs: 30,
      handoffTimeoutMs: 20,
      handoff: handoffSession,
    });
    // 使用真实的 03 原语：A 的 session 在 quietMs 内仍被写入，交接判定不静默
    const originalHandoff = controller.handoff;
    assert.equal(typeof originalHandoff, 'function');
    const result = await controller.requestSwitch('p1');
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'new-session');
    assert.equal(result.authoritative, 'target-new-session');
    assert.equal(pool.roleOf('b1'), 'active');
    assert.equal(processes.stopped.includes('a1'), true);
    assert.equal(fs.existsSync(sourceFile), true, '旧 session 保留为审计资料');
    assert.equal(fs.existsSync(join(homeB, 'sessions', 's-old')), false, '未把未静默的 session 复制到 B');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('T0-4 B 健康检查失败：保留 A active，不杀 A、不换角', async () => {
  const { controller, pool, processes, handoffCalls, tracker, alerts } = makeController({
    healthCheck: async (instance) => instance.id !== 'b1',
  });
  const result = await controller.requestSwitch('p1');
  assert.equal(result.ok, false);
  assert.equal(result.reason, SWITCH_FAILURES.TARGET_UNHEALTHY);
  assert.equal(pool.roleOf('a1'), 'active');
  assert.equal(pool.roleOf('b1'), 'standby');
  assert.deepEqual(processes.stopped, []);
  assert.equal(handoffCalls.length, 0);
  assert.equal(tracker.idleCalls.length, 0, '目标不健康时不应先 drain A');
  assert.equal(controller.isAccepting('a1'), true);
  assert.equal(alerts.some((alert) => alert.event === 'switch.failed'), true);
});

test('T0-4 交接后 B 健康检查失败：保留 A active 并恢复接收新任务', async () => {
  let checks = 0;
  const { controller, pool, processes } = makeController({
    healthCheck: async () => {
      checks += 1;
      return checks === 1;
    },
  });
  const result = await controller.requestSwitch('p1');
  assert.equal(result.ok, false);
  assert.equal(result.reason, SWITCH_FAILURES.TARGET_UNHEALTHY);
  assert.equal(pool.roleOf('a1'), 'active');
  assert.deepEqual(processes.stopped, []);
  assert.equal(controller.isAccepting('a1'), true);
});

test('T0-2 drain 超时：保留 A active 并恢复接收新任务', async () => {
  const { controller, pool, processes, handoffCalls, tracker } = makeController();
  tracker.waitForIdle = async () => false;
  const result = await controller.requestSwitch('p1');
  assert.equal(result.ok, false);
  assert.equal(result.reason, SWITCH_FAILURES.DRAIN_TIMEOUT);
  assert.equal(pool.roleOf('a1'), 'active');
  assert.deepEqual(processes.stopped, []);
  assert.equal(handoffCalls.length, 0);
  assert.equal(controller.isAccepting('a1'), true);
});

test('T0-4 故障切换：无法确认 A 静默时不等待、不复制，B 新 session 接管', async () => {
  const { controller, pool, tracker, handoffCalls, processes } = makeController();
  tracker.inFlight.set('a1', 1);
  processes.running.set('a1', true);
  const started = Date.now();
  const result = await controller.requestFailover('p1', { reason: 'health-check' });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'new-session');
  assert.equal(result.authoritative, 'target-new-session');
  assert.equal(tracker.idleCalls.length, 0, '故障切换不等待 A 的在途任务');
  assert.equal(handoffCalls.length, 0, '无法确认静默时不复制旧 session');
  assert.equal(pool.roleOf('b1'), 'active');
  assert.equal(processes.stopped.includes('a1'), true);
  assert.equal(Date.now() - started < 1000, true);
});

test('T0-4 故障切换：确认 A 进程已停止才复制旧 session；仍运行则新 session', async () => {
  const stillRunning = makeController();
  stillRunning.tracker.inFlight.set('a1', 0);
  stillRunning.processes.running.set('a1', true);
  const result1 = await stillRunning.controller.requestFailover('p1');
  assert.equal(result1.ok, true);
  assert.equal(result1.mode, 'new-session');
  assert.equal(stillRunning.handoffCalls.length, 0, 'A 进程仍在运行时不能确认静默');

  const stopped = makeController();
  stopped.tracker.inFlight.set('a1', 2);
  stopped.processes.running.set('a1', false);
  const result2 = await stopped.controller.requestFailover('p1');
  assert.equal(result2.ok, true);
  assert.equal(result2.mode, 'handoff');
  assert.equal(stopped.handoffCalls.length, 1);
  assert.equal(stopped.tracker.idleCalls.length, 0);
});

test('T0-5 同一对不出现两个 active；并发切换被拒绝', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { controller, pool } = makeController({
    handoff: async () => {
      await gate;
      return { ok: true, sessionId: 's1', followEventCount: 1, authoritative: 'target' };
    },
  });
  const first = controller.requestSwitch('p1');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(pool.activeInstances().length, 1);
  const second = await controller.requestSwitch('p1');
  assert.equal(second.ok, false);
  assert.equal(second.reason, SWITCH_FAILURES.ALREADY_SWITCHING);
  release();
  const result = await first;
  assert.equal(result.ok, true);
  assert.equal(pool.activeInstances().length, 1);
  assert.equal(pool.roleOf('b1'), 'active');
});

test('T2/T3 任务数阈值触发计划切换，whenIdle 可等待', async () => {
  const { controller, pool, alerts } = makeController({ switchTaskThreshold: 2 });
  assert.equal(controller.noteTaskCompleted('a1'), null);
  assert.equal(controller.noteTaskCompleted('b1'), null, 'standby 不计数');
  const pending = controller.noteTaskCompleted('a1');
  assert.equal(pending instanceof Promise, true);
  const result = await pending;
  await controller.whenIdle();
  assert.equal(result.ok, true);
  assert.equal(pool.roleOf('b1'), 'active');
  assert.equal(controller.status().lastSwitch.reason, 'task-threshold');
  assert.equal(alerts.some((alert) => alert.event === 'switch.completed'), true);
});

test('T0-2 停旧 A 后补新 C 热备；补位失败不破坏角色', async () => {
  const { controller, pool } = makeController({
    createStandby: async () => ({
      id: 'c1', role: 'standby', pairId: 'p1',
      url: 'http://127.0.0.1:3105/?token=c', home: '/home/c1',
    }),
  });
  const result = await controller.requestSwitch('p1');
  assert.equal(result.ok, true);
  assert.equal(result.refill, 'started');
  assert.deepEqual(pool.snapshot().active, ['b1']);
  assert.deepEqual(pool.snapshot().standby, ['c1']);
  assert.equal(pool.get('a1'), null);

  const failing = makeController({
    createStandby: async () => { throw new Error('port exhausted'); },
  });
  const failedRefill = await failing.controller.requestSwitch('p1');
  assert.equal(failedRefill.ok, true);
  assert.equal(failedRefill.refill, 'failed');
  assert.deepEqual(failing.pool.snapshot().active, ['b1']);
  assert.deepEqual(failing.pool.snapshot().standby, ['a1']);
  assert.equal(failing.alerts.some((alert) => alert.event === 'switch.refill-failed'), true);
});

test('T3 长稳：连续多次计划切换后无残留状态，角色始终唯一', async () => {
  const { controller, pool } = makeController();
  for (let index = 0; index < 111; index += 1) {
    const result = await controller.requestSwitch('p1', { reason: 'soak' });
    assert.equal(result.ok, true);
    assert.equal(pool.activeInstances().length, 1);
    assert.equal(pool.standbyInstances().length, 1);
  }
  const status = controller.status();
  assert.deepEqual(status.switching, []);
  assert.deepEqual(status.draining, []);
  assert.equal(status.history.length, 20, 'status 只暴露最近 20 条切换记录');
  assert.equal(status.pairs[0].taskCount, 0);
  assert.equal(status.pairs[0].draining, false);
  assert.equal(pool.roleOf('a1') === 'standby' && pool.roleOf('b1') === 'active', true);
});

test('T1 N+N 多对：只切换目标配对，另一对角色不变', async () => {
  const pool = new DSHInstancePool({
    instances: [
      { id: 'a-p1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3201/?token=a1', home: '/home/p1-a' },
      { id: 'b-p1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3202/?token=b1', home: '/home/p1-b' },
      { id: 'a-p2', role: 'active', pairId: 'p2', url: 'http://127.0.0.1:3211/?token=a2', home: '/home/p2-a' },
      { id: 'b-p2', role: 'standby', pairId: 'p2', url: 'http://127.0.0.1:3212/?token=b2', home: '/home/p2-b' },
    ],
  });
  const { controller } = makeController({ pool });
  const result = await controller.requestSwitch('p2');
  assert.equal(result.ok, true);
  assert.deepEqual(pool.snapshot().active.sort(), ['a-p1', 'b-p2']);
  assert.deepEqual(pool.snapshot().standby.sort(), ['a-p2', 'b-p1']);
  assert.equal(pool.activeInstances().length, 2);
});

test('P0-1 onPoolChanged：换角后与补新 C 后各持久化一次当前角色', async () => {
  const snapshots = [];
  const { controller, pool } = makeController({
    onPoolChanged: async () => { snapshots.push(pool.snapshot()); },
    createStandby: async (pairId) => ({
      id: 'c1',
      role: 'standby',
      pairId,
      url: 'http://127.0.0.1:3103/?token=c',
      home: '/home/c1',
    }),
  });
  const result = await controller.requestSwitch('p1', { reason: 'persist-test' });
  assert.equal(result.ok, true);
  assert.equal(snapshots.length, 2);
  assert.deepEqual(snapshots[0].active, ['b1']);
  assert.deepEqual(snapshots[0].standby, ['a1']);
  assert.deepEqual(snapshots[1].active, ['b1']);
  assert.deepEqual(snapshots[1].standby, ['c1']);
});

test('P0-1 切换期间不向 worker 暴露 B：持久化慢/失败窗口无并发领取', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let entered;
  const enteredPromise = new Promise((resolve) => { entered = resolve; });
  const { controller, pool } = makeController({
    onPoolChanged: async () => {
      entered();
      await gate;
      throw new Error('disk full');
    },
  });
  const pending = controller.requestSwitch('p1', { reason: 'persist-gate' });
  await enteredPromise;
  assert.equal(controller.isAccepting('b1'), false, '持久化未提交前 B 不得向 worker 暴露');
  assert.equal(controller.isAccepting('a1'), false);
  release();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, SWITCH_FAILURES.STATE_PERSIST_FAILED);
  assert.equal(controller.isAccepting('a1'), true);
  assert.deepEqual(pool.snapshot().active, ['a1']);
});

test('P0-1 补位失败后周期重试重建新 C，并清理 pending 标记', async () => {
  let calls = 0;
  const { controller, pool } = makeController({
    refillRetryMs: 0,
    createStandby: async (pairId) => {
      calls += 1;
      if (calls === 1) throw new Error('start failed');
      return {
        id: 'c1',
        role: 'standby',
        pairId,
        url: 'http://127.0.0.1:3103/?token=c',
        home: '/home/c1',
      };
    },
  });
  const result = await controller.requestSwitch('p1', { reason: 'refill-retry' });
  assert.equal(result.ok, true);
  assert.equal(result.refill, 'failed');
  assert.deepEqual(pool.snapshot().active, ['b1']);
  assert.deepEqual(pool.snapshot().standby, ['a1']);
  assert.equal(controller.status().refillPending.length, 1);

  const retry = await controller.retryPendingRefills();
  assert.equal(retry.succeeded, 1);
  assert.deepEqual(pool.snapshot().active, ['b1']);
  assert.deepEqual(pool.snapshot().standby, ['c1']);
  assert.equal(controller.status().refillPending.length, 0);
  assert.equal(calls, 2);
});

test('P0-1 状态持久化失败：回退换角、保留 A active、不停止 A', async () => {
  let calls = 0;
  const { controller, pool, processes } = makeController({
    onPoolChanged: async () => {
      calls += 1;
      throw new Error('disk full');
    },
  });
  const result = await controller.requestSwitch('p1', { reason: 'persist-fail' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, SWITCH_FAILURES.STATE_PERSIST_FAILED);
  assert.equal(calls, 1);
  assert.deepEqual(pool.snapshot().active, ['a1']);
  assert.deepEqual(pool.snapshot().standby, ['b1']);
  assert.deepEqual(processes.stopped, []);
  assert.equal(controller.isAccepting('a1'), true);
  assert.equal(controller.isAccepting('b1'), false);
  assert.match(result.stateError, /disk full/);
});
