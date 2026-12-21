/**
 * 本地 fake OpenAI-compatible 上游（HTTP/SSE），用于契约测试与隔离验证。
 * 不连接真实 NInfer / GPU；只记录请求元数据，不打印 Prompt 正文。
 */

import http from 'node:http';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readAll(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startFakeUpstream({
  healthStatus = 200,
  delayMs = 0,
  streamDelayMs = 10,
  handler = null,
  name = 'fake-upstream',
} = {}) {
  const state = {
    name,
    requests: [],
    healthStatus,
    healthChecks: 0,
    active: 0,
    maxActive: 0,
    aborted: 0,
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      state.healthChecks += 1;
      res.writeHead(state.healthStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] }));
      return;
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    let raw;
    try {
      raw = await readAll(req);
    } catch {
      return;
    }
    let body = null;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid json' } }));
      return;
    }
    const record = {
      body,
      headers: { ...req.headers },
      receivedAt: Date.now(),
    };
    state.requests.push(record);
    state.active += 1;
    state.maxActive = Math.max(state.maxActive, state.active);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.active = Math.max(0, state.active - 1);
    };
    res.on('error', () => {});
    res.on('finish', release);
    res.on('close', () => {
      if (!res.writableEnded) state.aborted += 1;
      release();
    });
    req.on('aborted', () => {
      state.aborted += 1;
    });
    try {
      if (handler) {
        await handler({ req, res, body, state, record });
        return;
      }
      if (delayMs > 0) await sleep(delayMs);
      if (body.stream === true) {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        });
        const events = [
          'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
          'data: [DONE]\n\n',
        ];
        for (const event of events) {
          res.write(event);
          if (streamDelayMs > 0) await sleep(streamDelayMs);
        }
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'fake-completion',
        object: 'chat.completion',
        model: body.model,
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'OK' },
          finish_reason: 'stop',
        }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: { message: error.message } }));
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}`;

  return {
    server,
    state,
    url,
    baseURL: `${url}/v1`,
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
