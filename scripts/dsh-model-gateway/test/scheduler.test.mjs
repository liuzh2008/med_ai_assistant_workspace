import test from 'node:test';
import assert from 'node:assert/strict';
import { GatewayScheduler } from '../scheduler.mjs';
import { NodeRegistry } from '../node-registry.mjs';
import { makeConfig, makeNode, makePool, sleep } from './helpers.mjs';

function setup({ nodes, pools, defaults } = {}) {
  const config = makeConfig({
    nodes: nodes || [makeNode()],
    pools: pools || [makePool()],
    defaults,
  });
  const registry = new NodeRegistry(config.nodes, config.defaults);
  const scheduler = new GatewayScheduler({
    nodes: config.nodes,
    pools: config.pools,
    priorities: config.priorities,
    defaults: config.defaults,
    registry,
  });
  return { config, registry, scheduler };
}

test('并发槽位：上限为 1 时不超卖，释放后队列接管', async () => {
  const { scheduler } = setup({ nodes: [makeNode({ maxConcurrency: 1 })] });
  const first = await scheduler.acquire({ poolId: 'dsh' });
  let secondResolved = false;
  const secondPromise = scheduler.acquire({ poolId: 'dsh' }).then((lease) => {
    secondResolved = true;
    return lease;
  });
  await sleep(10);
  assert.equal(secondResolved, false);
  assert.equal(scheduler.stats().nodes.a.running, 1);
  first.release();
  const second = await secondPromise;
  assert.equal(secondResolved, true);
  assert.equal(scheduler.stats().nodes.a.running, 1);
  second.release();
});

test('同优先级按 FIFO 排队', async () => {
  const { scheduler } = setup();
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  const order = [];
  const p1 = scheduler.acquire({ poolId: 'dsh' }).then((lease) => {
    order.push(1);
    return lease;
  });
  const p2 = scheduler.acquire({ poolId: 'dsh' }).then((lease) => {
    order.push(2);
    return lease;
  });
  await sleep(5);
  blocker.release();
  const first = await p1;
  assert.deepEqual(order, [1]);
  let secondResolved = false;
  p2.then(() => { secondResolved = true; });
  await sleep(5);
  assert.equal(secondResolved, false);
  first.release();
  const second = await p2;
  assert.deepEqual(order, [1, 2]);
  second.release();
});

test('高优先级先于排队中的低优先级获得槽位，且不抢占运行中请求', async () => {
  const { scheduler } = setup({ nodes: [makeNode({ maxConcurrency: 1 })] });
  const blocker = await scheduler.acquire({ poolId: 'dsh', priority: 'normal' });
  const order = [];
  const low = scheduler.acquire({ poolId: 'dsh', priority: 'low' }).then((lease) => {
    order.push('low');
    return lease;
  });
  const high = scheduler.acquire({ poolId: 'dsh', priority: 'high' }).then((lease) => {
    order.push('high');
    return lease;
  });
  await sleep(5);
  const stats = scheduler.stats();
  assert.equal(stats.nodes.a.running, 1);
  assert.equal(stats.pools.dsh.queueLength, 2);
  blocker.release();
  const highLease = await high;
  assert.equal(order[0], 'high');
  assert.equal(scheduler.stats().pools.dsh.queueLength, 1);
  highLease.release();
  const lowLease = await low;
  assert.deepEqual(order, ['high', 'low']);
  lowLease.release();
});

test('优先级配额限制并发，但不阻塞其他优先级', async () => {
  const { scheduler } = setup({
    nodes: [makeNode({ maxConcurrency: 2 })],
    pools: [makePool({
      quotas: {
        high: { maxConcurrent: null, maxQueued: 20 },
        normal: { maxConcurrent: 1, maxQueued: 20 },
        low: { maxConcurrent: null, maxQueued: 20 },
      },
    })],
  });
  const normal1 = await scheduler.acquire({ poolId: 'dsh', priority: 'normal' });
  let normal2Resolved = false;
  const normal2Promise = scheduler.acquire({ poolId: 'dsh', priority: 'normal' }).then((lease) => {
    normal2Resolved = true;
    return lease;
  });
  await sleep(10);
  assert.equal(normal2Resolved, false);
  assert.equal(scheduler.stats().nodes.a.running, 1);
  const high = await scheduler.acquire({ poolId: 'dsh', priority: 'high' });
  assert.equal(scheduler.stats().nodes.a.running, 2);
  normal1.release();
  const normal2 = await normal2Promise;
  assert.equal(normal2Resolved, true);
  high.release();
  normal2.release();
});

