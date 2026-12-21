/**
 * DSHInstancePool（Node 侧）。
 *
 * 维护 N 对 A/B 实例：每对 1 个 active + 1 个 standby。standby 不承接业务，
 * 不参与 worker 领取；active 实例的并发限制由 SlotGate/worker 强制。
 * 本类只维护拓扑与角色，不控制 DSH 进程，也不负责任务优先级或模型路由。
 *
 * 分册 06 在 03 的拓扑上增加：
 *   - 同 host:port 去重（独立端口，token 不同也不能共用端口）；
 *   - swapRoles() 原子换角：每对始终恰有 1 个 active / 1 个 standby；
 *   - replaceInstance() 替换实例（停旧 A、补新 C 热备）；
 *   - fromEndpoints() 自动配对/角色（N+N 扩展 T1）；
 *   - capacity() / planActiveInstances() / planPairTopology() 容量口径。
 */

function hostPortOf(url, id) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`实例 ${id} 的 url 格式不正确`);
  }
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  return `${parsed.hostname}:${port}`;
}

function normalizeInstances(instances) {
  if (!Array.isArray(instances) || instances.length === 0) {
    throw new Error('实例池不能为空');
  }
  const normalized = instances.map((instance, index) => {
    if (!instance || typeof instance !== 'object') {
      throw new Error(`实例 #${index} 格式不正确`);
    }
    const id = String(instance.id ?? '').trim();
    const role = String(instance.role ?? '').trim().toLowerCase();
    const pairId = String(instance.pairId ?? '').trim();
    const url = String(instance.url ?? '').trim();
    if (!id) throw new Error(`实例 #${index} 缺少 id`);
    if (!pairId) throw new Error(`实例 ${id} 缺少 pairId`);
    if (role !== 'active' && role !== 'standby') {
      throw new Error(`实例 ${id} 的 role 只能是 active 或 standby`);
    }
    if (!url) throw new Error(`实例 ${id} 缺少 url`);
    if (instance.home !== undefined && instance.home !== null && String(instance.home).trim() === '') {
      throw new Error(`实例 ${id} 的 home 为空`);
    }
    return {
      ...instance,
      id,
      role,
      pairId,
      url,
      home: instance.home === undefined || instance.home === null ? null : String(instance.home),
    };
  });

  const ids = new Set();
  const homes = new Set();
  const urls = new Map();
  const ports = new Map();
  for (const instance of normalized) {
    if (ids.has(instance.id)) throw new Error(`实例 id 重复: ${instance.id}`);
    ids.add(instance.id);
    if (instance.home !== null) {
      if (homes.has(instance.home)) throw new Error(`同一 DSH_HOME 不能给多个实例使用: ${instance.home}`);
      homes.add(instance.home);
    }
    if (urls.has(instance.url)) {
      // URL 含 bootstrap token，错误信息不得回显完整地址
      throw new Error(`实例 url 重复: ${instance.id}`);
    }
    urls.set(instance.url, instance.id);
    const hostPort = hostPortOf(instance.url, instance.id);
    if (ports.has(hostPort)) {
      // 不同 token 也必须使用独立端口；错误信息同样不回显带 token 的地址
      throw new Error(`实例端口重复: ${instance.id}`);
    }
    ports.set(hostPort, instance.id);
  }

  const pairs = new Map();
  for (const instance of normalized) {
    if (!pairs.has(instance.pairId)) pairs.set(instance.pairId, []);
    pairs.get(instance.pairId).push(instance);
  }
  for (const [pairId, members] of pairs) {
    const active = members.filter((m) => m.role === 'active');
    const standby = members.filter((m) => m.role === 'standby');
    if (active.length !== 1 || standby.length !== 1 || members.length !== 2) {
      throw new Error(`配对 ${pairId} 必须恰好包含 1 个 active 和 1 个 standby`);
    }
    if (active[0].home && active[0].home === standby[0].home) {
      throw new Error(`配对 ${pairId} 的 A/B 不能共享 DSH_HOME`);
    }
  }
  return { instances: normalized, pairs };
}

export class DSHInstancePool {
  /**
   * @param {{instances: Array<{id: string, role: 'active'|'standby', pairId: string, url: string, home?: string}>}} input
   */
  constructor({ instances }) {
    this._apply(normalizeInstances(instances));
  }

  _apply({ instances, pairs }) {
    this._instances = instances;
    this._pairs = pairs;
    this._byId = new Map(instances.map((instance) => [instance.id, instance]));
  }

  /** 从环境变量 BRIDGE_INSTANCES（JSON 数组）创建实例池。 */
  static fromEnv(env = process.env) {
    const raw = env.BRIDGE_INSTANCES;
    if (!raw || !raw.trim()) {
      throw new Error('缺少 BRIDGE_INSTANCES（JSON 数组：id/role/pairId/url/home）');
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(`BRIDGE_INSTANCES 不是合法 JSON: ${error.message}`);
    }
    return new DSHInstancePool({ instances: parsed });
  }

