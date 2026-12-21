#!/usr/bin/env node
/**
 * DSH 独立模型网关（OpenAI-compatible）。
 *
 * 端点：
 *   GET  /healthz
 *   GET  /v1/models
 *   POST /v1/chat/completions
 *
 * 模型参数来自 config/model-gateway.config.json；不读取、不修改 Prompt 模板。
 */

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFile, findPoolByModel, estimateInputTokens } from './model-config.mjs';
import { NodeRegistry } from './node-registry.mjs';
import { GatewayScheduler } from './scheduler.mjs';
import { HealthMonitor } from './health.mjs';
import { forwardOnce, UpstreamFailure } from './upstream.mjs';
import { GatewayError, toOpenAiError } from './errors.mjs';

const MODULE_PATH = fileURLToPath(import.meta.url);
const DEFAULT_CONFIG_PATH = path.join(path.dirname(MODULE_PATH), 'config', 'model-gateway.config.json');

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sendJson(res, status, body, headers = {}) {
  if (res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function sendError(res, error) {
  if (res.writableEnded || res.destroyed) return;
  const mapped = toOpenAiError(error);
  if (res.headersSent) {
    res.end();
    return;
  }
  const headers = {};
  if (mapped.retryAfter) headers['retry-after'] = String(mapped.retryAfter);
  sendJson(res, mapped.status, mapped.body, headers);
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        fail(new GatewayError(413, 'request_too_large', '请求体超过网关上限'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => fail(new GatewayError(400, 'request_read_failed', '读取请求体失败')));
    req.on('aborted', () => fail(new GatewayError(499, 'client_closed', '客户端已断开')));
  });
}

function healthPayload(gateway) {
  const stats = gateway.scheduler.stats();
  const nodes = gateway.registry.snapshot().map((node) => ({
    ...node,
    running: stats.nodes[node.id]?.running ?? 0,
  }));
  const pools = gateway.config.pools.map((pool) => {
    const poolNodes = nodes.filter((node) => node.poolId === pool.id);
    const enabledNodes = poolNodes.filter((node) => node.enabled);
    const healthyNodeCount = enabledNodes.filter((node) => node.healthy).length;
    return {
      id: pool.id,
      model: pool.model,
      contextWindow: pool.contextWindow,
      maxTokens: pool.maxTokens,
      maxTokensPolicy: pool.maxTokensPolicy,
      quotas: pool.quotas,
      ready: healthyNodeCount > 0,
      nodeCount: enabledNodes.length,
      healthyNodeCount,
      queue: stats.pools[pool.id],
    };
  });
  const allPoolsReady = pools.length > 0 && pools.every((pool) => pool.ready);
  return {
    status: allPoolsReady ? 'ok' : 'degraded',
    service: 'dsh-model-gateway',
    nodes,
    pools,
    queue: stats.queue,
  };
}

function modelsPayload(config) {
  return {
    object: 'list',
    data: config.pools.map((pool) => ({
      id: pool.model,
      object: 'model',
      created: 0,
      owned_by: 'dsh-model-gateway',
      context_window: pool.contextWindow,
      max_tokens: pool.maxTokens,
    })),
  };
}

function toGatewayError(failure) {
  if (failure instanceof GatewayError) return failure;
  if (failure instanceof UpstreamFailure) {
    if (failure.code === 'upstream_timeout') {
      return new GatewayError(504, 'upstream_timeout', failure.message, { type: 'server_error' });
    }
    if (failure.code === 'upstream_api_key_missing') {
      return new GatewayError(503, 'upstream_api_key_missing', failure.message, { type: 'server_error' });
    }
    if (failure.code === 'upstream_response_too_large') {
      return new GatewayError(502, 'upstream_response_too_large', failure.message, { type: 'server_error' });
    }
    if (failure.code === 'client_closed') {
      return new GatewayError(499, 'client_closed', failure.message);
    }
    return new GatewayError(502, 'upstream_failed', failure.message, { type: 'server_error' });
  }
  return new GatewayError(502, 'upstream_failed', '上游请求失败', { type: 'server_error' });
}

function parsePriority(config, header) {
  if (header === undefined) return config.defaultPriority;
  const value = String(Array.isArray(header) ? header[0] : header).trim().toLowerCase();
  if (!value) return config.defaultPriority;
  if (!Object.hasOwn(config.priorities, value)) {
    throw new GatewayError(400, 'unknown_priority', `未知优先级：${value}`);
  }
  return value;
}

function resolveMaxTokens(pool, body) {
  const hasMaxTokens = body.max_tokens !== undefined;
  const hasMaxCompletion = body.max_completion_tokens !== undefined;
  const raw = hasMaxTokens ? body.max_tokens : (hasMaxCompletion ? body.max_completion_tokens : undefined);
  let requested = null;
  if (raw !== undefined) {
    if (!Number.isInteger(raw) || raw <= 0) {
      throw new GatewayError(400, 'invalid_max_tokens', 'max_tokens 必须是正整数');
    }
    if (raw > pool.maxTokens) {
      throw new GatewayError(
        400,
        'max_tokens_exceeds_model_limit',
        `max_tokens=${raw} 超过模型池 ${pool.id} 的上限 ${pool.maxTokens}`,
      );
    }
    requested = raw;
  }
  return pool.maxTokensPolicy === 'enforce'
    ? pool.maxTokens
    : (requested === null ? pool.maxTokens : requested);
}

async function handleChatCompletions(req, res, gateway) {
  const { config, env, registry, scheduler } = gateway;
  let raw = await readRequestBody(req, config.server.maxBodyBytes);
  let body;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new GatewayError(400, 'invalid_json', '请求体不是合法 JSON');
  }
  const requestBytes = raw.length;
  raw = null;
  if (!isObject(body)) throw new GatewayError(400, 'invalid_request', '请求体必须是 JSON 对象');
  if (typeof body.model !== 'string' || !body.model.trim()) {
    throw new GatewayError(400, 'missing_model', '缺少 model 字段');
  }
  const pool = findPoolByModel(config, body.model.trim());
  if (!pool) {
    throw new GatewayError(404, 'model_not_found', `未配置模型：${body.model}`);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new GatewayError(400, 'invalid_messages', 'messages 必须是非空数组');
  }
  if (body.stream !== undefined && typeof body.stream !== 'boolean') {
    throw new GatewayError(400, 'invalid_stream', 'stream 必须是布尔值');
  }
  const stream = body.stream === true;
  const priorityName = parsePriority(config, req.headers['x-dsh-priority']);
  const finalMaxTokens = resolveMaxTokens(pool, body);
  const forwardBody = {
    ...body,
    model: pool.model,
    max_tokens: finalMaxTokens,
    stream,
  };
  delete forwardBody.max_completion_tokens;
  const requiredContext = estimateInputTokens(forwardBody) + finalMaxTokens;
  if (requiredContext > pool.contextWindow) {
    throw new GatewayError(
      400,
      'context_window_exceeded',
      `请求所需上下文 ${requiredContext} 超过模型池 ${pool.id} 的 ${pool.contextWindow}`,
    );
  }
  body = null;
  if (res.destroyed) return;

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  const excluded = new Set();
  let lastFailure = null;
  const maxAttempts = Math.max(1, config.defaults.maxAttempts);
  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let lease;
      try {
        lease = await scheduler.acquire({
          poolId: pool.id,
          priority: priorityName,
          requiredContext,
          requestBytes,
          signal: controller.signal,
          excludeNodeIds: excluded,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        // 已有上游失败时，重试拿不到节点应返回最后一次上游失败的真实原因
        // （超时/5xx），而不是被排除后的“无可用节点”。
        if (lastFailure) throw toGatewayError(lastFailure);
        throw error;
      }
      const node = registry.get(lease.nodeId);
      try {
        const result = await forwardOnce({
          node,
          body: forwardBody,
          stream,
          res,
          env,
          signal: controller.signal,
          headersTimeoutMs: config.defaults.headersTimeoutMs,
          responseTimeoutMs: config.defaults.responseTimeoutMs,
          streamIdleTimeoutMs: config.defaults.streamIdleTimeoutMs,
        });
        const streamFailed = Boolean(result?.streamError) && !controller.signal.aborted;
        const changed = streamFailed
          ? registry.recordFailure(node.id)
          : registry.recordSuccess(node.id);
        if (changed) scheduler.notifyNodeStateChanged();
        return result;
      } catch (error) {
        if (!(error instanceof UpstreamFailure)) throw error;
        lastFailure = error;
        if (controller.signal.aborted || res.destroyed || lastFailure.code === 'client_closed') return;
        if (!lastFailure.retryable) throw toGatewayError(lastFailure);
        const changed = registry.recordFailure(node.id);
        if (changed) scheduler.notifyNodeStateChanged();
        excluded.add(node.id);
        if (attempt + 1 >= maxAttempts) break;
      } finally {
        lease.release();
      }
    }
    throw toGatewayError(lastFailure);
  } finally {
    res.removeListener('close', onClose);
  }
}

