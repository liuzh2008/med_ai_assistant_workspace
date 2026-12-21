#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import { buildDshPrompt } from './prompt-adapter.mjs';
import { resolveTask, SUPPORTED_TEMPLATES, withEvidenceRequirement } from './task-catalog.mjs';
import { runDshSagGeneration } from './runner.mjs';
import { isCliEnabled, resolveExecutionMode } from './execution-mode.mjs';
import { resolvePatientKbRoot, resolvePatientRoot } from './patient-root.mjs';

const TOKEN = (process.env.BRIDGE_TOKEN || '').trim();
if (!TOKEN) {
  console.error('[dsh-sag-bridge] 缺少 BRIDGE_TOKEN，拒绝启动');
  process.exit(1);
}
const HOST = process.env.BRIDGE_HOST || '127.0.0.1';
const PORT = Number(process.env.BRIDGE_PORT || 8790);
const ROUTE = process.env.BRIDGE_ROUTE || 'sag-wiki/dsh';
const SAG_WIKI_ROOT = process.env.SAG_WIKI_ROOT || '/srv/sag-wiki';
const PATIENT_KB_REL = process.env.SAG_PATIENT_KB_REL || 'instances/patient/kb';
const MAX_CONCURRENCY = Math.max(1, Number(process.env.BRIDGE_MAX_CONCURRENCY || 2));
const MAX_BODY_BYTES = Number(process.env.BRIDGE_MAX_BODY_BYTES || 5 * 1024 * 1024);
const EXECUTION_MODE = resolveExecutionMode(process.env);
const patientKbRoot = resolvePatientKbRoot({ sagWikiRoot: SAG_WIKI_ROOT, patientKbRel: PATIENT_KB_REL });

let active = 0;
const queue = [];

function enqueue(task) {
  return new Promise((resolve, reject) => {
    queue.push({ task, resolve, reject });
    pump();
  });
}

function pump() {
  while (active < MAX_CONCURRENCY && queue.length) {
    const job = queue.shift();
    active++;
    Promise.resolve()
      .then(job.task)
      .then(job.resolve, job.reject)
      .finally(() => {
        active--;
        pump();
      });
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();
  const left = Buffer.from(provided);
  const right = Buffer.from(TOKEN);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('读取请求体失败'), { statusCode: 400 })));
  });
}

async function handleGenerate(req, res) {
  if (!isCliEnabled(EXECUTION_MODE)) {
    sendJson(res, 409, {
      success: false,
      error: '执行路径已切换为 Web worker，/generate（CLI）已停用',
      executionMode: EXECUTION_MODE,
    });
    return;
  }
  if (!authorized(req)) {
    sendJson(res, 401, { success: false, error: '未授权' });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    sendJson(res, e.statusCode || 400, { success: false, error: e.message });
    return;
  }
  let task;
  try {
    task = resolveTask({
      taskKind: body.taskKind,
      docSlug: body.docSlug,
      templateName: body.templateName,
      retrievalMode: body.retrievalMode,
    });
  } catch (e) {
    sendJson(res, 400, { success: false, error: e.message });
    return;
  }
  if (!task) {
    sendJson(res, 400, { success: false, error: '不支持的 Prompt 模板/任务类型' });
    return;
  }
  task = withEvidenceRequirement(task, body.evidencePack);
  if (typeof body.templateContent !== 'string' || !body.templateContent.trim()) {
    sendJson(res, 400, { success: false, error: '缺少模板正文' });
    return;
  }

  let patientRoot;
  try {
    patientRoot = resolvePatientRoot(patientKbRoot, body.patientId);
  } catch (e) {
    sendJson(res, e.statusCode || 400, { success: false, error: e.message });
    return;
  }

  let prompt;
  try {
    prompt = buildDshPrompt({
      task,
      patientRoot,
      templateContent: body.templateContent,
      taskContext: body.taskContext,
      retrievalMode: body.retrievalMode,
      evidencePack: body.evidencePack,
      history: body.history,
    });
  } catch (e) {
    sendJson(res, 400, { success: false, error: e.message });
    return;
  }

  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    event: 'generate.start',
    requestId,
    task: task.taskKind,
    docSlug: task.docSlug,
    queued: queue.length,
    active,
  }));

  try {
    const result = await enqueue(() => runDshSagGeneration({
      prompt,
      patientRoot,
      allowed: task.allowed,
      required: task.required,
    }));
    console.log(JSON.stringify({
      at: new Date().toISOString(),
      event: 'generate.done',
      requestId,
      task: task.taskKind,
      success: true,
      durationMs: Date.now() - startedAt,
      route: ROUTE,
    }));
    sendJson(res, 200, {
      success: true,
      content: result.content,
      route: ROUTE,
      checks: result.audit.checks,
      toolCallCounts: result.audit.toolCallCounts,
      audit: result.audit,
    });
  } catch (e) {
    console.error(JSON.stringify({
      at: new Date().toISOString(),
      event: 'generate.done',
      requestId,
      task: task.taskKind,
      success: false,
      durationMs: Date.now() - startedAt,
      error: e.message,
    }));
    sendJson(res, 200, { success: false, error: e.message });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: 'dsh-sag-bridge',
        active,
        queued: queue.length,
        maxConcurrency: MAX_CONCURRENCY,
        executionMode: EXECUTION_MODE,
        cliEnabled: isCliEnabled(EXECUTION_MODE),
        supportedTemplates: SUPPORTED_TEMPLATES,
      });
      return;
    }
    if (req.method === 'POST' && pathname === '/generate') {
      await handleGenerate(req, res);
      return;
    }
    sendJson(res, 404, { success: false, error: 'not found' });
  } catch (e) {
    console.error(JSON.stringify({
      at: new Date().toISOString(),
      event: 'request.error',
      error: e && e.message ? e.message : 'unknown',
    }));
    if (!res.headersSent) sendJson(res, 500, { success: false, error: '内部错误' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    event: 'bridge.started',
    host: HOST,
    port: PORT,
    maxConcurrency: MAX_CONCURRENCY,
    patientKbRoot,
  }));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
