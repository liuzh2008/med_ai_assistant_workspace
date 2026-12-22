/**
 * 开发机全链路验证：真实 Java 主控(8081, NODE_WORKER) -> DSH Web worker ->
 * 隔离 DSH A/B + u1 SAG profile + DSH_HOME/skills -> 临时模型网关 ->
 * 本地 SAG/NInfer -> worker 回传完成。只提交一个诊断任务，不输出临床正文/患者 ID/密钥。
 *
 * 前置：
 * - 本地 Java 主控 8081 已启动，executor-mode=NODE_WORKER，dsh.worker.api-key
 *   与传入的 DSH_WORKER_API_KEY 一致；WIKI_DSH 模式且 bridgeConfigured=true。
 * - 本地 NInfer(5080)、SAG(24783/24784) 已启动；3290 端口空闲。
 * - 本轮不触碰 3083/3220；脚本自己启动 DSH A/B 与临时网关，结束后清理。
 *
 * 必需环境变量：NINFER_GATEWAY_KEY、SAG_PATIENT_KEY、SAG_HABITS_KEY、
 *   DSH_WORKER_API_KEY、DSH_SAG_TEST_PATIENT_ID、MEDAI_TEST_USER、MEDAI_TEST_PASSWORD。
 * 可选：MEDAI_BASE_URL、DSH_VERIFY_CHECKOUT、DSH_SAG_PROFILE、DSH_SKILL_SOURCE、
 *   SAG_WIKI_ROOT、SAG_PATIENT_KB_REL、DSH_INTEGRATION_TIMEOUT_MS。
 */
import { existsSync, mkdirSync, mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DshProcessManager } from '../dsh-sag-bridge/dsh-process-manager.mjs';
import { createWorkerFromEnv } from '../dsh-sag-bridge/worker.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const baseUrl = process.env.MEDAI_BASE_URL ?? 'http://127.0.0.1:8081';
const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev';
const profilePatch = process.env.DSH_SAG_PROFILE
  ?? 'D:/medai-dev/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml';
const skillSource = process.env.DSH_SKILL_SOURCE
  ?? 'D:/medai-dev/dsh-platform/users/u1/workspace/.dsh/skills/sag-wiki-retrieval';
const sagWikiRoot = process.env.SAG_WIKI_ROOT ?? 'D:/medai-dev/sag-wiki';
const patientKbRel = process.env.SAG_PATIENT_KB_REL ?? 'instances/patient/kb';
const patientId = process.env.DSH_SAG_TEST_PATIENT_ID;
const username = process.env.MEDAI_TEST_USER;
const password = process.env.MEDAI_TEST_PASSWORD;
const workerKey = process.env.DSH_WORKER_API_KEY;
const timeoutMs = Number(process.env.DSH_INTEGRATION_TIMEOUT_MS ?? 900_000);
const pollMs = 3000;

