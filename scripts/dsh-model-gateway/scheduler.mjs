/**
 * 容量调度器：节点槽位 + 模型池优先级配额 + 排队（高优先级先、同优先级 FIFO）。
 * 不预占运行中请求，不修改上游 Prompt。
 */

import { GatewayError } from './errors.mjs';
import { WeightedSelector, isNodeEligible } from './router.mjs';

function compareJobs(left, right) {
  if (left.priorityLevel !== right.priorityLevel) {
    return left.priorityLevel - right.priorityLevel;
  }
  return left.sequence - right.sequence;
}

export class GatewayScheduler {
  constructor({ nodes, pools, priorities, defaults, registry, selector = new WeightedSelector() }) {
    if (!registry) throw new Error('GatewayScheduler 需要 registry');
    this.nodes = new Map(nodes.map((node) => [node.id, { ...node, running: 0 }]));
    this.pools = new Map(pools.map((pool) => [pool.id, pool]));
    this.priorities = priorities;
    this.defaults = defaults;
    this.registry = registry;
    this.selector = selector;
    this.queues = new Map(pools.map((pool) => [pool.id, []]));
    this.runningByPriority = new Map(pools.map((pool) => [
      pool.id,
      new Map(Object.keys(priorities).map((name) => [name, 0])),
    ]));
    this.sequence = 0;
    this.closed = false;
    this._draining = false;
  }

  _createJob({ poolId, priorityName, requiredContext, excludeNodeIds, signal, timeoutMs }) {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const job = {
      poolId,
      priorityName,
      priorityLevel: this.priorities[priorityName].level,
      requiredContext,
      excludeNodeIds: new Set(excludeNodeIds),
      sequence: 0,
      state: 'pending',
      promise,
      resolve,
      reject,
      timer: null,
      abortHandler: null,
      queueTimeoutMs: timeoutMs,
      signal,
    };
    return job;
  }

  _cleanupJob(job) {
    if (job.timer) {
      clearTimeout(job.timer);
      job.timer = null;
    }
    if (job.signal && job.abortHandler) {
      job.signal.removeEventListener('abort', job.abortHandler);
      job.abortHandler = null;
    }
    job.signal = null;
  }

  _removeQueuedJob(job) {
    const queue = this.queues.get(job.poolId);
    const index = queue.indexOf(job);
    if (index >= 0) queue.splice(index, 1);
    this._cleanupJob(job);
  }

  _hasQuota(pool, priorityName) {
    const quota = pool.quotas[priorityName];
    if (!quota || quota.maxConcurrent === null || quota.maxConcurrent === undefined) return true;
    return (this.runningByPriority.get(pool.id).get(priorityName) || 0) < quota.maxConcurrent;
  }

  _candidates(pool, requiredContext, excludeNodeIds) {
    const result = [];
    for (const node of this.nodes.values()) {
      if (!isNodeEligible(node, {
        poolId: pool.id,
        model: pool.model,
        requiredContext,
        isHealthy: (id) => this.registry.isHealthy(id),
        excludeNodeIds,
      })) {
        continue;
      }
      if (node.running >= node.maxConcurrency) continue;
      result.push(node);
    }
    return result;
  }

  _startJob(job, pool, candidates) {
    const node = this.selector.pick(candidates, pool.id);
    if (!node) return null;
    node.running += 1;
    const priorityRunning = this.runningByPriority.get(pool.id);
    priorityRunning.set(job.priorityName, (priorityRunning.get(job.priorityName) || 0) + 1);
    const lease = {
      nodeId: node.id,
      poolId: pool.id,
      priorityName: job.priorityName,
      released: false,
      release: () => this.release(lease),
    };
    job.state = 'running';
    job.lease = lease;
    return lease;
  }

