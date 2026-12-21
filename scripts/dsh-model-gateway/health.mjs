/**
 * 节点健康检查。与路由策略、调度器分离，只更新 NodeRegistry 的健康状态。
 */

export async function probeNodeHealth(node, { env = process.env, timeoutMs = 3000 } = {}) {
  const url = `${node.baseURL.replace(/\/+$/, '')}${node.healthPath}`;
  const headers = { accept: 'application/json', 'cache-control': 'no-store' };
  if (node.apiKeyEnv) {
    const key = env[node.apiKeyEnv];
    if (key) headers.authorization = `Bearer ${key}`;
  }
  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const healthy = response.ok;
  try {
    if (response.body) await response.body.cancel();
  } catch {
    // 健康探测只关心状态码；无法取消响应体不改变判定。
  }
  return healthy;
}

export class HealthMonitor {
  constructor({
    registry,
    intervalMs = 10000,
    timeoutMs = 3000,
    probe = probeNodeHealth,
    env = process.env,
    onStateChange = null,
  }) {
    if (!registry) throw new Error('HealthMonitor 需要 registry');
    this.registry = registry;
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.probe = probe;
    this.env = env;
    this.onStateChange = onStateChange;
    this.timer = null;
    this._checking = false;
    this._stopped = false;
  }

  start() {
    if (this.timer) return;
    this._stopped = false;
    this.checkOnce();
    this.timer = setInterval(() => {
      this.checkOnce();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    this._stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async checkOnce() {
    if (this._checking || this._stopped) return;
    this._checking = true;
    try {
      const nodes = this.registry.list().filter((node) => node.enabled !== false);
      await Promise.all(nodes.map(async (node) => {
        let healthy = false;
        try {
          healthy = Boolean(await this.probe(node, {
            timeoutMs: this.timeoutMs,
            env: this.env,
          }));
        } catch {
          healthy = false;
        }
        const changed = healthy
          ? this.registry.recordSuccess(node.id)
          : this.registry.recordFailure(node.id);
        if (changed && this.onStateChange) this.onStateChange(node.id, healthy);
      }));
    } finally {
      this._checking = false;
    }
  }
}
