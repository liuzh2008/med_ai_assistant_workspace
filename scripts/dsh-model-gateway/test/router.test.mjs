import test from 'node:test';
import assert from 'node:assert/strict';
import { WeightedSelector, isNodeEligible, selectEligibleNodes } from '../router.mjs';

const nodeA = { id: 'a', poolId: 'dsh', model: 'qwen4-35b-a3b', contextWindow: 131072, weight: 3 };
const nodeB = { id: 'b', poolId: 'dsh', model: 'qwen4-35b-a3b', contextWindow: 65536, weight: 1 };
const nodeOtherPool = { id: 'c', poolId: 'other', model: 'qwen4-35b-a3b', contextWindow: 131072, weight: 1 };

test('节点能力匹配：模型池、模型、上下文、健康与排除列表', () => {
  const healthy = () => true;
  assert.equal(isNodeEligible(nodeA, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 100000,
    isHealthy: healthy,
  }), true);
  assert.equal(isNodeEligible(nodeA, {
    poolId: 'dsh',
    model: 'other-model',
    requiredContext: 0,
    isHealthy: healthy,
  }), false);
  assert.equal(isNodeEligible(nodeA, {
    poolId: 'missing',
    model: 'qwen4-35b-a3b',
    requiredContext: 0,
    isHealthy: healthy,
  }), false);
  assert.equal(isNodeEligible(nodeB, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 100000,
    isHealthy: healthy,
  }), false);
  assert.equal(isNodeEligible(nodeA, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 0,
    isHealthy: (id) => id !== 'a',
  }), false);
  assert.equal(isNodeEligible(nodeA, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 0,
    isHealthy: healthy,
    excludeNodeIds: new Set(['a']),
  }), false);
  assert.equal(isNodeEligible({ ...nodeA, enabled: false }, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 0,
    isHealthy: healthy,
  }), false);
});

test('候选节点只保留符合条件的节点', () => {
  const nodes = [nodeA, nodeB, nodeOtherPool];
  const selected = selectEligibleNodes(nodes, {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    requiredContext: 70000,
    isHealthy: (id) => id === 'a' || id === 'c',
  });
  assert.deepEqual(selected.map((node) => node.id), ['a']);
  assert.deepEqual(selectEligibleNodes([], {
    poolId: 'dsh',
    model: 'qwen4-35b-a3b',
    isHealthy: () => true,
  }), []);
});

test('平滑加权轮询按 3:1 分配', () => {
  const selector = new WeightedSelector();
  const counts = { a: 0, b: 0 };
  for (let index = 0; index < 8; index += 1) {
    const selected = selector.pick([nodeA, nodeB], 'dsh');
    counts[selected.id] += 1;
  }
  assert.deepEqual(counts, { a: 6, b: 2 });
  assert.equal(selector.pick([], 'dsh'), null);
  assert.equal(selector.pick([nodeA], 'dsh').id, 'a');
});

test('权重状态按模型池隔离，并可在重置后恢复', () => {
  const selector = new WeightedSelector();
  assert.equal(selector.pick([nodeA, nodeB], 'p1').id, 'a');
  assert.equal(selector.pick([nodeOtherPool, nodeB], 'p2').id, 'c');
  assert.equal(selector.pick([nodeA, nodeB], 'p1').id, 'a');
  selector.reset();
  assert.equal(selector.pick([nodeA, nodeB], 'p1').id, 'a');
});

test('非法权重回退为 1，不产生 NaN', () => {
  const selector = new WeightedSelector();
  const badWeight = { ...nodeA, weight: 0 };
  const selected = selector.pick([badWeight, { ...nodeB, weight: Number.NaN }], 'dsh');
  assert.ok(selected === badWeight || selected.id === 'b');
});
