import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeConfig,
  makeNode,
  makePool,
  sleep,
} from '../dsh-model-gateway/test/helpers.mjs';
import { createGateway } from '../dsh-model-gateway/server.mjs';
import { startFakeUpstream } from '../dsh-model-gateway/fake-upstream.mjs';

const MODEL = 'qwen4-35b-a3b';

async function startTestGateway(config, env = {}) {
  const server = createGateway({ config, env, autoHealthCheck: false });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    server,
    gateway: server.gateway,
    baseURL: `http://127.0.0.1:${address.port}`,
  };
}

async function stopTestGateway(gateway) {
  if (gateway) await gateway.server.gateway.shutdown();
}

async function chatRequest(baseURL, body, { headers = {}, signal } = {}) {
  const response = await fetch(`${baseURL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    json,
  };
}

function chatBody(content = 'hi', overrides = {}) {
  return {
    model: MODEL,
    messages: [{ role: 'user', content }],
    ...overrides,
  };
}

async function poll(check, { timeoutMs = 2000, intervalMs = 5, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(intervalMs);
  }
  throw new Error(`等待超时：${label}`);
}

function completion(content) {
  return {
    id: 'fake',
    object: 'chat.completion',
    model: MODEL,
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      finish_reason: 'stop',
    }],
  };
}

test('T0：缺省使用 65536、enforce 覆盖、超限拒绝、Key 转发、模型列表', async () => {
  const upstream = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, apiKeyEnv: 'FAKE_KEY' })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config, { FAKE_KEY: 'test-key' });
    const first = await chatRequest(gateway.baseURL, chatBody('诊断请求'));
    assert.equal(first.status, 200);
    assert.equal(first.json.choices[0].message.content, 'OK');
    assert.equal(upstream.state.requests.length, 1);
    assert.equal(upstream.state.requests[0].body.max_tokens, 65536);
    assert.equal(upstream.state.requests[0].headers.authorization, 'Bearer test-key');
    assert.equal(upstream.state.requests[0].body.model, MODEL);

    const enforced = await chatRequest(gateway.baseURL, chatBody('短请求', { max_tokens: 8192 }));
    assert.equal(enforced.status, 200);
    assert.equal(upstream.state.requests[1].body.max_tokens, 65536);

    const tooLarge = await chatRequest(gateway.baseURL, chatBody('x', { max_tokens: 65537 }));
    assert.equal(tooLarge.status, 400);
    assert.equal(tooLarge.json.error.code, 'max_tokens_exceeds_model_limit');
    assert.equal(upstream.state.requests.length, 2);

    const models = await (await fetch(`${gateway.baseURL}/v1/models`)).json();
    assert.equal(models.data[0].id, MODEL);
    assert.equal(models.data[0].max_tokens, 65536);
    assert.equal(models.data[0].context_window, 131072);

    const unknown = await chatRequest(gateway.baseURL, {
      model: 'missing-model',
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'model_not_found');
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0：maxTokensPolicy=default 时尊重请求中更小的 max_tokens', async () => {
  const upstream = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      pools: [makePool({ maxTokensPolicy: 'default' })],
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    await chatRequest(gateway.baseURL, chatBody('缺省'));
    await chatRequest(gateway.baseURL, chatBody('自定义', { max_tokens: 8192 }));
    await chatRequest(gateway.baseURL, chatBody('兼容字段', { max_completion_tokens: 4096 }));
    assert.equal(upstream.state.requests[0].body.max_tokens, 65536);
    assert.equal(upstream.state.requests[1].body.max_tokens, 8192);
    assert.equal(upstream.state.requests[2].body.max_tokens, 4096);
    assert.equal(upstream.state.requests[2].body.max_completion_tokens, undefined);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0：上下文超限在进入队列前拒绝', async () => {
  const upstream = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      pools: [makePool({ contextWindow: 2048, maxTokens: 1024, maxTokensPolicy: 'default' })],
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const over = await chatRequest(gateway.baseURL, chatBody('你'.repeat(3000)));
    assert.equal(over.status, 400);
    assert.equal(over.json.error.code, 'context_window_exceeded');
    assert.equal(upstream.state.requests.length, 0);
    const ok = await chatRequest(gateway.baseURL, chatBody('你好'));
    assert.equal(ok.status, 200);
    assert.equal(upstream.state.requests[0].body.max_tokens, 1024);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0：SSE 流式逐块转发 token 与 [DONE]，不整包缓冲', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write('data: {"choices":[{"delta":{"content":"甲"}}]}\n\n');
      await sleep(250);
      res.write('data: [DONE]\n\n');
      res.end();
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const response = await fetch(`${gateway.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chatBody('流式', { stream: true })),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let firstChunkAt = null;
    let doneAt = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        doneAt = performance.now();
        break;
      }
      if (firstChunkAt === null) firstChunkAt = performance.now();
      text += decoder.decode(value, { stream: true });
    }
    assert.match(text, /"content":"甲"/);
    assert.match(text, /data: \[DONE\]/);
    assert.ok(firstChunkAt !== null && doneAt !== null);
    assert.ok(doneAt - firstChunkAt >= 100, `首块=${firstChunkAt} 结束=${doneAt}`);
    assert.equal(upstream.state.requests[0].body.stream, true);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0：流式空闲超时中止响应并释放槽位', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write('data: {"choices":[{"delta":{"content":"A"}}]}\n\n');
      await sleep(300);
      res.write('data: [DONE]\n\n');
      res.end();
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { streamIdleTimeoutMs: 50, maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const response = await fetch(`${gateway.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chatBody('空闲超时', { stream: true })),
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
    } catch {
      // 网关在流式空闲超时后销毁响应，客户端读取被中止属于预期。
    }
    assert.equal(text.includes('[DONE]'), false);
    await poll(() => gateway.gateway.scheduler.stats().nodes.a.running === 0, {
      label: '空闲超时后释放槽位',
    });
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T1：上游 5xx 故障切换到健康节点并剔除失败节点', async () => {
  const failing = await startFakeUpstream({
    handler: async ({ res }) => {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'down' } }));
    },
  });
  const healthy = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      nodes: [
        makeNode({ id: 'a', baseURL: failing.baseURL }),
        makeNode({ id: 'b', baseURL: healthy.baseURL }),
      ],
      defaults: { maxAttempts: 2 },
    });
    gateway = await startTestGateway(config);
    const response = await chatRequest(gateway.baseURL, chatBody('故障切换'));
    assert.equal(response.status, 200);
    assert.equal(response.json.choices[0].message.content, 'OK');
    assert.equal(failing.state.requests.length, 1);
    assert.equal(healthy.state.requests.length, 1);
    const health = await (await fetch(`${gateway.baseURL}/healthz`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.nodes.find((node) => node.id === 'a').healthy, false);
    assert.equal(health.nodes.find((node) => node.id === 'b').healthy, true);
  } finally {
    await stopTestGateway(gateway);
    await failing.close();
    await healthy.close();
  }
});

test('T1：健康检查剔除失败节点，恢复后重新参与路由，全部不健康返回 503', async () => {
  const first = await startFakeUpstream({ healthStatus: 500 });
  const second = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      nodes: [
        makeNode({ id: 'a', baseURL: first.baseURL }),
        makeNode({ id: 'b', baseURL: second.baseURL }),
      ],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    await gateway.gateway.healthMonitor.checkOnce();
    assert.equal(gateway.gateway.registry.isHealthy('a'), false);
    assert.equal(gateway.gateway.registry.isHealthy('b'), true);
    let response = await chatRequest(gateway.baseURL, chatBody('健康节点'));
    assert.equal(response.status, 200);
    assert.equal(first.state.requests.length, 0);
    assert.equal(second.state.requests.length, 1);

    first.state.healthStatus = 200;
    second.state.healthStatus = 500;
    await gateway.gateway.healthMonitor.checkOnce();
    assert.equal(gateway.gateway.registry.isHealthy('a'), true);
    assert.equal(gateway.gateway.registry.isHealthy('b'), false);
    response = await chatRequest(gateway.baseURL, chatBody('恢复节点'));
    assert.equal(response.status, 200);
    assert.equal(first.state.requests.length, 1);
    assert.equal(second.state.requests.length, 1);

    first.state.healthStatus = 500;
    await gateway.gateway.healthMonitor.checkOnce();
    response = await chatRequest(gateway.baseURL, chatBody('无健康节点'));
    assert.equal(response.status, 503);
    assert.equal(response.json.error.code, 'no_available_node');
  } finally {
    await stopTestGateway(gateway);
    await first.close();
    await second.close();
  }
});

test('T1/T2：多模型池 healthz 在所有池都有健康节点前保持 degraded', async () => {
  const first = await startFakeUpstream({ healthStatus: 500 });
  const second = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      pools: [
        makePool({ id: 'dsh', model: MODEL }),
        makePool({ id: 'aux', model: 'aux-model' }),
      ],
      nodes: [
        makeNode({ id: 'a', pool: 'dsh', baseURL: first.baseURL }),
        makeNode({ id: 'c', pool: 'aux', baseURL: second.baseURL }),
      ],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    await gateway.gateway.healthMonitor.checkOnce();
    const degradedHealthResponse = await fetch(`${gateway.baseURL}/healthz`);
    assert.equal(degradedHealthResponse.status, 200);
    let health = await degradedHealthResponse.json();
    assert.equal(health.status, 'degraded');
    assert.equal(health.pools.find((pool) => pool.id === 'dsh').ready, false);
    assert.equal(health.pools.find((pool) => pool.id === 'aux').ready, true);
    const degradedReadyResponse = await fetch(`${gateway.baseURL}/readyz`);
    assert.equal(degradedReadyResponse.status, 503);
    assert.equal((await degradedReadyResponse.json()).status, 'degraded');
    first.state.healthStatus = 200;
    await gateway.gateway.healthMonitor.checkOnce();
    health = await (await fetch(`${gateway.baseURL}/healthz`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.pools.every((pool) => pool.ready), true);
    const readyResponse = await fetch(`${gateway.baseURL}/readyz`);
    assert.equal(readyResponse.status, 200);
    assert.equal((await readyResponse.json()).status, 'ok');
  } finally {
    await stopTestGateway(gateway);
    await first.close();
    await second.close();
  }
});

test('T0/T1：单节点并发上限为 1 时不超卖', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      await sleep(80);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion('OK')));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const [left, right] = await Promise.all([
      chatRequest(gateway.baseURL, chatBody('并发一')),
      chatRequest(gateway.baseURL, chatBody('并发二')),
    ]);
    assert.equal(left.status, 200);
    assert.equal(right.status, 200);
    assert.equal(upstream.state.requests.length, 2);
    assert.equal(upstream.state.maxActive, 1);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T2：高优先级先获得槽位，且不抢占运行中请求', async () => {
  let releaseBlocker;
  const blockerGate = new Promise((resolve) => {
    releaseBlocker = resolve;
  });
  const upstream = await startFakeUpstream({
    handler: async ({ res, body }) => {
      const content = body.messages[0].content;
      if (content === 'blocker') await blockerGate;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion(content)));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { queueTimeoutMs: 2000, maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const blockerPromise = chatRequest(gateway.baseURL, chatBody('blocker'));
    await poll(() => upstream.state.requests.length === 1, { label: 'blocker 进入上游' });
    const lowPromise = chatRequest(gateway.baseURL, chatBody('low'), {
      headers: { 'x-dsh-priority': 'low' },
    });
    await poll(() => gateway.gateway.scheduler.stats().pools.dsh.queueLength === 1, {
      label: 'low 排队',
    });
    const highPromise = chatRequest(gateway.baseURL, chatBody('high'), {
      headers: { 'x-dsh-priority': 'high' },
    });
    await poll(() => gateway.gateway.scheduler.stats().pools.dsh.queueLength === 2, {
      label: 'high 排队',
    });
    releaseBlocker();
    const [blocker, low, high] = await Promise.all([blockerPromise, lowPromise, highPromise]);
    assert.equal(blocker.status, 200);
    assert.equal(low.status, 200);
    assert.equal(high.status, 200);
    assert.deepEqual(
      upstream.state.requests.map((record) => record.body.messages[0].content),
      ['blocker', 'high', 'low'],
    );
  } finally {
    releaseBlocker?.();
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0/T2：排队超时返回 429 queue_timeout 并带 Retry-After', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res, body }) => {
      if (body.messages[0].content === 'blocker') await sleep(300);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion('OK')));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { queueTimeoutMs: 30, maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const blocker = chatRequest(gateway.baseURL, chatBody('blocker'));
    await poll(() => upstream.state.requests.length === 1, { label: 'blocker 进入上游' });
    const timedOut = await chatRequest(gateway.baseURL, chatBody('queued'));
    assert.equal(timedOut.status, 429);
    assert.equal(timedOut.json.error.code, 'queue_timeout');
    assert.equal(timedOut.headers.get('retry-after'), '1');
    const first = await blocker;
    assert.equal(first.status, 200);
    assert.equal(upstream.state.requests.length, 1);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0/T2：排队字节预算提前拒绝大请求', async () => {
  let releaseBlocker;
  const blockerGate = new Promise((resolve) => {
    releaseBlocker = resolve;
  });
  const upstream = await startFakeUpstream({
    handler: async ({ res, body }) => {
      if (body.messages[0].content === 'blocker') await blockerGate;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion('OK')));
    },
  });
  let gateway;
  try {
    const bigBody = chatBody('queued-big-'.repeat(10));
    assert.ok(Buffer.byteLength(JSON.stringify(bigBody)) > 100);
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: {
        queueTimeoutMs: 2000,
        maxQueuedRequests: 10,
        maxQueuedBytes: 100,
        maxAttempts: 1,
      },
    });
    gateway = await startTestGateway(config);
    const blocker = chatRequest(gateway.baseURL, chatBody('blocker'));
    await poll(() => upstream.state.requests.length === 1, { label: 'blocker 进入上游' });
    const rejected = await chatRequest(gateway.baseURL, bigBody);
    assert.equal(rejected.status, 429);
    assert.equal(rejected.json.error.code, 'queue_full');
    assert.match(rejected.json.error.message, /字节/);
    assert.equal(upstream.state.requests.length, 1);
    releaseBlocker();
    const first = await blocker;
    assert.equal(first.status, 200);
  } finally {
    releaseBlocker?.();
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0/T1：客户端断开时取消排队与释放运行中槽位', async () => {
  let releaseBlocker;
  const blockerGate = new Promise((resolve) => {
    releaseBlocker = resolve;
  });
  let releaseRun;
  const runGate = new Promise((resolve) => {
    releaseRun = resolve;
  });
  const upstream = await startFakeUpstream({
    handler: async ({ res, body }) => {
      const content = body.messages[0].content;
      if (content === 'blocker') await blockerGate;
      if (content === 'slow-run') await runGate;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion(content)));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { queueTimeoutMs: 1000, maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const blocker = chatRequest(gateway.baseURL, chatBody('blocker'));
    await poll(() => upstream.state.requests.length === 1, { label: 'blocker 进入上游' });

    const queuedController = new AbortController();
    const queued = fetch(`${gateway.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chatBody('queued-cancel')),
      signal: queuedController.signal,
    });
    await poll(() => gateway.gateway.scheduler.stats().pools.dsh.queueLength === 1, {
      label: '排队请求入队',
    });
    queuedController.abort();
    await assert.rejects(queued);
    await poll(() => gateway.gateway.scheduler.stats().pools.dsh.queueLength === 0, {
      label: '排队取消清理',
    });
    releaseBlocker();
    const first = await blocker;
    assert.equal(first.status, 200);
    assert.equal(upstream.state.requests.length, 1);

    const runningController = new AbortController();
    const running = fetch(`${gateway.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chatBody('slow-run')),
      signal: runningController.signal,
    });
    await poll(() => upstream.state.requests.length === 2, { label: '运行中请求进入上游' });
    runningController.abort();
    await assert.rejects(running);
    await poll(() => gateway.gateway.scheduler.stats().nodes.a.running === 0, {
      label: '运行中取消释放槽位',
    });
    assert.ok(upstream.state.aborted >= 1);
    releaseRun();
  } finally {
    releaseBlocker?.();
    releaseRun?.();
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0：上游 4xx 错误透传', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      res.writeHead(422, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad input', code: 'fake_bad' } }));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const response = await chatRequest(gateway.baseURL, chatBody('4xx'));
    assert.equal(response.status, 422);
    assert.equal(response.json.error.code, 'fake_bad');
    assert.equal(upstream.state.requests.length, 1);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0/T1：上游 5xx 重试耗尽返回 502 upstream_failed', async () => {
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream broke' } }));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 2 },
    });
    gateway = await startTestGateway(config);
    const response = await chatRequest(gateway.baseURL, chatBody('5xx'));
    assert.equal(response.status, 502);
    assert.equal(response.json.error.code, 'upstream_failed');
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T0/T1：上游响应头超时返回 504 upstream_timeout 并释放槽位', async () => {
  let calls = 0;
  const upstream = await startFakeUpstream({
    handler: async ({ res }) => {
      calls += 1;
      if (calls === 1) await sleep(200);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion('OK')));
    },
  });
  let gateway;
  try {
    const config = makeConfig({
      nodes: [makeNode({ baseURL: upstream.baseURL, maxConcurrency: 1 })],
      defaults: { headersTimeoutMs: 40, responseTimeoutMs: 1000, maxAttempts: 1, unhealthyThreshold: 5 },
    });
    gateway = await startTestGateway(config);
    const timedOut = await chatRequest(gateway.baseURL, chatBody('超时'));
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.json.error.code, 'upstream_timeout');
    assert.equal(gateway.gateway.scheduler.stats().nodes.a.running, 0);
    await sleep(220);
    const next = await chatRequest(gateway.baseURL, chatBody('恢复'));
    assert.equal(next.status, 200);
    assert.equal(upstream.state.requests.length, 2);
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});

test('T2：跨模型池调度互不阻塞', async () => {
  let releaseDsh;
  const dshGate = new Promise((resolve) => {
    releaseDsh = resolve;
  });
  const dshUpstream = await startFakeUpstream({
    handler: async ({ res, body }) => {
      if (body.messages[0].content === 'dsh-slow') await dshGate;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completion('dsh')));
    },
  });
  const auxUpstream = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      pools: [
        makePool({ id: 'dsh', model: MODEL }),
        makePool({ id: 'aux', model: 'aux-model' }),
      ],
      nodes: [
        makeNode({ id: 'a', baseURL: dshUpstream.baseURL }),
        makeNode({ id: 'c', pool: 'aux', baseURL: auxUpstream.baseURL }),
      ],
      defaults: { maxAttempts: 1, queueTimeoutMs: 1000 },
    });
    gateway = await startTestGateway(config);
    let dshDone = false;
    const dshPromise = chatRequest(gateway.baseURL, chatBody('dsh-slow')).then((result) => {
      dshDone = true;
      return result;
    });
    await poll(() => dshUpstream.state.requests.length === 1, { label: 'dsh 进入上游' });
    const aux = await chatRequest(gateway.baseURL, {
      model: 'aux-model',
      messages: [{ role: 'user', content: 'aux' }],
    });
    assert.equal(aux.status, 200);
    assert.equal(auxUpstream.state.requests.length, 1);
    await sleep(20);
    assert.equal(dshDone, false);
    releaseDsh();
    const dsh = await dshPromise;
    assert.equal(dsh.status, 200);
  } finally {
    releaseDsh?.();
    await stopTestGateway(gateway);
    await dshUpstream.close();
    await auxUpstream.close();
  }
});

test('T0：请求校验与路由错误契约', async () => {
  const upstream = await startFakeUpstream();
  let gateway;
  try {
    const config = makeConfig({
      server: { maxBodyBytes: 512 },
      nodes: [makeNode({ baseURL: upstream.baseURL })],
      defaults: { maxAttempts: 1 },
    });
    gateway = await startTestGateway(config);
    const invalidJson = await fetch(`${gateway.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await invalidJson.json()).error.code, 'invalid_json');

    const missingModel = await chatRequest(gateway.baseURL, {
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(missingModel.status, 400);
    assert.equal(missingModel.json.error.code, 'missing_model');

    const invalidMessages = await chatRequest(gateway.baseURL, { model: MODEL, messages: [] });
    assert.equal(invalidMessages.status, 400);
    assert.equal(invalidMessages.json.error.code, 'invalid_messages');

    const invalidStream = await chatRequest(gateway.baseURL, chatBody('x', { stream: 'yes' }));
    assert.equal(invalidStream.status, 400);
    assert.equal(invalidStream.json.error.code, 'invalid_stream');

    const unknownPriority = await chatRequest(gateway.baseURL, chatBody('x'), {
      headers: { 'x-dsh-priority': 'urgent' },
    });
    assert.equal(unknownPriority.status, 400);
    assert.equal(unknownPriority.json.error.code, 'unknown_priority');
    const prototypePriority = await chatRequest(gateway.baseURL, chatBody('x'), {
      headers: { 'x-dsh-priority': 'constructor' },
    });
    assert.equal(prototypePriority.status, 400);
    assert.equal(prototypePriority.json.error.code, 'unknown_priority');

    const invalidMaxTokens = await chatRequest(gateway.baseURL, chatBody('x', { max_tokens: 0 }));
    assert.equal(invalidMaxTokens.status, 400);
    assert.equal(invalidMaxTokens.json.error.code, 'invalid_max_tokens');

    const wrongMethod = await fetch(`${gateway.baseURL}/v1/chat/completions`);
    assert.equal(wrongMethod.status, 405);
    assert.equal((await wrongMethod.json()).error.code, 'method_not_allowed');

    const notFound = await fetch(`${gateway.baseURL}/v1/unknown`);
    assert.equal(notFound.status, 404);
    assert.equal((await notFound.json()).error.code, 'not_found');

    const health = await fetch(`${gateway.baseURL}/healthz`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.service, 'dsh-model-gateway');
    const healthAlias = await fetch(`${gateway.baseURL}/health`);
    assert.equal(healthAlias.status, 200);

    const tooLarge = await chatRequest(gateway.baseURL, chatBody('x'.repeat(700)));
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.json.error.code, 'request_too_large');
  } finally {
    await stopTestGateway(gateway);
    await upstream.close();
  }
});
