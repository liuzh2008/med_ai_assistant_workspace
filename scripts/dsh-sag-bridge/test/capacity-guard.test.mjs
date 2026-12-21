import test from 'node:test';
import assert from 'node:assert/strict';

import { CapacityGuard, sampleResources } from '../capacity-guard.mjs';

const silent = { info() {}, warn() {}, error() {} };

test('T3 资源采样：内存与磁盘按阈值口径计算', () => {
  const sample = sampleResources({
    memoryUsage: () => ({ rss: 1000, heapUsed: 400 }),
    statfs: () => ({ bsize: 4096, blocks: 1000, bavail: 200 }),
    diskPath: 'D:/dsh-home',
    instanceMemoryBytes: { a1: 500 },
  });
  assert.equal(sample.workerMemoryBytes, 1000);
  assert.equal(sample.heapUsedBytes, 400);
  assert.equal(sample.diskPath, 'D:/dsh-home');
  assert.equal(sample.diskFreeBytes, 200 * 4096);
  assert.equal(sample.diskTotalBytes, 1000 * 4096);
  assert.equal(sample.diskFreeRatio, 0.2);
  assert.deepEqual(sample.instanceMemoryBytes, { a1: 500 });
});

test('T3 容量守卫：内存/磁盘/实例超限时产生告警与压力回调', async () => {
  const alerts = [];
  const pressures = [];
  const guard = new CapacityGuard({
    sample: () => ({
      workerMemoryBytes: 900,
      diskFreeBytes: 100,
      diskTotalBytes: 10_000,
      instanceMemoryBytes: { a1: 500 },
    }),
    thresholds: { workerMemoryBytes: 800, diskFreeBytes: 200, instanceMemoryBytes: 400 },
    alertSink: (alert) => alerts.push(alert),
    onPressure: (violations) => { pressures.push(violations); },
    logger: silent,
  });
  const result = await guard.checkOnce();
  assert.equal(result.ok, false);
  const kinds = result.violations.map((violation) => violation.kind).sort();
  assert.deepEqual(kinds, ['disk-free', 'instance-memory', 'worker-memory']);
  const instanceViolation = result.violations.find((violation) => violation.kind === 'instance-memory');
  assert.equal(instanceViolation.instanceId, 'a1');
  assert.equal(alerts.some((alert) => alert.event === 'capacity.pressure'), true);
  assert.equal(pressures.length, 1);
  const status = guard.status();
  assert.equal(status.lastResult.ok, false);
});

test('T3 容量守卫：未超限时 ok 且无告警/无压力回调', async () => {
  const alerts = [];
  const pressures = [];
  const guard = new CapacityGuard({
    sample: () => ({
      workerMemoryBytes: 100,
      diskFreeBytes: 5000,
      diskTotalBytes: 10_000,
      instanceMemoryBytes: { a1: 100 },
    }),
    thresholds: { workerMemoryBytes: 800, diskFreeBytes: 200, instanceMemoryBytes: 400 },
    alertSink: (alert) => alerts.push(alert),
    onPressure: (violations) => { pressures.push(violations); },
    logger: silent,
  });
  const result = await guard.checkOnce();
  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
  assert.equal(alerts.length, 0);
  assert.equal(pressures.length, 0);
});

test('T3 容量守卫：同签名持续超限不重复触发回调（冷却）', async () => {
  const alerts = [];
  const pressures = [];
  const guard = new CapacityGuard({
    sample: () => ({ workerMemoryBytes: 900, diskFreeBytes: 5000, diskTotalBytes: 10_000 }),
    thresholds: { workerMemoryBytes: 800 },
    pressureCooldownMs: 60_000,
    alertSink: (alert) => alerts.push(alert),
    onPressure: (violations) => { pressures.push(violations); },
    logger: silent,
  });
  await guard.checkOnce();
  await guard.checkOnce();
  assert.equal(pressures.length, 1);
  assert.equal(alerts.filter((alert) => alert.event === 'capacity.pressure').length, 1);
});

test('T3 容量守卫：采样异常显式记为 failure，不抛出', async () => {
  const guard = new CapacityGuard({
    sample: async () => { throw new Error('statfs failed'); },
    logger: silent,
  });
  const result = await guard.checkOnce();
  assert.equal(result.ok, false);
  assert.equal(result.violations[0].kind, 'sample-failed');
  assert.match(result.violations[0].detail, /statfs failed/);
});

test('T3 后台容量监控：start/stop 控制采样', async () => {
  let samples = 0;
  const guard = new CapacityGuard({
    sample: () => {
      samples += 1;
      return { workerMemoryBytes: 1, diskFreeBytes: 1, diskTotalBytes: 2 };
    },
    intervalMs: 10,
    logger: silent,
  });
  guard.start();
  await new Promise((resolve) => setTimeout(resolve, 40));
  await guard.stop();
  assert.equal(samples > 0, true);
  const after = samples;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(samples, after);
});