for (const [name, value] of Object.entries({
  NINFER_GATEWAY_KEY: process.env.NINFER_GATEWAY_KEY,
  SAG_PATIENT_KEY: process.env.SAG_PATIENT_KEY,
  SAG_HABITS_KEY: process.env.SAG_HABITS_KEY,
  DSH_WORKER_API_KEY: workerKey,
  DSH_SAG_TEST_PATIENT_ID: patientId,
  MEDAI_TEST_USER: username,
  MEDAI_TEST_PASSWORD: password,
})) {
  if (!value) throw new Error(`缺少环境变量 ${name}`);
}
for (const [label, path] of [['DSH 编译入口', join(checkout, 'apps', 'cli', 'lib', 'bin.js')], ['SAG profile', profilePatch], ['技能源', skillSource]]) {
  if (!existsSync(path)) throw new Error(`${label}不存在: ${path}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const events = [];
function logger(level, message) {
  try {
    const entry = JSON.parse(String(message));
    events.push({
      level,
      event: entry.event ?? null,
      taskId: entry.taskId ?? null,
      instanceId: entry.instanceId ?? null,
      sessionId: entry.sessionId ?? null,
      durationMs: entry.durationMs ?? null,
      error: typeof entry.error === 'string' ? entry.error.slice(0, 200) : null,
    });
  } catch {
    events.push({ level, event: 'non-json', message: String(message).slice(0, 200) });
  }
}
const workerLogger = { info: (m) => logger('info', m), warn: (m) => logger('warn', m), error: (m) => logger('error', m) };

async function postJson(path, body, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const raw = await response.text();
  let parsed;
  try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { error: raw.slice(0, 300) }; }
  if (!response.ok) throw new Error(`POST ${path} HTTP ${response.status}: ${String(parsed?.error ?? raw).slice(0, 300)}`);
  return parsed;
}

async function getJson(path, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, { headers });
  const raw = await response.text();
  let parsed;
  try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { error: raw.slice(0, 300) }; }
  if (!response.ok) throw new Error(`GET ${path} HTTP ${response.status}: ${String(parsed?.error ?? raw).slice(0, 300)}`);
  return parsed;
}

const root = mkdtempSync(join(tmpdir(), 'dsh-worker-java-dev-'));
const homeA = join(root, 'home-a');
const homeB = join(root, 'home-b');
const runRoot = join(root, 'runs');
const gatewayBase = 'http://127.0.0.1:3290/v1';
const profileText = readFileSync(profilePatch, 'utf8');
const modifiedProfile = profileText
  .replace('http://127.0.0.1:5080/v1', gatewayBase)
  .replace('contextWindow: 81920', 'contextWindow: 131072')
  .replace('maxTokens: 24576', 'maxTokens: 65536');
if (!modifiedProfile.includes(gatewayBase)) throw new Error('未把 SAG profile 切到模型网关');
const gatewayProfilePatch = join(root, 'sag-gateway.patch.yml');
writeFileSync(gatewayProfilePatch, modifiedProfile, 'utf8');
const manager = new DshProcessManager({
  checkout,
  patchPath: gatewayProfilePatch,
  logger: { info: () => {}, warn: () => {}, error: () => {} },
});
let worker = null;
let gateway = null;
let gatewayOutput = '';
let summary = null;

async function waitGatewayReady() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://127.0.0.1:3290/readyz');
      if (response.ok) return;
    } catch { /* retry */ }
    await sleep(1000);
  }
  throw new Error(`模型网关未就绪：${gatewayOutput.slice(-500)}`);
}

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(`端口 ${port} 已被占用`)));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}

try {
  await assertPortFree(3290);
  gateway = spawn(process.execPath, ['scripts/dsh-model-gateway/server.mjs'], {
    cwd: repoRoot,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  gateway.stdout.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  gateway.stderr.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  await waitGatewayReady();
  for (const home of [homeA, homeB]) {
    mkdirSync(join(home, 'skills'), { recursive: true });
    cpSync(skillSource, join(home, 'skills', 'sag-wiki-retrieval'), { recursive: true });
  }
  mkdirSync(runRoot, { recursive: true });

  const [portA, portB] = await Promise.all([freePort(), freePort()]);
  const [a, b] = await Promise.all([
    manager.start({ id: 'dev-a', home: homeA, port: portA }),
    manager.start({ id: 'dev-b', home: homeB, port: portB }),
  ]);

  const workerEnv = {
    ...process.env,
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: baseUrl,
    DSH_WORKER_API_KEY: workerKey,
    BRIDGE_WORKER_ID: `dev-worker-${process.pid}`,
    BRIDGE_INSTANCES: JSON.stringify([
      { id: 'dev-a', role: 'active', pairId: 'dev-p1', url: a.url, home: homeA },
      { id: 'dev-b', role: 'standby', pairId: 'dev-p1', url: b.url, home: homeB },
    ]),
    BRIDGE_WORKER_TASK_KINDS: 'diagnosis',
    BRIDGE_RUN_ROOT: runRoot,
    BRIDGE_WORKER_LEASE_SECONDS: '120',
    BRIDGE_WORKER_POLL_MS: '1000',
    BRIDGE_SWITCH_ENABLED: '0',
    SAG_WIKI_ROOT: sagWikiRoot,
    SAG_PATIENT_KB_REL: patientKbRel,
    DSH_SAG_TEST_PATIENT_ID: patientId,
  };
  worker = createWorkerFromEnv(workerEnv, { logger: workerLogger });
  await worker.warmup();
  worker.start();

  const login = await postJson('/api/users/login', { id: username, password });
  const auth = { Authorization: `Bearer ${login.token}` };
  const mode = await getJson('/api/ai-generation-mode', auth);
  if (mode.mode !== 'WIKI_DSH') throw new Error(`当前模式不是 WIKI_DSH: ${mode.mode}`);
  if (!mode.bridgeConfigured) throw new Error('bridgeConfigured=false');

  const submittedAt = Date.now();
  const submit = await postJson('/api/ai/savePrompt', {
    userId: null,
    patientId,
    promptTemplateName: '诊断分析',
    objectiveContent: null,
    promptTemplateContent: null,
  }, auth);
  if (!submit.taskId) throw new Error('savePrompt 未返回 taskId');
  const taskId = submit.taskId;

  let task = null;
  while (Date.now() - submittedAt < timeoutMs) {
    await sleep(pollMs);
    const response = await getJson(`/api/ai/directTask/${taskId}`, auth);
    task = response?.data;
    if (!task) continue;
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.status)) break;
  }
  if (!task) throw new Error('未取得任务状态');
  if (!['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.status)) {
    throw new Error(`任务未在 ${timeoutMs}ms 内进入终态: status=${task.status}`);
  }

  const workerDoneEvents = events.filter((entry) => entry.event === 'worker.task.done' && String(entry.taskId) === String(taskId));
  const workerDone = workerDoneEvents[0] ?? null;
  const pass = task.status === 'COMPLETED' && task.resultId !== null && task.resultId !== undefined && workerDone !== null;
  summary = {
    pass,
    taskId,
    status: task.status,
    resultId: task.resultId ?? null,
    llmRoute: task.llmRoute ?? null,
    errorMessage: typeof task.errorMessage === 'string' ? task.errorMessage.slice(0, 300) : null,
    durationMs: Date.now() - submittedAt,
    source: submit.source ?? null,
    submitStatus: submit.status ?? null,
    workerId: workerEnv.BRIDGE_WORKER_ID,
    workerDone,
    dshInstanceId: workerDone?.instanceId ?? null,
    dshSessionId: workerDone?.sessionId ?? null,
    taskKind: task.taskKind ?? null,
    eventCounts: events.reduce((acc, entry) => {
      const key = entry.event ?? 'unknown';
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
    workerErrors: events.filter((entry) => entry.level === 'error' || entry.event === 'worker.task.failed').slice(-5),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!pass) process.exitCode = 2;
} finally {
  try { await worker?.stop(); } catch { /* ignore */ }
  try { await manager.stopAll(); } catch { /* ignore */ }
  try { gateway?.kill(); } catch { /* ignore */ }
  try { await sleep(500); } catch { /* ignore */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}
