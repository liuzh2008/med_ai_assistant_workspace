import test from 'node:test';
import assert from 'node:assert/strict';

import { SingleActiveGate } from '../slot-gate.mjs';

test('单实例只能占用一次，release 幂等', () => {
  const gate = new SingleActiveGate(['a1']);
  assert.equal(gate.capacity, 1);
  assert.equal(gate.isFree('a1'), true);
  const release = gate.tryAcquire('a1', 'task-1');
  assert.equal(typeof release, 'function');
  assert.equal(gate.isFree('a1'), false);
  assert.equal(gate.tryAcquire('a1', 'task-2'), null);
  release();
  release();
  assert.equal(gate.isFree('a1'), true);
  const again = gate.tryAcquire('a1', 'task-3');
  assert.equal(typeof again, 'function');
  assert.equal(gate.isFree('a1'), false);
  again();
});

test('未知实例不可占用，全局容量等于活跃实例数', () => {
  const gate = new SingleActiveGate(['a1', 'a2']);
  assert.equal(gate.capacity, 2);
  assert.equal(gate.tryAcquire('b1'), null);
  const releases = ['a1', 'a2'].map((id) => gate.tryAcquire(id));
  assert.equal(gate.busyCount, 2);
  assert.equal(gate.tryAcquire('a1'), null);
  assert.deepEqual(gate.freeInstances(), []);
  assert.equal(gate.freeInstances(['a1', 'a2', 'missing']).length, 0);
  releases.forEach((release) => release());
  assert.equal(gate.busyCount, 0);
});

test('并发抢占同一实例只有一个成功', async () => {
  const gate = new SingleActiveGate(['a1']);
  const attempts = await Promise.all(Array.from({ length: 20 }, (_, index) => Promise.resolve()
    .then(() => gate.tryAcquire('a1', `task-${index}`))));
  assert.equal(attempts.filter(Boolean).length, 1);
});

test('构造校验：空/重复 id 拒绝', () => {
  assert.throws(() => new SingleActiveGate([]), /不能为空/);
  assert.throws(() => new SingleActiveGate(['a', 'a']), /不能重复/);
  assert.throws(() => new SingleActiveGate([' ']), /不能为空/);
});
