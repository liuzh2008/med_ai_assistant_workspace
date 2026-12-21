import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { DshWebClient, extractCookie } from '../dsh-web-client.mjs';

class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1;
    this.sent = [];
    this.closed = false;
  }

  send(data) {
    this.sent.push(String(data));
    this.onSent?.(JSON.parse(String(data)), this);
  }

  close() {
    this.closed = true;
    this.emit('close', 1000, '');
  }
}

function authFetch(rpcHandler) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, options });
    if (options.redirect === 'manual') {
      return {
        status: 303,
        headers: { getSetCookie: () => ['ds_session=abc; Path=/; HttpOnly'] },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    const body = JSON.parse(options.body);
    const value = await rpcHandler(body.method, body.payload.args);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { ok: true, value } }),
    };
  };
  return { impl, calls };
}

test('bootstrap token 交换 Cookie，RPC 携带 Cookie 与 client-request 封装', async () => {
  const { impl, calls } = authFetch(async (method, args) => {
    if (method === 'session/create') return { sessionId: 's1' };
    if (method === 'session/list') return { items: [] };
    return { args, ok: true };
  });
  const client = new DshWebClient({ launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl: impl });
  await client.authenticate();
  assert.equal(client.origin, 'http://127.0.0.1:3121');
  assert.equal(client.cookie, 'ds_session=abc');

  const created = await client.createSession({ cwd: '/work' });
  assert.equal(created.sessionId, 's1');
  const createCall = calls.find((call) => call.url.endsWith('/api/session/create'));
  const createBody = JSON.parse(createCall.options.body);
  assert.equal(createBody.type, 'client-request');
  assert.equal(createBody.method, 'session/create');
  assert.deepEqual(createBody.payload.args, { request: { cwd: '/work' } });
  assert.equal('sessionId' in createBody.payload.args.request, false);
  assert.equal(createCall.options.headers.cookie, 'ds_session=abc');

  const listed = await client.listSessions();
  assert.deepEqual(listed, { items: [] });
  assert.deepEqual(JSON.parse(calls.at(-1).options.body).payload.args, { _request: {} });
});

test('prompt/cancel/selectModel 参数符合已验证契约', async () => {
  const { impl, calls } = authFetch(async () => ({ ok: true }));
  const client = new DshWebClient({ launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl: impl });
  await client.authenticate();
  await client.prompt({ sessionId: 's1', text: '句子', requestId: 'r1' });
  await client.cancel('s1');
  await client.selectModel({ sessionId: 's1', provider: 'p', model: 'm' });
  const promptBody = JSON.parse(calls.find((c) => c.url.endsWith('session/prompt')).options.body);
  assert.deepEqual(promptBody.payload.args.request.content, [{ type: 'text', text: '句子' }]);
  assert.equal(promptBody.payload.args.request.sessionId, 's1');
  const cancelBody = JSON.parse(calls.find((c) => c.url.endsWith('session/cancel')).options.body);
  assert.deepEqual(cancelBody.payload.args, { request: { sessionId: 's1' } });
  const modelBody = JSON.parse(calls.find((c) => c.url.endsWith('session/selectModel')).options.body);
  assert.deepEqual(modelBody.payload.args.request, { sessionId: 's1', provider: 'p', model: 'm' });
});

