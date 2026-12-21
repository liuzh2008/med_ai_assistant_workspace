import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DSHInstancePool,
  planActiveInstances,
  planPairTopology,
} from '../instance-pool.mjs';

function pair(pairId, portBase) {
  return [
    { id: `a-${pairId}`, role: 'active', pairId, url: `http://127.0.0.1:${portBase}/?token=a`, home: `/tmp/${pairId}-a` },
    { id: `b-${pairId}`, role: 'standby', pairId, url: `http://127.0.0.1:${portBase + 1}/?token=b`, home: `/tmp/${pairId}-b` },
  ];
}

test('T0-1 独立端口：同 host:port 不同 token 也必须拒绝，错误不回显 token', () => {
  assert.throws(() => new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3100/?token=SECRET-A', home: '/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3100/?token=SECRET-B', home: '/b1' },
    ],
  }), (error) => {
    assert.match(error.message, /端口重复/);
    assert.equal(error.message.includes('SECRET'), false);
    return true;
  });
  const pool = new DSHInstancePool({ instances: pair('p1', 3100) });
  assert.equal(pool.all().length, 2);
});

test('T0-1 角色原子交换：每对始终恰有 1 个 active，交换后路由翻转', () => {
  const pool = new DSHInstancePool({ instances: [...pair('p1', 3100), ...pair('p2', 3110)] });
  const swapped = pool.swapRoles('p1');
  assert.deepEqual(swapped, { pairId: 'p1', active: 'b-p1', standby: 'a-p1' });
  assert.equal(pool.activeInstances().length, 2);
  assert.deepEqual(pool.snapshot().active.sort(), ['a-p2', 'b-p1']);
  assert.deepEqual(pool.snapshot().standby.sort(), ['a-p1', 'b-p2']);
  assert.throws(() => pool.swapRoles('missing'), /配对不存在/);
});

test('T0-1 替换热备实例：仍满足 1+1，拒绝共享 home/端口', () => {
  const pool = new DSHInstancePool({ instances: pair('p1', 3100) });
  pool.replaceInstance('b-p1', {
    id: 'c-p1', role: 'standby', pairId: 'p1',
    url: 'http://127.0.0.1:3105/?token=c', home: '/tmp/p1-c',
  });
  assert.deepEqual(pool.snapshot().active, ['a-p1']);
  assert.deepEqual(pool.snapshot().standby, ['c-p1']);
  assert.equal(pool.get('b-p1'), null);
  assert.throws(() => pool.replaceInstance('c-p1', {
    id: 'c2', role: 'standby', pairId: 'p1',
    url: 'http://127.0.0.1:3100/?token=c2', home: '/tmp/p1-c2',
  }), /端口重复/);
  assert.throws(() => pool.replaceInstance('c-p1', {
    id: 'c3', role: 'standby', pairId: 'p1',
    url: 'http://127.0.0.1:3106/?token=c3', home: '/tmp/p1-a',
  }), /同一 DSH_HOME 不能给多个实例使用/);
  assert.throws(() => pool.replaceInstance('missing', {
    id: 'c4', role: 'standby', pairId: 'p1',
    url: 'http://127.0.0.1:3107/?token=c4', home: '/tmp/p1-c4',
  }), /实例不存在/);
});

test('T1 自动配对：按顺序两两成对并分配 active/standby', () => {
  const endpoints = [
    { id: 'e1', url: 'http://127.0.0.1:3201/?token=1', home: '/h1' },
    { id: 'e2', url: 'http://127.0.0.1:3202/?token=2', home: '/h2' },
    { id: 'e3', url: 'http://127.0.0.1:3203/?token=3', home: '/h3' },
    { id: 'e4', url: 'http://127.0.0.1:3204/?token=4', home: '/h4' },
  ];
  const pool = DSHInstancePool.fromEndpoints(endpoints);
  assert.equal(pool.pairs().length, 2);
  assert.deepEqual(pool.pairs()[0], { pairId: 'p1', active: 'e1', standby: 'e2' });
  assert.deepEqual(pool.pairs()[1], { pairId: 'p2', active: 'e3', standby: 'e4' });
  assert.throws(() => DSHInstancePool.fromEndpoints(endpoints.slice(0, 3)), /偶数/);
  assert.deepEqual(pool.capacity(), { pairs: 2, active: 2, standby: 2, total: 4 });
});

test('T1 容量口径：按 60 床/活跃实例形成 N 对', () => {
  assert.equal(planActiveInstances({ beds: 60 }), 1);
  assert.equal(planActiveInstances({ beds: 61 }), 2);
  assert.equal(planActiveInstances({ beds: 2000 }), 34);
  assert.deepEqual(planPairTopology({ beds: 2000 }), { active: 34, pairs: 34, total: 68 });
  assert.throws(() => planActiveInstances({ beds: 0 }), /床位/);
  assert.throws(() => planActiveInstances({ beds: 10, bedsPerActive: 0 }), /每活跃实例床位数/);
});