test('排队超时返回 429 queue_timeout 并清理队列', async () => {
  const { scheduler } = setup();
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', timeoutMs: 20 }),
    (error) => error.code === 'queue_timeout' && error.status === 429,
  );
  assert.equal(scheduler.stats().pools.dsh.queueLength, 0);
  blocker.release();
});

test('排队中的客户端取消：移除队列并返回 499 client_closed', async () => {
  const { scheduler } = setup();
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  const controller = new AbortController();
  const pending = scheduler.acquire({
    poolId: 'dsh',
    signal: controller.signal,
    timeoutMs: 1000,
  });
  controller.abort();
  await assert.rejects(
    pending,
    (error) => error.code === 'client_closed' && error.status === 499,
  );
  assert.equal(scheduler.stats().pools.dsh.queueLength, 0);
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', signal: alreadyAborted.signal }),
    (error) => error.code === 'client_closed',
  );
  blocker.release();
});

test('队列上限返回 429 queue_full', async () => {
  const { scheduler } = setup({
    pools: [makePool({
      quotas: {
        high: { maxConcurrent: null, maxQueued: 20 },
        normal: { maxConcurrent: null, maxQueued: 1 },
        low: { maxConcurrent: null, maxQueued: 20 },
      },
    })],
  });
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  const queued = scheduler.acquire({ poolId: 'dsh', timeoutMs: 1000 });
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh' }),
    (error) => error.code === 'queue_full' && error.status === 429,
  );
  blocker.release();
  const lease = await queued;
  lease.release();
});

test('能力匹配：上下文不足的节点被排除，全部不足时拒绝', async () => {
  const { scheduler } = setup({
    nodes: [
      makeNode({ id: 'small', contextWindow: 1024, maxConcurrency: 1 }),
      makeNode({ id: 'big', contextWindow: 8192, maxConcurrency: 1 }),
    ],
    pools: [makePool({ contextWindow: 8192, maxTokens: 1024 })],
  });
  const lease = await scheduler.acquire({ poolId: 'dsh', requiredContext: 2000 });
  assert.equal(lease.nodeId, 'big');
  lease.release();
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', requiredContext: 9000 }),
    (error) => error.code === 'context_window_exceeded' && error.status === 400,
  );
});

test('健康节点优先，故障节点剔除，恢复后接管排队请求', async () => {
  const { scheduler, registry } = setup({
    nodes: [makeNode({ id: 'a' }), makeNode({ id: 'b' })],
  });
  registry.recordFailure('b');
  const first = await scheduler.acquire({ poolId: 'dsh' });
  assert.equal(first.nodeId, 'a');
  const pending = scheduler.acquire({ poolId: 'dsh' });
  await sleep(5);
  assert.equal(scheduler.stats().pools.dsh.queueLength, 1);
  registry.recordSuccess('b');
  scheduler.notifyNodeStateChanged();
  const second = await pending;
  assert.equal(second.nodeId, 'b');
  first.release();
  second.release();
});

test('没有健康节点时立即返回 503，不排队', async () => {
  const { scheduler, registry } = setup({
    nodes: [makeNode({ id: 'a' }), makeNode({ id: 'b' })],
  });
  registry.recordFailure('a');
  registry.recordFailure('b');
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh' }),
    (error) => error.code === 'no_available_node' && error.status === 503,
  );
  assert.equal(scheduler.stats().pools.dsh.queueLength, 0);
});

test('模型池没有节点时返回 503 而不是上下文错误', async () => {
  const { scheduler } = setup({
    pools: [
      makePool({ id: 'dsh', model: 'qwen4-35b-a3b' }),
      makePool({ id: 'aux', model: 'aux-model' }),
    ],
    nodes: [makeNode({ id: 'c', pool: 'aux' })],
  });
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh' }),
    (error) => error.code === 'no_available_node' && error.status === 503,
  );
});