test('非 2xx 错误不回显原始响应体（避免业务正文/患者资料进日志）', async () => {
  const fetchImpl = async (url, options = {}) => {
    if (options.redirect === 'manual') {
      return {
        status: 303,
        headers: { getSetCookie: () => ['ds_session=abc; Path=/'] },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    return {
      ok: false,
      status: 500,
      text: async () => JSON.stringify({
        result: { ok: false, error: { message: 'boom', details: 'SECRET-CONTENT' } },
      }),
    };
  };
  const client = new DshWebClient({
    launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl,
  });
  await client.authenticate();
  await assert.rejects(client.rpc('session/list'), (error) => {
    assert.match(error.message, /HTTP 500/);
    assert.match(error.message, /boom/);
    assert.equal(error.message.includes('SECRET-CONTENT'), false);
    return true;
  });
});

test('RPC 401 时自动重新交换 Cookie 并重试一次', async () => {
  let authCalls = 0;
  let rpcCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    if (options.redirect === 'manual') {
      authCalls += 1;
      return {
        status: 303,
        headers: { getSetCookie: () => [`ds_session=c${authCalls}; Path=/`] },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    rpcCalls += 1;
    if (rpcCalls === 1) {
      return {
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ result: { ok: false, error: { message: 'unauthorized' } } }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { ok: true, value: { items: [] } } }),
    };
  };
  const client = new DshWebClient({
    launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl,
  });
  await client.authenticate();
  const listed = await client.rpc('session/list');
  assert.deepEqual(listed, { items: [] });
  assert.equal(authCalls, 2);
  assert.equal(rpcCalls, 2);
  assert.equal(client.cookie, 'ds_session=c2');
});

test('bootstrap 交换失败显式报错', async () => {
  const client = new DshWebClient({
    launchUrl: 'http://127.0.0.1:3121/?token=bad',
    fetchImpl: async () => ({
      status: 401,
      headers: { getSetCookie: () => [] },
      arrayBuffer: async () => new ArrayBuffer(0),
    }),
  });
  await assert.rejects(client.authenticate(), /HTTP 401/);
  assert.equal(extractCookie({ headers: { getSetCookie: () => ['a=1; Path=/', 'b=2; Path=/'] } }), 'a=1; b=2');
});

test('openFollow 发送 open 帧、收集 snapshot 与后续事件', async () => {
  const { impl } = authFetch(async () => ({ items: [] }));
  let socketRef;
  const socketFactory = async (url, options) => {
    const socket = new FakeSocket();
    socketRef = socket;
    socketFactory.url = url;
    socketFactory.options = options;
    socket.onSent = (frame, self) => {
      if (frame.type !== 'open') return;
      setImmediate(() => {
        self.emit('message', JSON.stringify({
          type: 'item', streamId: frame.streamId,
          value: { type: 'snapshot', records: [{ type: 'event', event: { type: 'turn/start', time: 1 } }] },
        }));
        self.emit('message', JSON.stringify({
          type: 'item', streamId: frame.streamId,
          value: { type: 'event', event: { type: 'assistant/message' } },
        }));
      });
    };
    return socket;
  };
  const client = new DshWebClient({
    launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl: impl, socketFactory,
  });
  await client.authenticate();
  const follow = await client.openFollow('s1');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(socketFactory.url, 'ws://127.0.0.1:3121/api/remote.mux');
  assert.equal(socketFactory.options.headers.cookie, 'ds_session=abc');
  const open = JSON.parse(socketRef.sent[0]);
  assert.equal(open.endpoint, 'session/follow');
  assert.deepEqual(open.payload.args.request.address, { kind: 'session', sessionId: 's1' });
  assert.deepEqual(follow.events.map((event) => event.type), ['turn/start', 'assistant/message']);
  const seen = [];
  follow.onEvent((event) => seen.push(event.type));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(seen, []);
  follow.close();
  assert.equal(socketRef.closed, true);
});

test('follow 在 snapshot 前结束或出错时 reject', async () => {
  for (const frameType of ['end', 'error']) {
    const { impl } = authFetch(async () => ({ items: [] }));
    let socketRef;
    const socketFactory = async () => {
      const socket = new FakeSocket();
      socketRef = socket;
      socket.onSent = (frame, self) => {
        if (frame.type !== 'open') return;
        setImmediate(() => {
          self.emit('message', JSON.stringify({
            type: frameType,
            streamId: frame.streamId,
            error: frameType === 'error' ? { message: 'boom' } : undefined,
          }));
        });
      };
      return socket;
    };
    const client = new DshWebClient({
      launchUrl: 'http://127.0.0.1:3121/?token=boot', fetchImpl: impl, socketFactory,
    });
    await client.authenticate();
    await assert.rejects(client.openFollow('s1'), frameType === 'end' ? /snapshot/ : /session\/follow 错误/);
    assert.equal(socketRef.closed, true, 'follow 失败后必须关闭 WebSocket，避免连接泄漏');
  }
});
