/**
 * DSH 单活跃 gate。
 *
 * 每个活跃实例任一时刻最多 1 个业务 session；全局容量 = 活跃实例数 N。
 * worker 只能在有空闲槽位时向 Java 领取任务，领取后立即占用，任务结束（成功/失败/超时）
 * 在 finally 中释放。gate 不排队、不自动重试，任务仍在 Java 队列中等待下一次领取。
 */

export class SingleActiveGate {
  /**
   * @param {string[]} activeIds 活跃实例 id（每个实例一个槽位）
   */
  constructor(activeIds) {
    if (!Array.isArray(activeIds) || activeIds.length === 0) {
      throw new Error('活跃实例列表不能为空');
    }
    const unique = [...new Set(activeIds.map((id) => String(id).trim()))];
    if (unique.some((id) => !id)) throw new Error('活跃实例 id 不能为空');
    if (unique.length !== activeIds.length) throw new Error('活跃实例 id 不能重复');
    this._busy = new Map(unique.map((id) => [id, null]));
  }

  get capacity() {
    return this._busy.size;
  }

  get busyCount() {
    let count = 0;
    for (const value of this._busy.values()) if (value !== null) count += 1;
    return count;
  }

  ids() {
    return [...this._busy.keys()];
  }

  isFree(instanceId) {
    return this._busy.has(instanceId) && this._busy.get(instanceId) === null;
  }

  freeInstances(instances = this.ids()) {
    return instances.filter((id) => this.isFree(id));
  }

  /**
   * 占用指定实例；已占用返回 null。返回的 release 幂等，只需调用一次。
   */
  tryAcquire(instanceId, reason = '') {
    if (!this._busy.has(instanceId)) return null;
    if (this._busy.get(instanceId) !== null) return null;
    const token = { instanceId, reason, acquiredAt: Date.now() };
    this._busy.set(instanceId, token);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this._busy.get(instanceId) === token) this._busy.set(instanceId, null);
    };
  }

  /**
   * 角色切换后重配活跃槽位：保留原槽位占用状态，新增实例为 free。
   * 故障切换时旧 active 可能仍有在途 turn；该槽位会被移除，旧任务的 release 变为无害空操作，
   * 新 active 立即获得槽位（不阻塞新任务）；旧任务失败由 Java 租约/重试兜底。
   */
  reconfigure(activeIds) {
    if (!Array.isArray(activeIds) || activeIds.length === 0) {
      throw new Error('活跃实例列表不能为空');
    }
    const unique = [...new Set(activeIds.map((id) => String(id).trim()))];
    if (unique.some((id) => !id)) throw new Error('活跃实例 id 不能为空');
    if (unique.length !== activeIds.length) throw new Error('活跃实例 id 不能重复');
    const next = new Map();
    for (const id of unique) {
      next.set(id, this._busy.has(id) ? this._busy.get(id) : null);
    }
    this._busy = next;
  }

  snapshot() {
    const busy = [];
    const free = [];
    for (const [id, token] of this._busy) {
      if (token === null) free.push(id);
      else busy.push({ instanceId: id, reason: token.reason, acquiredAt: token.acquiredAt });
    }
    return { capacity: this.capacity, busy, free };
  }
}
