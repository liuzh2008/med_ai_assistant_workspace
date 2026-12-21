/**
 * DSH Web API 客户端（Node 侧，无第三方依赖）。
 *
 * 与测试脚本同口径：先交换 bootstrap token 得到 Cookie，再用 HTTP POST 调用
 * `/api/<method>`；session/follow 走 `/api/remote.mux` WebSocket。
 * 只做协议适配，不包含业务模板、任务调度或审计判定。
 */

import crypto from 'node:crypto';
import { connectWebSocket } from './websocket-client.mjs';

const OPEN = 1;

function extractCookie(response) {
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')];
  return values
    .filter(Boolean)
    .map((value) => String(value).split(';', 1)[0])
    .join('; ');
}

export class DshWebClient {
  /**
   * @param {{
   *   launchUrl: string,
   *   fetchImpl?: typeof fetch,
   *   socketFactory?: (url: string, options: {headers: Record<string,string>}) => Promise<any>,
   * }} options
   */
  constructor({ launchUrl, fetchImpl = fetch, socketFactory = connectWebSocket }) {
    if (!launchUrl || typeof launchUrl !== 'string') {
      throw new Error('缺少 DSH Web 地址（带 bootstrap token 的 URL）');
    }
    this.launchUrl = launchUrl;
    this.fetchImpl = fetchImpl;
    this.socketFactory = socketFactory;
    this.origin = null;
    this.cookie = null;
  }

  /**
   * 用 bootstrap token 换取 Cookie。DSH 返回 303 + Set-Cookie。
   */
  async authenticate() {
    const response = await this.fetchImpl(this.launchUrl, { redirect: 'manual' });
    const cookie = extractCookie(response);
    await response.arrayBuffer?.().catch(() => undefined);
    if (response.status !== 303 || !cookie) {
      throw new Error(`DSH bootstrap token 交换失败：HTTP ${response.status}`);
    }
    this.origin = new URL(this.launchUrl).origin;
    this.cookie = cookie;
    return this;
  }

  _requireAuthenticated() {
    if (!this.origin || !this.cookie) {
      throw new Error('DSH Web 客户端尚未认证');
    }
  }

