/**
 * Java 主控 worker 接口客户端（Node 侧）。
 *
 * worker 不访问 Oracle：领取、输入、心跳、完成、失败、取消全部经 Java 接口。
 * 鉴权使用 X-DSH-Worker-Key（与主后端 dsh.worker.api-key 一致）。
 */

export class JavaWorkerClient {
  /**
   * @param {{baseUrl: string, apiKey: string, workerId: string, fetchImpl?: typeof fetch}} options
   */
  constructor({ baseUrl, apiKey, workerId, fetchImpl = fetch }) {
    if (!baseUrl || !String(baseUrl).trim()) throw new Error('缺少 Java 主控地址');
    if (!apiKey || !String(apiKey).trim()) throw new Error('缺少 worker API key');
    if (!workerId || !String(workerId).trim()) throw new Error('缺少 workerId');
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.apiKey = String(apiKey);
    this.workerId = String(workerId);
    this.fetchImpl = fetchImpl;
  }

  async _post(path, body) {
    const response = await this.fetchImpl(`${this.baseUrl}/api/dsh-worker/tasks${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-DSH-Worker-Key': this.apiKey,
      },
      body: JSON.stringify(body),
    });
    const raw = await response.text();
    let parsed;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = { error: raw.slice(0, 300) };
    }
    if (!response.ok) {
      const error = new Error(parsed?.error || `Java worker 接口失败 HTTP ${response.status}`);
      error.status = response.status;
      error.reason = parsed?.reason;
      throw error;
    }
    return parsed;
  }

  /**
   * 领取任务。worker 只在有空闲活跃槽位时调用；slots 与空闲槽位数一致。
   */
  async claim({ slots = 1, dshInstanceId, leaseSeconds, supportedTaskKinds } = {}) {
    const body = { workerId: this.workerId, slots };
    if (dshInstanceId) body.dshInstanceId = dshInstanceId;
    if (leaseSeconds !== undefined && leaseSeconds !== null) body.leaseSeconds = leaseSeconds;
    if (Array.isArray(supportedTaskKinds) && supportedTaskKinds.length > 0) {
      body.supportedTaskKinds = supportedTaskKinds;
    }
    const result = await this._post('/claim', body);
    return Array.isArray(result?.tasks) ? result.tasks : [];
  }

  async input(taskId) {
    return this._post(`/${encodeURIComponent(taskId)}/input`, { workerId: this.workerId });
  }

  async heartbeat(taskId, leaseSeconds) {
    const body = { workerId: this.workerId };
    if (leaseSeconds !== undefined && leaseSeconds !== null) body.leaseSeconds = leaseSeconds;
    return this._post(`/${encodeURIComponent(taskId)}/heartbeat`, body);
  }

  async complete(taskId, payload) {
    return this._post(`/${encodeURIComponent(taskId)}/complete`, {
      workerId: this.workerId,
      content: payload.content,
      route: payload.route,
      templateVersion: payload.templateVersion,
      dshInstanceId: payload.dshInstanceId,
      dshSessionId: payload.dshSessionId,
      auditJson: payload.auditJson,
    });
  }

  async fail(taskId, payload) {
    return this._post(`/${encodeURIComponent(taskId)}/fail`, {
      workerId: this.workerId,
      errorMessage: payload.errorMessage,
      dshInstanceId: payload.dshInstanceId,
      dshSessionId: payload.dshSessionId,
      auditJson: payload.auditJson,
    });
  }

  async cancel(taskId, reason) {
    return this._post(`/${encodeURIComponent(taskId)}/cancel`, {
      workerId: this.workerId,
      reason,
    });
  }
}
