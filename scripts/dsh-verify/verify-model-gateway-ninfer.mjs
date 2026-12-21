#!/usr/bin/env node
/**
 * 真实 NInfer 隔离验证（非 CI 门禁）：
 *   gateway -> 透明记录代理 -> 本机 NInfer（默认 127.0.0.1:5080/v1）
 *
 * 只验证两件事：
 *   1) 网关把 Qwen4 请求的实际 max_tokens 设为 65536；
 *   2) 真实模型完成非流式与流式请求，流式包含 [DONE]。
 * 不打印 API Key、Prompt 正文或完整模型输出。
 */

import { normalizeConfig } from '../dsh-model-gateway/model-config.mjs';
import { createGateway } from '../dsh-model-gateway/server.mjs';
import { startFakeUpstream } from '../dsh-model-gateway/fake-upstream.mjs';

const NINFER_BASE_URL = (process.env.NINFER_BASE_URL || 'http://127.0.0.1:5080/v1').replace(/\/+$/, '');
const MODEL = process.env.MODEL_ID || 'qwen4-35b-a3b';
const NINFER_KEY = process.env.NINFER_GATEWAY_KEY || '';

function authHeaders() {
  return NINFER_KEY ? { authorization: `Bearer ${NINFER_KEY}` } : {};
}

async function checkNInfer() {
  const response = await fetch(`${NINFER_BASE_URL}/models`, { headers: authHeaders() });
  if (!response.ok) throw new Error(`NInfer /models 返回 ${response.status}`);
  const data = await response.json();
  const models = (data.data || []).map((item) => item.id);
  if (!models.includes(MODEL)) {
    throw new Error(`NInfer 未提供模型 ${MODEL}，当前模型：${models.join(', ')}`);
  }
  return models;
}

function buildConfig(recorderBaseURL) {
  return normalizeConfig({
    server: { host: '127.0.0.1', port: 0 },
    defaults: {
      queueTimeoutMs: 60000,
      headersTimeoutMs: 30000,
      responseTimeoutMs: 900000,
      streamIdleTimeoutMs: 900000,
      healthCheckIntervalMs: 600000,
      healthCheckTimeoutMs: 3000,
      unhealthyThreshold: 1,
      healthyThreshold: 1,
      maxAttempts: 1,
      maxQueueLength: 10,
    },
    defaultPriority: 'normal',
    priorities: { high: { level: 0 }, normal: { level: 1 }, low: { level: 2 } },
    pools: [{
      id: 'dsh',
      model: MODEL,
      contextWindow: 131072,
      maxTokens: 65536,
      maxTokensPolicy: 'enforce',
      quotas: {
        high: { maxConcurrent: 1, maxQueued: 10 },
        normal: { maxConcurrent: 1, maxQueued: 10 },
        low: { maxConcurrent: 1, maxQueued: 10 },
      },
    }],
    nodes: [{
      id: 'local-ninfer-recorder',
      pool: 'dsh',
      baseURL: recorderBaseURL,
      apiKeyEnv: null,
      healthPath: '/models',
      upstreamPath: '/chat/completions',
      maxConcurrency: 1,
      weight: 1,
      contextWindow: 131072,
    }],
  });
}

async function forwardToNInfer({ res, body }) {
  const response = await fetch(`${NINFER_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  });
  const contentType = response.headers.get('content-type') || 'application/json';
  res.writeHead(response.status, { 'content-type': contentType });
  if (body.stream === true && response.body) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
    res.end();
    return;
  }
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function main() {
  const models = await checkNInfer();
  console.log(`NInfer 可用，模型：${models.join(', ')}`);
  const recorder = await startFakeUpstream({
    handler: async ({ res, body }) => forwardToNInfer({ res, body }),
  });
  const config = buildConfig(recorder.baseURL);
  const server = createGateway({ config, env: {}, autoHealthCheck: false });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const gatewayURL = `http://127.0.0.1:${address.port}`;
  try {
    const nonStreamResponse = await fetch(`${gatewayURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: '只回复OK，不要思考' }],
        max_tokens: 8192,
      }),
    });
    const nonStreamText = await nonStreamResponse.text();
    let nonStreamJson = null;
    try {
      nonStreamJson = JSON.parse(nonStreamText);
    } catch {
      nonStreamJson = null;
    }
    const nonStreamFinish = nonStreamJson?.choices?.[0]?.finish_reason;
    const nonStreamContent = nonStreamJson?.choices?.[0]?.message?.content || '';
    console.log(`非流式：status=${nonStreamResponse.status} finish=${nonStreamFinish} contentLen=${nonStreamContent.length}`);
    if (nonStreamResponse.status !== 200) throw new Error(`非流式请求失败：${nonStreamResponse.status}`);
    if (nonStreamFinish === 'length') throw new Error('非流式响应仍被截断');
    if (!nonStreamContent) throw new Error('非流式响应没有正文');

    const streamResponse = await fetch(`${gatewayURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: '只回复OK，不要思考' }],
        stream: true,
      }),
    });
    if (streamResponse.status !== 200) throw new Error(`流式请求失败：${streamResponse.status}`);
    const reader = streamResponse.body.getReader();
    const decoder = new TextDecoder();
    let streamText = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      streamText += decoder.decode(value, { stream: true });
    }
    const hasDone = streamText.includes('data: [DONE]');
    const hasData = streamText.includes('data: {');
    console.log(`流式：status=${streamResponse.status} bytes=${streamText.length} data=${hasData} done=${hasDone}`);
    if (!hasData || !hasDone) throw new Error('流式响应缺少 data 事件或 [DONE]');

    const recordedMaxTokens = recorder.state.requests.map((record) => record.body.max_tokens);
    console.log(`上游实际收到的 max_tokens：${recordedMaxTokens.join(', ')}`);
    if (recordedMaxTokens.length !== 2 || recordedMaxTokens.some((value) => value !== 65536)) {
      throw new Error('网关没有把请求 max_tokens 设为 65536');
    }
    console.log('真实 NInfer 隔离验证通过（参数 65536 + 非流式/流式完成）');
  } finally {
    await server.gateway.shutdown();
    await recorder.close();
  }
}

main().catch((error) => {
  console.error(`真实 NInfer 隔离验证失败：${error.message}`);
  process.exit(1);
});