  async acquire({
    poolId,
    priority = 'normal',
    requiredContext = 0,
    signal = null,
    timeoutMs = undefined,
    excludeNodeIds = new Set(),
  }) {
    if (this.closed) {
      throw new GatewayError(503, 'gateway_closed', '模型网关正在关闭', { type: 'server_error' });
    }
    const pool = this.pools.get(poolId);
    if (!pool) {
      throw new GatewayError(400, 'unknown_pool', `未知模型池：${poolId}`);
    }
    if (!this.priorities[priority]) {
      throw new GatewayError(400, 'unknown_priority', `未知优先级：${priority}`);
    }
    if (!Number.isFinite(requiredContext) || requiredContext < 0) {
      throw new GatewayError(400, 'invalid_required_context', 'requiredContext 必须是非负数');
    }
    if (signal?.aborted) {
      throw new GatewayError(499, 'client_closed', '客户端已断开');
    }
    const poolNodes = [...this.nodes.values()].filter(
      (node) => node.poolId === poolId && node.model === pool.model,
    );
    if (!poolNodes.some((node) => node.contextWindow >= requiredContext)) {
      throw new GatewayError(
        400,
        'context_window_exceeded',
        `请求所需上下文 ${requiredContext} 超过模型池 ${pool.id} 的节点能力`,
      );
    }
    const healthyPoolNodes = poolNodes.filter((node) => this.registry.isHealthy(node.id));
    if (healthyPoolNodes.length === 0) {
      throw new GatewayError(503, 'no_available_node', `模型池 ${pool.id} 没有健康上游节点`, {
        type: 'server_error',
        retryAfter: 1,
      });
    }
    const availablePoolNodes = healthyPoolNodes.filter(
      (node) => node.contextWindow >= requiredContext && !excludeNodeIds.has(node.id),
    );
    if (availablePoolNodes.length === 0) {
      throw new GatewayError(503, 'no_available_node', `模型池 ${pool.id} 没有可用上游节点`, {
        type: 'server_error',
        retryAfter: 1,
      });
    }

    const job = this._createJob({
      poolId,
      priorityName: priority,
      requiredContext,
      excludeNodeIds,
      signal,
      timeoutMs,
    });

    const queue = this.queues.get(poolId);
    if (queue.length === 0 && this._hasQuota(pool, priority)) {
      const candidates = this._candidates(pool, requiredContext, job.excludeNodeIds);
      if (candidates.length > 0) {
        const lease = this._startJob(job, pool, candidates);
        return lease;
      }
    }

    const quota = pool.quotas[priority];
    const queuedSamePriority = queue.filter((queued) => queued.priorityName === priority).length;
    if (queuedSamePriority >= quota.maxQueued) {
      throw new GatewayError(429, 'queue_full', `优先级 ${priority} 的排队已满`, {
        type: 'rate_limit_error',
        retryAfter: 1,
      });
    }

    job.sequence = ++this.sequence;
    const effectiveQueueTimeout = timeoutMs === undefined
      ? this.defaults.queueTimeoutMs
      : timeoutMs;
    if (!Number.isFinite(effectiveQueueTimeout) || effectiveQueueTimeout < 0) {
      throw new GatewayError(400, 'invalid_queue_timeout', 'timeoutMs 必须是非负数');
    }
    let index = queue.length;
    while (index > 0 && compareJobs(job, queue[index - 1]) < 0) index -= 1;
    queue.splice(index, 0, job);

    if (effectiveQueueTimeout > 0) {
      job.timer = setTimeout(() => {
        if (job.state !== 'pending') return;
        this._removeQueuedJob(job);
        job.state = 'rejected';
        job.reject(new GatewayError(429, 'queue_timeout', '等待模型槽位超时', {
          type: 'rate_limit_error',
          retryAfter: 1,
        }));
      }, effectiveQueueTimeout);
      job.timer.unref?.();
    } else {
      this._removeQueuedJob(job);
      job.state = 'rejected';
      throw new GatewayError(429, 'queue_timeout', '模型槽位暂无空闲', {
        type: 'rate_limit_error',
        retryAfter: 1,
      });
    }

    if (signal) {
      job.abortHandler = () => {
        if (job.state !== 'pending') return;
        this._removeQueuedJob(job);
        job.state = 'rejected';
        job.reject(new GatewayError(499, 'client_closed', '客户端已断开'));
      };
      signal.addEventListener('abort', job.abortHandler, { once: true });
    }
    this.drain();
    return job.promise;
  }

  drain() {
    if (this.closed || this._draining) return;
    this._draining = true;
    try {
      let progress = true;
      while (progress) {
        progress = false;
        for (const pool of this.pools.values()) {
          const queue = this.queues.get(pool.id);
          if (queue.length === 0) continue;
          for (let index = 0; index < queue.length; index += 1) {
            const job = queue[index];
            if (!this._hasQuota(pool, job.priorityName)) continue;
            const candidates = this._candidates(pool, job.requiredContext, job.excludeNodeIds);
            if (candidates.length === 0) continue;
            queue.splice(index, 1);
            this._cleanupJob(job);
            const lease = this._startJob(job, pool, candidates);
            if (!lease) {
              queue.splice(index, 0, job);
              continue;
            }
            job.resolve(lease);
            progress = true;
            break;
          }
        }
      }
    } finally {
      this._draining = false;
    }
  }

  release(lease) {
    if (!lease || lease.released) return;
    lease.released = true;
    const node = this.nodes.get(lease.nodeId);
    if (node && node.running > 0) node.running -= 1;
    const priorityRunning = this.runningByPriority.get(lease.poolId);
    if (priorityRunning) {
      const current = priorityRunning.get(lease.priorityName) || 0;
      priorityRunning.set(lease.priorityName, Math.max(0, current - 1));
    }
    this.drain();
  }

  notifyNodeStateChanged() {
    this.drain();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const queue of this.queues.values()) {
      for (const job of queue.splice(0)) {
        this._cleanupJob(job);
        job.state = 'rejected';
        job.reject(new GatewayError(503, 'gateway_closed', '模型网关正在关闭', { type: 'server_error' }));
      }
    }
  }

  stats() {
    const pools = {};
    for (const pool of this.pools.values()) {
      const queue = this.queues.get(pool.id);
      const queuedByPriority = {};
      for (const job of queue) {
        queuedByPriority[job.priorityName] = (queuedByPriority[job.priorityName] || 0) + 1;
      }
      pools[pool.id] = {
        queueLength: queue.length,
        queuedByPriority,
        runningByPriority: Object.fromEntries(this.runningByPriority.get(pool.id)),
      };
    }
    const nodes = {};
    for (const [id, node] of this.nodes) {
      nodes[id] = { running: node.running, maxConcurrency: node.maxConcurrency };
    }
    return { pools, nodes };
  }
}
