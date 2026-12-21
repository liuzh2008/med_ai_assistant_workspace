/**
 * 节点注册表：只保存节点配置与健康状态，不负责转发和排队。
 * 与路由策略分离，便于健康检查、测试和替换。
 */

export class NodeRegistry {
  constructor(nodes, { unhealthyThreshold = 1, healthyThreshold = 1 } = {}) {
    this.unhealthyThreshold = Math.max(1, Number(unhealthyThreshold) || 1);
    this.healthyThreshold = Math.max(1, Number(healthyThreshold) || 1);
    this.nodes = new Map();
    for (const node of nodes) {
      this.nodes.set(node.id, {
        ...node,
        healthy: node.enabled !== false,
        consecutiveSuccesses: 0,
        consecutiveFailures: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
      });
    }
  }

  get(id) {
    return this.nodes.get(id) || null;
  }

  list() {
    return [...this.nodes.values()];
  }

  nodesInPool(poolId) {
    return this.list().filter((node) => node.poolId === poolId);
  }

  isHealthy(id) {
    const node = this.nodes.get(id);
    return Boolean(node && node.enabled !== false && node.healthy);
  }

  recordSuccess(id) {
    const node = this.nodes.get(id);
    if (!node) return false;
    node.consecutiveFailures = 0;
    node.consecutiveSuccesses += 1;
    node.lastSuccessAt = Date.now();
    if (!node.healthy && node.consecutiveSuccesses >= this.healthyThreshold) {
      node.healthy = true;
      return true;
    }
    return false;
  }

  recordFailure(id) {
    const node = this.nodes.get(id);
    if (!node) return false;
    node.consecutiveSuccesses = 0;
    node.consecutiveFailures += 1;
    node.lastFailureAt = Date.now();
    if (node.healthy && node.consecutiveFailures >= this.unhealthyThreshold) {
      node.healthy = false;
      return true;
    }
    return false;
  }

  snapshot() {
    return this.list().map((node) => ({
      id: node.id,
      poolId: node.poolId,
      model: node.model,
      baseURL: node.baseURL,
      enabled: node.enabled !== false,
      healthy: node.healthy,
      contextWindow: node.contextWindow,
      maxConcurrency: node.maxConcurrency,
      weight: node.weight,
      consecutiveSuccesses: node.consecutiveSuccesses,
      consecutiveFailures: node.consecutiveFailures,
      lastSuccessAt: node.lastSuccessAt,
      lastFailureAt: node.lastFailureAt,
    }));
  }
}
