import test from 'node:test';
import assert from 'node:assert/strict';
import { HealthMonitor, probeNodeHealth } from '../health.mjs';
import { NodeRegistry } from '../node-registry.mjs';
import { startFakeUpstream } from '../fake-upstream.mjs';
import { sleep } from './helpers.mjs';

const nodeA = {
  id: 'a',
  poolId: 'dsh',
  model: 'qwen4-35b-a3b',
  baseURL: 'http://127.0.0.1:1/v1',
  contextWindow: 131072,
  maxConcurrency: 1,
  weight: 1,
  enabled: true,
  healthPath: '/models',
  apiKeyEnv: null,
};

test('健康检查：节点剔除与恢复只在状态变化时通知调度器', async () => {
  const registry = new NodeRegistry([nodeA]);
  const events = [];
  let healthy = true;
  const monitor = new HealthMonitor({
    registry,
    probe: async () => healthy,
    onStateChange: (id, ok) => events.push([id, ok]),
  });
  await monitor.checkOnce();
  assert.deepEqual(events, []);
  healthy = false;
  await monitor.checkOnce();
  assert.deepEqual(events, [['a', false]]);
  await monitor.checkOnce();
  assert.deepEqual(events, [['a', false]]);
  healthy = true;
  await monitor.checkOnce();
  assert.deepEqual(events, [['a', false], ['a', true]]);
});

test('健康检查：探测抛错视为失败，禁用的节点不探测', async () => {
  const disabled = { ...nodeA, id: 'b', enabled: false };
  const registry = new NodeRegistry([nodeA, disabled]);
  let probes = 0;
  const monitor = new HealthMonitor({
    registry,
    probe: async () => {
      probes += 1;
      throw new Error('probe failed');
    },
  });
  await monitor.checkOnce();
  assert.equal(probes, 1);
  assert.equal(registry.isHealthy('a'), false);
  assert.equal(registry.isHealthy('b'), false);
});

test('健康检查：start 立即探测并周期运行，stop 后停止', async () => {
  const registry = new NodeRegistry([nodeA]);
  let probes = 0;
  const monitor = new HealthMonitor({
    registry,
    intervalMs: 10,
    probe: async () => {
      probes += 1;
      return true;
    },
  });
  monitor.start();
  await sleep(45);
  monitor.stop();
  assert.ok(probes >= 2);
  const count = probes;
  await sleep(30);
  assert.equal(probes, count);
  await monitor.checkOnce();
  assert.equal(probes, count);
});

test('真实 HTTP 健康探测：200 健康、500 不健康、携带 Bearer Key', async () => {
  const upstream = await startFakeUpstream();
  try {
    const node = {
      baseURL: upstream.baseURL,
      healthPath: '/models',
      apiKeyEnv: 'FAKE_NINFER_KEY',
    };
    assert.equal(await probeNodeHealth(node, {
      env: { FAKE_NINFER_KEY: 'test-key' },
      timeoutMs: 1000,
    }), true);
    upstream.state.healthStatus = 500;
    assert.equal(await probeNodeHealth(node, {
      env: {},
      timeoutMs: 1000,
    }), false);
  } finally {
    await upstream.close();
  }
});