async function handleRequest(req, res, gateway) {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    if (req.method === 'GET' && (pathname === '/healthz' || pathname === '/health')) {
      sendJson(res, 200, healthPayload(gateway));
      return;
    }
    if (req.method === 'GET' && pathname === '/readyz') {
      const payload = healthPayload(gateway);
      sendJson(res, payload.status === 'ok' ? 200 : 503, payload);
      return;
    }
    if (req.method === 'GET' && pathname === '/v1/models') {
      sendJson(res, 200, modelsPayload(gateway.config));
      return;
    }
    if (pathname === '/v1/chat/completions') {
      if (req.method !== 'POST') {
        sendJson(res, 405, {
          error: {
            message: '仅支持 POST',
            type: 'invalid_request_error',
            code: 'method_not_allowed',
          },
        }, { allow: 'POST' });
        return;
      }
      await handleChatCompletions(req, res, gateway);
      return;
    }
    throw new GatewayError(404, 'not_found', '未找到接口');
  } catch (error) {
    sendError(res, error);
  }
}

export function createGateway({ config, env = process.env, autoHealthCheck = true } = {}) {
  if (!config || !Array.isArray(config.pools) || !Array.isArray(config.nodes)) {
    throw new Error('createGateway 需要规范化后的配置');
  }
  const registry = new NodeRegistry(config.nodes, config.defaults);
  const scheduler = new GatewayScheduler({
    nodes: config.nodes,
    pools: config.pools,
    priorities: config.priorities,
    defaults: config.defaults,
    registry,
  });
  const healthMonitor = new HealthMonitor({
    registry,
    intervalMs: config.defaults.healthCheckIntervalMs,
    timeoutMs: config.defaults.healthCheckTimeoutMs,
    env,
    onStateChange: () => scheduler.notifyNodeStateChanged(),
  });
  const server = http.createServer((req, res) => {
    // 客户端中断时 ServerResponse 可能异步发出 error；由 close 监听负责
    // 取消上游，这里只防止未处理的 error 事件影响进程。
    res.on('error', () => {});
    handleRequest(req, res, server.gateway).catch((error) => sendError(res, error));
  });
  const gateway = {
    config,
    env,
    registry,
    scheduler,
    healthMonitor,
    async shutdown() {
      healthMonitor.stop();
      scheduler.close();
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
      });
    },
  };
  server.gateway = gateway;
  server.on('listening', () => {
    if (autoHealthCheck) healthMonitor.start();
  });
  server.on('close', () => {
    healthMonitor.stop();
    scheduler.close();
  });
  return server;
}

export async function startGateway({
  configPath = process.env.MODEL_GATEWAY_CONFIG || DEFAULT_CONFIG_PATH,
  env = process.env,
} = {}) {
  const config = loadConfigFile(configPath, { env });
  const server = createGateway({ config, env });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.server.port, config.server.host, resolve);
  });
  return { server, config };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(MODULE_PATH);
if (isMain) {
  startGateway().then(({ server, config }) => {
    const address = server.address();
    const host = typeof address === 'object' && address ? address.address : config.server.host;
    const port = typeof address === 'object' && address ? address.port : config.server.port;
    console.log(`[dsh-model-gateway] listening on http://${host}:${port} (${config.pools.length} pools, ${config.nodes.length} nodes)`);
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try {
        await server.gateway.shutdown();
        process.exit(0);
      } catch {
        process.exit(1);
      }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }).catch((error) => {
    console.error(`[dsh-model-gateway] 启动失败：${error.message}`);
    process.exit(1);
  });
}
