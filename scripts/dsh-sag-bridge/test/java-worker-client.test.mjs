import test from 'node:test';
import assert from 'node:assert/strict';

import { JavaWorkerClient } from '../java-worker-client.mjs';

function fakeFetch(responseFactory) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    const { status = 200, body = {} } = responseFactory ? responseFactory(url, options) : {};
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    };
  };
  return { impl, calls };
}

test('claim/input/heartbeat/complete/fail/cancel 路径、鉴权头与请求体', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: { tasks: [] } }));
  const client = new JavaWorkerClient({
    baseUrl: 'http://127.0.0.1:8081/',
    apiKey: 'secret-key',
    workerId: 'w1',
    fetchImpl: impl,
  });
  await client.claim({
    slots: 1, dshInstanceId: 'a1', leaseSeconds: 60,
    supportedTaskKinds: ['diagnosis', 'record'],
  });
  await client.input(7);
  await client.heartbeat(7, 60);
  await client.complete(7, {
    content: '正文', route: 'sag-wiki/dsh', templateVersion: 'v1',
    dshInstanceId: 'a1', dshSessionId: 's1', auditJson: '{"ok":true}',
  });
  await client.fail(7, {
    errorMessage: '失败', dshInstanceId: 'a1', dshSessionId: 's1', auditJson: null,
  });
  await client.cancel(7, '用户取消');

  assert.equal(calls[0].url, 'http://127.0.0.1:8081/api/dsh-worker/tasks/claim');
  assert.equal(calls[0].options.headers['X-DSH-Worker-Key'], 'secret-key');
  assert.deepEqual(calls[0].body, {
    workerId: 'w1', slots: 1, dshInstanceId: 'a1', leaseSeconds: 60,
    supportedTaskKinds: ['diagnosis', 'record'],
  });
  assert.equal(calls[1].url, 'http://127.0.0.1:8081/api/dsh-worker/tasks/7/input');
  assert.deepEqual(calls[1].body, { workerId: 'w1' });
  assert.deepEqual(calls[2].body, { workerId: 'w1', leaseSeconds: 60 });
  assert.equal(calls[3].url, 'http://127.0.0.1:8081/api/dsh-worker/tasks/7/complete');
  assert.equal(calls[3].body.content, '正文');
  assert.equal(calls[3].body.dshSessionId, 's1');
  assert.equal(calls[4].url.endsWith('/7/fail'), true);
  assert.equal(calls[4].body.errorMessage, '失败');
  assert.equal(calls[5].url.endsWith('/7/cancel'), true);
  assert.deepEqual(calls[5].body, { workerId: 'w1', reason: '用户取消' });
});

test('非 2xx 保留 HTTP 状态与 reason，便于 worker 识别租约丢失', async () => {
  const { impl } = fakeFetch(() => ({
    status: 409, body: { error: '任务租约已过期', reason: 'LEASE_LOST' },
  }));
  const client = new JavaWorkerClient({
    baseUrl: 'http://127.0.0.1:8081', apiKey: 'k', workerId: 'w1', fetchImpl: impl,
  });
  await assert.rejects(client.input(1), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.reason, 'LEASE_LOST');
    assert.match(error.message, /任务租约已过期/);
    return true;
  });
});

test('构造参数缺失显式失败', () => {
  assert.throws(() => new JavaWorkerClient({ baseUrl: '', apiKey: 'k', workerId: 'w' }), /缺少 Java 主控地址/);
  assert.throws(() => new JavaWorkerClient({ baseUrl: 'http://x', apiKey: '', workerId: 'w' }), /缺少 worker API key/);
  assert.throws(() => new JavaWorkerClient({ baseUrl: 'http://x', apiKey: 'k', workerId: '' }), /缺少 workerId/);
});