  async rpc(method, args = {}) {
    this._requireAuthenticated();
    const response = await this.fetchImpl(`${this.origin}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: this.cookie },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: `bridge-${method}-${crypto.randomUUID()}`,
        method,
        payload: { args },
      }),
    });
    const raw = await response.text();
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new Error(`${method}: HTTP ${response.status} 非 JSON 响应: ${raw.slice(0, 200)}`);
    }
    if (!response.ok) {
      throw new Error(`${method}: HTTP ${response.status}: ${raw.slice(0, 500)}`);
    }
    if (!body.result?.ok) {
      const error = body.result?.error ?? body;
      const failure = new Error(`${method} 失败: ${JSON.stringify(error)}`);
      failure.code = error?.code;
      throw failure;
    }
    return body.result.value;
  }

  async createSession({ cwd } = {}) {
    // 强制新 session：不传 sessionId。
    return this.rpc('session/create', { request: { cwd } });
  }

  async prompt({ sessionId, text, requestId = crypto.randomUUID() }) {
    return this.rpc('session/prompt', {
      request: {
        requestId,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
      },
    });
  }

  async cancel(sessionId) {
    return this.rpc('session/cancel', { request: { sessionId } });
  }

  async listSessions() {
    return this.rpc('session/list', { _request: {} });
  }

  async page({ sessionId, throughSeq, maxMessages = 200 }) {
    return this.rpc('session/page', {
      request: {
        address: { kind: 'session', sessionId },
        throughSeq,
        maxMessages,
      },
    });
  }

  async selectModel({ sessionId, provider, model }) {
    return this.rpc('session/selectModel', { request: { sessionId, provider, model } });
  }

  /**
   * 打开 session/follow 流。
   *
   * @returns {Promise<{
   *   sessionId: string, events: object[], snapshot: object|undefined,
   *   onEvent: (cb: (event: object) => void) => void,
   *   waitForSnapshot: (timeoutMs?: number) => Promise<object>,
   *   close: () => void, error: Error|undefined, closed: boolean,
   * }>}
   */
  async openFollow(sessionId, { connectTimeoutMs = 15_000, snapshotTimeoutMs = 15_000 } = {}) {
    this._requireAuthenticated();
    const socket = await this.socketFactory(
      `${this.origin.replace(/^http/u, 'ws')}/api/remote.mux`,
      { headers: { cookie: this.cookie } },
    );
    const streamId = `bridge-follow-${sessionId}-${crypto.randomUUID()}`;
    const events = [];
    const listeners = new Set();
    let snapshot;
    let error;
    let closed = false;
    let resolveSnapshot;
    let rejectSnapshot;
    const snapshotPromise = new Promise((resolve, reject) => {
      resolveSnapshot = resolve;
      rejectSnapshot = reject;
    });
    const notify = () => {
      for (const listener of [...listeners]) listener();
    };
    const fail = (failure) => {
      if (error === undefined) {
        error = failure instanceof Error ? failure : new Error(String(failure));
        rejectSnapshot?.(error);
      }
      notify();
    };
    const handleEvent = (event) => {
      if (!event || typeof event !== 'object') return;
      events.push(event);
      for (const listener of [...listeners]) {
        try { listener(event); } catch { /* 观察者失败不影响流 */ }
      }
    };
    socket.on('message', (data) => {
      let frame;
      try { frame = JSON.parse(String(data)); } catch { return; }
      if (frame?.streamId !== streamId) return;
      if (frame.type === 'error') {
        fail(new Error(`session/follow 错误: ${JSON.stringify(frame.error)}`));
        return;
      }
      if (frame.type === 'end') {
        closed = true;
        if (snapshot === undefined && error === undefined) {
          fail(new Error('session/follow 在 snapshot 前结束'));
        }
        notify();
        return;
      }
      if (frame.type !== 'item' || frame.value === undefined) return;
      const value = frame.value;
      if (value.type === 'snapshot') {
        snapshot = value;
        for (const record of value.records ?? []) {
          if (record?.type === 'event' && record.event !== undefined) handleEvent(record.event);
        }
        resolveSnapshot?.(value);
        return;
      }
      if (value.type === 'event' && value.event !== undefined) {
        handleEvent(value.event);
      }
    });
    socket.on('error', (socketError) => fail(socketError));
    socket.on('close', () => {
      closed = true;
      if (snapshot === undefined && error === undefined) {
        fail(new Error('session/follow 在 snapshot 前关闭'));
      }
      notify();
    });
    const openFrame = {
      type: 'open',
      streamId,
      endpoint: 'session/follow',
      payload: { args: { request: { address: { kind: 'session', sessionId } } } },
    };
    const sendOpen = () => {
      try { socket.send(JSON.stringify(openFrame)); } catch (sendError) { fail(sendError); }
    };
    if (socket.readyState === OPEN) sendOpen();
    else {
      const timer = setTimeout(() => fail(new Error('session/follow WebSocket 连接超时')), connectTimeoutMs);
      socket.once('open', () => { clearTimeout(timer); sendOpen(); });
      socket.once('error', () => clearTimeout(timer));
      socket.once('close', () => clearTimeout(timer));
    }
    const waitForSnapshot = (timeoutMs = snapshotTimeoutMs) => {
      if (snapshot !== undefined) return Promise.resolve(snapshot);
      if (error !== undefined) return Promise.reject(error);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('session/follow snapshot 超时')), timeoutMs);
        snapshotPromise.then((value) => { clearTimeout(timer); resolve(value); },
          (failure) => { clearTimeout(timer); reject(failure); });
      });
    };
    await waitForSnapshot(snapshotTimeoutMs);
    const handle = {
      sessionId,
      events,
      get snapshot() { return snapshot; },
      get error() { return error; },
      get closed() { return closed; },
      onEvent: (callback) => {
        if (typeof callback === 'function') listeners.add(callback);
        return () => listeners.delete(callback);
      },
      waitForSnapshot: () => Promise.resolve(snapshot),
      close: () => {
        try { socket.close(); } catch { /* ignore */ }
      },
    };
    return handle;
  }
}

export { extractCookie };
