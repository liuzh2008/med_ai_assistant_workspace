import test from 'node:test';
import assert from 'node:assert/strict';

import { DSHInstancePool } from '../instance-pool.mjs';

function pair(pairId, portBase) {
  return [
    { id: `a-${pairId}`, role: 'active', pairId, url: `http://127.0.0.1:${portBase}/?token=a`, home: `/tmp/${pairId}-a` },
    { id: `b-${pairId}`, role: 'standby', pairId, url: `http://127.0.0.1:${portBase + 1}/?token=b`, home: `/tmp/${pairId}-b` },
  ];
}

test('1 活跃 + 1 热备：角色、配对与 standby 不参与业务', () => {
  const pool = new DSHInstancePool({ instances: pair('p1', 3100) });
  assert.deepEqual(pool.activeInstances().map((i) => i.id), ['a-p1']);
  assert.deepEqual(pool.standbyInstances().map((i) => i.id), ['b-p1']);
  assert.equal(pool.roleOf('a-p1'), 'active');
  assert.equal(pool.roleOf('b-p1'), 'standby');
  assert.deepEqual(pool.pairs(), [{ pairId: 'p1', active: 'a-p1', standby: 'b-p1' }]);
  assert.equal(pool.pairOf('a-p1').length, 2);
});

test('N=2 时维护两对 A/B 实例', () => {
  const pool = new DSHInstancePool({
    instances: [...pair('p1', 3100), ...pair('p2', 3110)],
  });
  assert.equal(pool.activeInstances().length, 2);
  assert.equal(pool.standbyInstances().length, 2);
  assert.deepEqual(pool.snapshot().active.sort(), ['a-p1', 'a-p2']);
  assert.deepEqual(pool.snapshot().standby.sort(), ['b-p1', 'b-p2']);
});

test('配对缺 A/缺 B 或同对共享 DSH_HOME 时拒绝', () => {
  assert.throws(() => new DSHInstancePool({
    instances: [{ id: 'a1', role: 'active', pairId: 'p1', url: 'http://x?token=1' }],
  }), /恰好包含 1 个 active 和 1 个 standby/);
  assert.throws(() => new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://x?token=1', home: '/same' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://y?token=2', home: '/same' },
    ],
  }), /同一 DSH_HOME 不能给多个实例使用/);
});

test('url 重复错误不回显含 bootstrap token 的地址', () => {
  const tokenUrl = 'http://127.0.0.1:3100/?token=SECRET-TOKEN';
  assert.throws(() => new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: tokenUrl, home: '/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: tokenUrl, home: '/b1' },
    ],
  }), (error) => {
    assert.match(error.message, /实例 url 重复/);
    assert.equal(error.message.includes('SECRET-TOKEN'), false);
    return true;
  });
});

test('id/url 重复或非法角色显式失败', () => {
  assert.throws(() => new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://x?token=1' },
      { id: 'a1', role: 'standby', pairId: 'p1', url: 'http://y?token=2' },
    ],
  }), /实例 id 重复/);
  assert.throws(() => new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'primary', pairId: 'p1', url: 'http://x?token=1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://y?token=2' },
    ],
  }), /role 只能是 active 或 standby/);
  assert.throws(() => new DSHInstancePool({ instances: [] }), /实例池不能为空/);
});

test('fromEnv 解析 JSON 数组，缺少/非法 JSON 显式失败', () => {
  const pool = DSHInstancePool.fromEnv({ BRIDGE_INSTANCES: JSON.stringify(pair('p1', 3200)) });
  assert.equal(pool.pairs().length, 1);
  assert.throws(() => DSHInstancePool.fromEnv({}), /缺少 BRIDGE_INSTANCES/);
  assert.throws(() => DSHInstancePool.fromEnv({ BRIDGE_INSTANCES: '{bad' }), /不是合法 JSON/);
});
