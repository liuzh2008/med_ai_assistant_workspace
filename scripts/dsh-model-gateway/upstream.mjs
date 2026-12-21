/**
 * OpenAI-compatible 上游转发：单次尝试（含非流式、SSE 流式、错误透传）。
 * 重试与节点切换由 server 层根据失败是否可重试决定，避免在已向客户端写出
 * 字节后再次请求上游。
 */

import http from 'node:http';
import https from 'node:https';

const RESPONSE_HEADERS = ['content-type', 'content-encoding', 'cache-control', 'etag', 'x-request-id'];

export class UpstreamFailure extends Error {
  constructor({
    code = 'upstream_failed',
    message = '上游请求失败',
    retryable = true,
    gatewayStatus = 502,
    upstreamStatus = null,
    upstreamBody = '',
  } = {}) {
    super(message);
    this.name = 'UpstreamFailure';
    this.code = code;
    this.retryable = retryable;
    this.gatewayStatus = gatewayStatus;
    this.upstreamStatus = upstreamStatus;
    this.upstreamBody = upstreamBody;
  }
}

function timeoutError(code, message) {
  return Object.assign(new Error(message), { code });
}

function mapTransportError(error, phase) {
  if (error?.name === 'AbortError') {
    return new UpstreamFailure({
      code: 'client_closed',
      message: '客户端已断开',
      retryable: false,
      gatewayStatus: 499,
    });
  }
  const code = error?.code;
  if (code === 'upstream_headers_timeout' || code === 'upstream_response_timeout'
    || code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
    return new UpstreamFailure({
      code: 'upstream_timeout',
      message: phase === 'headers' ? '等待上游响应头超时' : '上游响应超时',
      retryable: true,
      gatewayStatus: 504,
    });
  }
  if (code === 'upstream_response_too_large') {
    return new UpstreamFailure({
      code: 'upstream_response_too_large',
      message: '上游响应体超过网关上限',
      retryable: true,
      gatewayStatus: 502,
    });
  }
  return new UpstreamFailure({
    code: 'upstream_network_error',
    message: '无法连接上游节点',
    retryable: true,
    gatewayStatus: 502,
  });
}

function responseHeaders(upstreamHeaders, { streaming, contentLength }) {
  const headers = {};
  for (const name of RESPONSE_HEADERS) {
    if (upstreamHeaders[name] !== undefined) headers[name] = upstreamHeaders[name];
  }
  if (streaming) {
    headers['cache-control'] = 'no-cache';
    headers['x-accel-buffering'] = 'no';
  } else if (contentLength !== undefined) {
    headers['content-length'] = String(contentLength);
  }
  return headers;
}

