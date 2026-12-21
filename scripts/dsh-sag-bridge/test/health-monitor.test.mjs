import test from 'node:test';
import assert from 'node:assert/strict';

import { DSHInstancePool } from '../instance-pool.mjs';
import { HotStandbySwitchController } from '../hot-standby-switch.mjs';
import {
  HotStandbyHealthMonitor,
  createClientHealthProbe,
  createFailoverHandler,
} from '../health-monitor.mjs';

const silent = { info() {}, warn() {}, error() {} };

function makePool() {
  return new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: '/home/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: '/home/b1' },
    ],
  });
}

test('T2 健康检查：连续失败达到阈值才判 unhealthy，触发一次故障切换', async () => {
  const pool = makePool();
  let aChecks = 0;
  const alerts = [];
  const unhealthy = [];
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async (instance) => {
      if (instance.id === 'a1') {
        aChecks += 1;
        return aChecks === 1;
      }
      return true;
    },
    failureThreshold: 2,
    successThreshold: 1,
    onActiveUnhealthy: async () => {
      unhealthy.push('a1');
    },
    alertSink: (alert) => alerts.push(alert),
    logger: silent,
  });
  await monitor.checkOnce();
  await monitor.checkOnce();
  assert.equal(aChecks, 2);
  assert.equal(unhealthy.length, 0, '第一次失败只计数，不立即切换');
  await monitor.checkOnce();
  assert.equal(aChecks, 3);
  assert.equal(unhealthy.length, 1, '连续失败达到阈值后触发');
  const alertCount = alerts.length;
  await monitor.checkOnce();
  assert.equal(unhealthy.length, 1, '保持 unhealthy 时不重复触发');
  assert.equal(alerts.length, alertCount);
  assert.equal(alerts.some((alert) => alert.event === 'health.unhealthy'), true);
  assert.equal(monitor.status().instances.find((i) => i.id === 'a1').healthy, false);
});

test('T2 健康恢复：恢复后重新标记 healthy，并只记录一次恢复告警', async () => {
  const pool = makePool();
  let aHealthy = false;
  const alerts = [];
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async (instance) => (instance.id === 'a1' ? aHealthy : true),
    failureThreshold: 1,
    successThreshold: 1,
    alertSink: (alert) => alerts.push(alert),
    logger: silent,
  });
  await monitor.checkOnce();
  assert.equal(monitor.status().instances.find((i) => i.id === 'a1').healthy, false);
  aHealthy = true;
  await monitor.checkOnce();
  await monitor.checkOnce();
  assert.equal(monitor.status().instances.find((i) => i.id === 'a1').healthy, true);
  assert.equal(alerts.filter((alert) => alert.event === 'health.recovered').length, 1);
});

test('T2 健康检查：probe 抛错按失败计，错误信息不回显带 token 的 URL', async () => {
  const pool = makePool();
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async (instance) => {
      if (instance.id === 'b1') throw new Error(`bootstrap failed ${instance.url} token=SECRET`);
      return true;
    },
    failureThreshold: 1,
    logger: silent,
  });
  await monitor.checkOnce();
  const state = monitor.status().instances.find((i) => i.id === 'b1');
  assert.equal(state.healthy, false);
  assert.equal(state.lastError.includes('token=b'), false);
  assert.equal(state.lastError.includes('SECRET'), false);
});

test('T2 健康检查：probe 超时计为失败，不卡住 checkOnce', async () => {
  const pool = makePool();
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async () => new Promise(() => {}),
    timeoutMs: 20,
    failureThreshold: 1,
    logger: silent,
  });
  const started = Date.now();
  await monitor.checkOnce();
  assert.equal(Date.now() - started < 1000, true);
  assert.equal(monitor.status().instances.every((i) => i.healthy === false), true);
});

test('T2 客户端健康探针：调用 session/list，不创建业务 session', async () => {
  const calls = [];
  const clientFor = async () => ({
    async listSessions() { calls.push('list'); return { items: [] }; },
  });
  const probe = createClientHealthProbe(clientFor);
  const healthy = await probe({ id: 'a1', url: 'http://127.0.0.1:3101/?token=a' });
  assert.deepEqual(calls, ['list']);
  assert.equal(healthy, true);
  const broken = createClientHealthProbe(async () => {
    throw new Error('down');
  });
  await assert.rejects(() => broken({ id: 'b1' }), /down/);
});

