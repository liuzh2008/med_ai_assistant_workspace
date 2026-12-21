import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeRegistry } from '../node-registry.mjs';

const nodeA = {
  id: 'a',
  poolId: 'dsh',
  model: 'qwen4-35b-a3b',
  baseURL: 'http://127.0.0.1:1/v1',
  contextWindow: 131072,
  maxConcurrency: 1,
  weight: 1,
  enabled: true,
};
const nodeB = { ...nodeA, id: 'b', poolId: 'other', enabled: false };

test('节点注册表初始健康状态遵从未启用标记', () => {
  const registry = new NodeRegistry([nodeA, nodeB]);
  assert.equal(registry.isHealthy('a'), true);
  assert.equal(registry.isHealthy('b'), false);
  assert.equal(registry.isHealthy('missing'), false);
  assert.equal(registry.get('a').id, 'a');
  assert.equal(registry.get('missing'), null);
  assert.equal(registry.list().length, 2);
  assert.deepEqual(registry.nodesInPool('dsh').map((node) => node.id), ['a']);
});

test('连续失败达到阈值后剔除节点，连续成功达到阈值后恢复', () => {
  const registry = new NodeRegistry([nodeA], { unhealthyThreshold: 2, healthyThreshold: 2 });
  assert.equal(registry.recordFailure('a'), false);
  assert.equal(registry.isHealthy('a'), true);
  assert.equal(registry.recordFailure('a'), true);
  assert.equal(registry.isHealthy('a'), false);
  assert.equal(registry.recordFailure('a'), false);
  assert.equal(registry.recordSuccess('a'), false);
  assert.equal(registry.isHealthy('a'), false);
  assert.equal(registry.recordSuccess('a'), true);
  assert.equal(registry.isHealthy('a'), true);
});

test('默认阈值下一次失败即剔除、一次成功即恢复', () => {
  const registry = new NodeRegistry([nodeA]);
  assert.equal(registry.recordFailure('a'), true);
  assert.equal(registry.isHealthy('a'), false);
  assert.equal(registry.recordSuccess('a'), true);
  assert.equal(registry.isHealthy('a'), true);
});

test('未知节点与异常阈值不影响注册表', () => {
  const registry = new NodeRegistry([nodeA], { unhealthyThreshold: 0, healthyThreshold: 'x' });
  assert.equal(registry.unhealthyThreshold, 1);
  assert.equal(registry.healthyThreshold, 1);
  assert.equal(registry.recordSuccess('missing'), false);
  assert.equal(registry.recordFailure('missing'), false);
});

test('snapshot 只输出运行状态字段，不包含 API Key 配置值', () => {
  const withKey = { ...nodeA, apiKeyEnv: 'NINFER_GATEWAY_KEY' };
  const registry = new NodeRegistry([withKey]);
  registry.recordFailure('a');
  const snapshot = registry.snapshot();
  assert.equal(snapshot[0].id, 'a');
  assert.equal(snapshot[0].healthy, false);
  assert.equal(snapshot[0].consecutiveFailures, 1);
  assert.equal(snapshot[0].apiKeyEnv, undefined);
  assert.equal(snapshot[0].baseURL, undefined);
  assert.ok(snapshot[0].lastFailureAt > 0);
});