function requestUpstream(node, bodyBuffer, { apiKey, stream, signal, headersTimeoutMs }) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${node.baseURL.replace(/\/+$/, '')}${node.upstreamPath}`);
    const transport = url.protocol === 'https:' ? https : http;
    const headers = {
      'content-type': 'application/json',
      'content-length': String(bodyBuffer.length),
      accept: stream ? 'text/event-stream' : 'application/json',
      'accept-encoding': 'identity',
      'user-agent': 'dsh-model-gateway/1.0',
    };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    let timer = null;
    const request = transport.request(url, { method: 'POST', headers, signal }, (response) => {
      if (timer) clearTimeout(timer);
      resolve({ request, response });
    });
    request.on('error', (error) => {
      if (timer) clearTimeout(timer);
      reject(mapTransportError(error, 'headers'));
    });
    if (headersTimeoutMs > 0) {
      timer = setTimeout(() => {
        request.destroy(timeoutError('upstream_headers_timeout', '等待上游响应头超时'));
      }, headersTimeoutMs);
      timer.unref?.();
    }
    request.end(bodyBuffer);
  });
}

function collectLimited(response, { timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    let timer = null;
    const finish = (error, body) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(body);
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        const error = timeoutError('upstream_response_timeout', '上游响应超时');
        response.destroy(error);
        finish(error);
      }, timeoutMs);
      timer.unref?.();
    }
    response.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const error = timeoutError('upstream_response_too_large', '上游响应体超过网关上限');
        response.destroy(error);
        finish(error);
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => finish(null, Buffer.concat(chunks)));
    response.on('error', (error) => finish(mapTransportError(error, 'response')));
    response.on('aborted', () => finish(new UpstreamFailure({
      code: 'upstream_aborted',
      message: '上游在响应完成前断开',
      retryable: true,
      gatewayStatus: 502,
    })));
  });
}

function pipeStream(response, clientResponse, { idleTimeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let onClientError = null;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      clientResponse.removeListener('close', onClientClose);
      clientResponse.removeListener('drain', onDrain);
      if (onClientError) clientResponse.removeListener('error', onClientError);
      if (!clientResponse.writableEnded) {
        if (error && !clientResponse.destroyed) clientResponse.destroy(error);
        else if (!clientResponse.destroyed) clientResponse.end();
      }
      resolve({ error: error || null });
    };
    const onClientClose = () => {
      if (!clientResponse.writableEnded) response.destroy();
    };
    const onDrain = () => response.resume();
    onClientError = () => {
      response.destroy();
      finish(new Error('client response error'));
    };
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      if (idleTimeoutMs > 0) {
        timer = setTimeout(() => {
          response.destroy(timeoutError('upstream_response_timeout', '上游流式响应超时'));
        }, idleTimeoutMs);
        timer.unref?.();
      }
    };
    response.on('data', (chunk) => {
      resetTimer();
      if (!clientResponse.write(chunk)) response.pause();
    });
    response.on('end', () => finish(null));
    response.on('error', (error) => finish(error));
    response.on('aborted', () => finish(new Error('upstream aborted')));
    clientResponse.on('close', onClientClose);
    clientResponse.on('drain', onDrain);
    clientResponse.on('error', onClientError);
    resetTimer();
  });
}

export async function forwardOnce({
  node,
  body,
  stream = false,
  res,
  env,
  signal,
  headersTimeoutMs,
  responseTimeoutMs,
  streamIdleTimeoutMs,
  maxResponseBytes = 32 * 1024 * 1024,
}) {
  const apiKey = node.apiKeyEnv ? env[node.apiKeyEnv] : null;
  if (node.apiKeyEnv && !apiKey) {
    throw new UpstreamFailure({
      code: 'upstream_api_key_missing',
      message: `缺少上游 API Key 环境变量 ${node.apiKeyEnv}`,
      retryable: true,
      gatewayStatus: 503,
    });
  }
  const bodyBuffer = Buffer.from(JSON.stringify(body), 'utf8');
  const { request, response } = await requestUpstream(node, bodyBuffer, {
    apiKey,
    stream,
    signal,
    headersTimeoutMs,
  });
  void request;
  const status = response.statusCode || 502;
  const contentType = String(response.headers['content-type'] || '');
  const isSse = contentType.includes('text/event-stream');

  if (status >= 500) {
    let upstreamBody = '';
    try {
      const bytes = await collectLimited(response, {
        timeoutMs: responseTimeoutMs,
        maxBytes: 64 * 1024,
      });
      upstreamBody = bytes.toString('utf8');
    } catch {
      // 5xx 响应体读取失败仍是可重试错误，不改变重试判定。
    }
    throw new UpstreamFailure({
      code: 'upstream_http_error',
      message: `上游返回 HTTP ${status}`,
      retryable: true,
      gatewayStatus: 502,
      upstreamStatus: status,
      upstreamBody,
    });
  }

  if (status < 200 || status >= 300) {
    try {
      const bytes = await collectLimited(response, {
        timeoutMs: responseTimeoutMs,
        maxBytes: 2 * 1024 * 1024,
      });
      res.writeHead(status, responseHeaders(response.headers, {
        streaming: false,
        contentLength: bytes.length,
      }));
      res.end(bytes);
      return { committed: true, status };
    } catch (error) {
      if (res.headersSent) throw new UpstreamFailure({
        code: 'client_write_failed',
        message: '向客户端写响应失败',
        retryable: false,
        gatewayStatus: 502,
      });
      throw mapTransportError(error, 'response');
    }
  }

  if (isSse) {
    res.writeHead(status, responseHeaders(response.headers, { streaming: true }));
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    const streamResult = await pipeStream(response, res, { idleTimeoutMs: streamIdleTimeoutMs });
    return {
      committed: true,
      status,
      streamed: true,
      streamError: streamResult?.error || null,
    };
  }

  try {
    const bytes = await collectLimited(response, {
      timeoutMs: responseTimeoutMs,
      maxBytes: maxResponseBytes,
    });
    res.writeHead(status, responseHeaders(response.headers, {
      streaming: false,
      contentLength: bytes.length,
    }));
    res.end(bytes);
    return { committed: true, status };
  } catch (error) {
    throw mapTransportError(error, 'response');
  }
}