test('加权轮询按权重分配节点', async () => {
  const { scheduler } = setup({
    nodes: [makeNode({ id: 'a', weight: 3 }), makeNode({ id: 'b', weight: 1 })],
  });
  const counts = { a: 0, b: 0 };
  for (let index = 0; index < 8; index += 1) {
    const lease = await scheduler.acquire({ poolId: 'dsh' });
    counts[lease.nodeId] += 1;
    lease.release();
  }
  assert.deepEqual(counts, { a: 6, b: 2 });
});

test('全局排队字节预算与总条数预算', async () => {
  const { scheduler } = setup({
    defaults: { maxQueuedBytes: 10, maxQueuedRequests: 10 },
  });
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  const queuedLarge = scheduler.acquire({
    poolId: 'dsh',
    requestBytes: 8,
    timeoutMs: 1000,
  });
  await sleep(5);
  assert.equal(scheduler.stats().queue.requests, 1);
  assert.equal(scheduler.stats().queue.bytes, 8);
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', requestBytes: 3 }),
    (error) => error.code === 'queue_full' && /字节/.test(error.message),
  );
  const queuedSmall = scheduler.acquire({
    poolId: 'dsh',
    requestBytes: 2,
    timeoutMs: 1000,
  });
  await sleep(5);
  assert.equal(scheduler.stats().queue.bytes, 10);
  blocker.release();
  const first = await queuedLarge;
  first.release();
  const second = await queuedSmall;
  second.release();
  assert.equal(scheduler.stats().queue.bytes, 0);
  assert.equal(scheduler.stats().queue.requests, 0);

  const limited = setup({ defaults: { maxQueuedRequests: 1, maxQueuedBytes: 1000 } });
  const busy = await limited.scheduler.acquire({ poolId: 'dsh' });
  const one = limited.scheduler.acquire({
    poolId: 'dsh',
    priority: 'normal',
    requestBytes: 1,
    timeoutMs: 1000,
  });
  await sleep(5);
  await assert.rejects(
    limited.scheduler.acquire({ poolId: 'dsh', priority: 'high', requestBytes: 1 }),
    (error) => error.code === 'queue_full' && /总数/.test(error.message),
  );
  busy.release();
  const lease = await one;
  lease.release();
});

test('跨模型池调度相互隔离：一个池占满不影响另一个池', async () => {
  const { scheduler } = setup({
    pools: [
      makePool({ id: 'dsh', model: 'qwen4-35b-a3b' }),
      makePool({ id: 'aux', model: 'aux-model' }),
    ],
    nodes: [
      makeNode({ id: 'a', pool: 'dsh' }),
      makeNode({ id: 'c', pool: 'aux' }),
    ],
  });
  const dsh = await scheduler.acquire({ poolId: 'dsh' });
  assert.equal(dsh.nodeId, 'a');
  const aux = await scheduler.acquire({ poolId: 'aux' });
  assert.equal(aux.nodeId, 'c');
  const dshPending = scheduler.acquire({ poolId: 'dsh', timeoutMs: 1000 });
  await sleep(5);
  assert.equal(scheduler.stats().pools.dsh.queueLength, 1);
  dsh.release();
  const next = await dshPending;
  next.release();
  aux.release();
});

test('非法参数与关闭行为', async () => {
  const { scheduler } = setup({ nodes: [makeNode({ maxConcurrency: 1 })] });
  await assert.rejects(
    scheduler.acquire({ poolId: 'missing' }),
    (error) => error.code === 'unknown_pool',
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', priority: 'urgent' }),
    (error) => error.code === 'unknown_priority',
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', priority: 'constructor' }),
    (error) => error.code === 'unknown_priority',
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', requiredContext: -1 }),
    (error) => error.code === 'invalid_required_context',
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', requestBytes: -1 }),
    (error) => error.code === 'invalid_request_bytes',
  );
  const blocker = await scheduler.acquire({ poolId: 'dsh' });
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', timeoutMs: -1 }),
    (error) => error.code === 'invalid_queue_timeout',
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh', timeoutMs: 0 }),
    (error) => error.code === 'queue_timeout',
  );
  const pending = scheduler.acquire({ poolId: 'dsh', timeoutMs: 1000 });
  await sleep(5);
  scheduler.close();
  await assert.rejects(
    pending,
    (error) => error.code === 'gateway_closed' && error.status === 503,
  );
  await assert.rejects(
    scheduler.acquire({ poolId: 'dsh' }),
    (error) => error.code === 'gateway_closed',
  );
  blocker.release();
});