  /**
   * T1：从端点列表自动配对并分配角色。
   * 按顺序两两成对：第一个为 active、第二个为 standby；pairId 依次为 p1、p2…
   */
  static fromEndpoints(endpoints, { pairPrefix = 'p' } = {}) {
    if (!Array.isArray(endpoints) || endpoints.length === 0) {
      throw new Error('端点列表不能为空');
    }
    if (endpoints.length % 2 !== 0) {
      throw new Error('端点数量必须为偶数（每对 A/B 各一个）');
    }
    const instances = endpoints.map((endpoint, index) => ({
      ...endpoint,
      role: index % 2 === 0 ? 'active' : 'standby',
      pairId: `${pairPrefix}${Math.floor(index / 2) + 1}`,
    }));
    return new DSHInstancePool({ instances });
  }

  all() {
    return this._instances.map((instance) => ({ ...instance }));
  }

  activeInstances() {
    return this._instances.filter((instance) => instance.role === 'active').map((i) => ({ ...i }));
  }

  standbyInstances() {
    return this._instances.filter((instance) => instance.role === 'standby').map((i) => ({ ...i }));
  }

  get(id) {
    return this._byId.get(id) ?? null;
  }

  roleOf(id) {
    return this._byId.get(id)?.role ?? null;
  }

  /** 返回同一 pairId 下的 active + standby 实例。 */
  pairOf(id) {
    const instance = this._byId.get(id);
    if (!instance) return null;
    return (this._pairs.get(instance.pairId) ?? []).map((i) => ({ ...i }));
  }

  /** 配对概览：每个 pairId 的 A/B 角色。 */
  pairs() {
    return [...this._pairs.entries()].map(([pairId, members]) => ({
      pairId,
      active: members.find((m) => m.role === 'active').id,
      standby: members.find((m) => m.role === 'standby').id,
    }));
  }

  /**
   * 原子交换一对的 active/standby。
   * 调用方必须先停止旧 active 领取新任务（drain）；交换后旧 active 不再接新任务。
   */
  swapRoles(pairId) {
    const members = this._pairs.get(pairId);
    if (!members) throw new Error(`配对不存在: ${pairId}`);
    const active = members.find((m) => m.role === 'active');
    const standby = members.find((m) => m.role === 'standby');
    active.role = 'standby';
    standby.role = 'active';
    return { pairId, active: standby.id, standby: active.id };
  }

  /**
   * 替换一个实例（例如停旧热备后补一个全新空热备 C）。
   * 替换后仍执行完整拓扑校验（配对、home/url/端口唯一）。
   */
  replaceInstance(oldId, nextInstance) {
    if (!this._byId.has(oldId)) throw new Error(`实例不存在: ${oldId}`);
    if (!nextInstance || typeof nextInstance !== 'object') {
      throw new Error('替换实例格式不正确');
    }
    const next = this._instances.map((instance) => (
      instance.id === oldId ? { ...nextInstance } : instance
    ));
    this._apply(normalizeInstances(next));
    return this.get(String(nextInstance.id ?? '').trim());
  }

  /** 配对与容量概览。 */
  capacity() {
    const active = this._instances.filter((instance) => instance.role === 'active').length;
    const standby = this._instances.filter((instance) => instance.role === 'standby').length;
    return { pairs: this._pairs.size, active, standby, total: this._instances.length };
  }

  snapshot() {
    return {
      active: this.activeInstances().map((i) => i.id),
      standby: this.standbyInstances().map((i) => i.id),
      pairs: this.pairs(),
      capacity: this.capacity(),
    };
  }
}

/**
 * T1 容量口径：24 小时异步处理时，一个活跃实例覆盖 bedsPerActive 张床（默认 60）。
 * 返回需要的活跃实例数（= 配对数）；不做动态扩缩容。
 */
export function planActiveInstances({ beds, bedsPerActive = 60 } = {}) {
  const bedCount = Number(beds);
  if (!Number.isFinite(bedCount) || bedCount <= 0) {
    throw new Error(`床位必须为正数，当前值: ${beds}`);
  }
  const perActive = Number(bedsPerActive);
  if (!Number.isFinite(perActive) || perActive <= 0) {
    throw new Error(`每活跃实例床位数必须为正数，当前值: ${bedsPerActive}`);
  }
  return Math.ceil(bedCount / perActive);
}

/** T1：N 活跃 + N 热备（2N 实例）的配对规模。 */
export function planPairTopology({ beds, bedsPerActive = 60 } = {}) {
  const active = planActiveInstances({ beds, bedsPerActive });
  return { active, pairs: active, total: active * 2 };
}

export { DSHInstancePool as InstancePool };
