/**
 * 路由策略：能力匹配与加权平滑轮询（smooth weighted round robin）。
 * 健康状态由 NodeRegistry 提供，本模块不探测节点。
 */

export function isNodeEligible(node, {
  poolId,
  model,
  requiredContext = 0,
  isHealthy,
  excludeNodeIds = new Set(),
}) {
  if (excludeNodeIds.has(node.id)) return false;
  if (node.enabled === false) return false;
  if (node.poolId !== poolId) return false;
  if (node.model !== model) return false;
  if (node.contextWindow < requiredContext) return false;
  return isHealthy(node.id);
}

export function selectEligibleNodes(nodes, options) {
  return nodes.filter((node) => isNodeEligible(node, options));
}

/**
 * 每个模型池独立维护权重状态。被权重选中的节点先加到队列，再由调用方
 * 结合槽位与配额判断是否真正可服务，因此调用方应只传入可用候选节点。
 */
export class WeightedSelector {
  constructor() {
    this.state = new Map();
  }

  pick(candidates, key) {
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    let poolState = this.state.get(key);
    if (!poolState) {
      poolState = new Map();
      this.state.set(key, poolState);
    }
    let totalWeight = 0;
    let selected = null;
    let selectedWeight = -Infinity;
    for (const node of candidates) {
      const weight = Number.isFinite(node.weight) && node.weight > 0 ? node.weight : 1;
      totalWeight += weight;
      const current = (poolState.get(node.id) || 0) + weight;
      poolState.set(node.id, current);
      if (current > selectedWeight) {
        selected = node;
        selectedWeight = current;
      }
    }
    if (!selected) return null;
    poolState.set(selected.id, (poolState.get(selected.id) || 0) - totalWeight);
    return selected;
  }

  reset() {
    this.state.clear();
  }
}