test('T2 故障切换重试：可重试失败按次数重试，耗尽后告警', async () => {
  const calls = [];
  const alerts = [];
  let results = [
    { ok: false, reason: 'TARGET_UNHEALTHY' },
    { ok: false, reason: 'TARGET_UNHEALTHY' },
    { ok: true, mode: 'new-session' },
  ];
  const handler = createFailoverHandler({
    controller: {
      async requestFailover(pairId, options) {
        calls.push({ pairId, ...options });
        return results.shift();
      },
    },
    attempts: 3,
    retryDelayMs: 5,
    alertSink: (alert) => alerts.push(alert),
    logger: silent,
  });
  const ok = await handler({ id: 'a1', pairId: 'p1' });
  assert.equal(ok.ok, true);
  assert.equal(calls.length, 3);
  assert.equal(alerts.some((alert) => alert.event === 'failover.failed'), false);

  calls.length = 0;
  results = [
    { ok: false, reason: 'TARGET_UNHEALTHY' },
    { ok: false, reason: 'TARGET_UNHEALTHY' },
    { ok: false, reason: 'TARGET_UNHEALTHY' },
  ];
  const failed = await handler({ id: 'a1', pairId: 'p1' });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'FAILOVER_ATTEMPTS_EXHAUSTED');
  assert.equal(calls.length, 3);
  assert.equal(alerts.filter((alert) => alert.event === 'failover.failed').length, 1);
});

test('T2 故障切换重试：并发切换中不重复重试，直接返回', async () => {
  const calls = [];
  const handler = createFailoverHandler({
    controller: {
      async requestFailover() {
        calls.push(1);
        return { ok: false, reason: 'ALREADY_SWITCHING' };
      },
    },
    attempts: 3,
    retryDelayMs: 1,
    logger: silent,
  });
  const result = await handler({ id: 'a1', pairId: 'p1' });
  assert.equal(result.reason, 'ALREADY_SWITCHING');
  assert.equal(calls.length, 1);
});

test('T2 自动故障切换：健康检查 unhealthy 触发 controller 换角并停旧 A', async () => {
  const pool = makePool();
  const stopped = [];
  const controller = new HotStandbySwitchController({
    pool,
    clientFor: async (instance) => ({ id: instance.id }),
    taskTracker: { waitForIdle: async () => true, inFlightCount: () => 0 },
    processes: {
      isRunning: () => true,
      stop: async (instance) => { stopped.push(instance.id); },
    },
    provider: 'local-ninfer',
    model: 'qwen4-35b-a3b',
    handoff: async () => ({
      ok: true, sessionId: 's1', followEventCount: 1, authoritative: 'target',
    }),
    healthCheck: async () => true,
    quietMs: 0,
    logger: silent,
  });
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async (instance) => instance.id !== 'a1',
    failureThreshold: 1,
    onActiveUnhealthy: createFailoverHandler({
      controller, attempts: 2, retryDelayMs: 1, logger: silent,
    }),
    logger: silent,
  });
  await monitor.checkOnce();
  assert.equal(pool.roleOf('b1'), 'active');
  assert.equal(pool.roleOf('a1'), 'standby');
  assert.deepEqual(stopped, ['a1']);
  assert.equal(controller.status().lastSwitch.kind, 'failover');
});

test('T2 后台监控：start 按间隔探测，stop 后不再探测', async () => {
  const pool = makePool();
  let probes = 0;
  const monitor = new HotStandbyHealthMonitor({
    pool,
    probe: async () => { probes += 1; return true; },
    intervalMs: 10,
    logger: silent,
  });
  monitor.start();
  await new Promise((resolve) => setTimeout(resolve, 45));
  await monitor.stop();
  assert.equal(probes > 0, true);
  const afterStop = probes;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(probes, afterStop);
  assert.equal(monitor.status().running, false);
});
