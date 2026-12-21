/**
 * DSHInstancePool（Node 侧）。
 *
 * 维护 N 对 A/B 实例：每对 1 个 active + 1 个 standby。standby 不承接业务，
 * 不参与 worker 领取；active 实例的并发限制由 SlotGate/worker 强制。
 * 本类只维护拓扑与角色，不控制 DSH 进程，也不负责任务优先级或模型路由。
 */

export class DSHInstancePool {
  /**
   * @param {{instances: Array<{id: string, role: 'active'|'standby', pairId: string, url: string, home?: string}>}} input
   */
  constructor({ instances }) {
    if (!Array.isArray(instances) || instances.length === 0) {
      throw new Error('实例池不能为空');
    }
    this._instances = instances.map((instance, index) => {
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
    for (const instance of this._instances) {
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
    }

    const pairs = new Map();
    for (const instance of this._instances) {
      if (!pairs.has(instance.pairId)) pairs.set(instance.pairId, []);
      pairs.get(instance.pairId).push(instance);
    }
    this._pairs = pairs;
    this._byId = new Map(this._instances.map((instance) => [instance.id, instance]));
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

  snapshot() {
    return {
      active: this.activeInstances().map((i) => i.id),
      standby: this.standbyInstances().map((i) => i.id),
      pairs: this.pairs(),
    };
  }
}

export { DSHInstancePool as InstancePool };
