#!/usr/bin/env node
/**
 * 真实 DSH Web 集成验证（分册 03）：
 *   1. 启动 A/B 两个隔离 DSH Web（独立临时 DSH_HOME + 端口，不使用 3081/3083）；
 *   2. 用 DshWebClient/DshSessionRuntime 在 A 上 create/follow/prompt，读取临时工作区标记；
 *   3. 校验正文、session/list、follow/page 审计来源与工具耗时；
 *   4. 用 SessionHandoff 把 A 的 session 复制到 B，B list/follow/selectModel 恢复；
 *   5. 尝试用 pwsh Start-Sleep 触发运行中任务，再调用 session/cancel 验证取消路径。
 *
 * 依赖：本机 NInfer（127.0.0.1:5080）已启动，环境变量 NINFER_GATEWAY_KEY 已设置。
 * 用法：node scripts/dsh-verify/verify-web-session-runtime.mjs
 * 可选环境变量：DSH_VERIFY_CHECKOUT（默认本机 deepseek-harness-dev）、
 *   DSH_INTEGRATION_TIMEOUT_MS（默认 240000）。
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DshWebClient } from '../dsh-sag-bridge/dsh-web-client.mjs';
import { DshSessionRuntime } from '../dsh-sag-bridge/session-runtime.mjs';
import { handoffSession, HANDOFF_FAILURES } from '../dsh-sag-bridge/session-handoff.mjs';

const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev';
const binPath = join(checkout, 'apps', 'cli', 'lib', 'bin.js');
const overlayPath = fileURLToPath(new URL('./local-ninfer-overlay.yml', import.meta.url));
const provider = 'local-ninfer';
const model = 'qwen4-35b-a3b';
const timeoutMs = Number(process.env.DSH_INTEGRATION_TIMEOUT_MS ?? 240_000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const redact = (text) => String(text).replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]');

if (!existsSync(binPath)) throw new Error(`DSH compiled entry not found: ${binPath}`);
if (!existsSync(overlayPath)) throw new Error(`overlay not found: ${overlayPath}`);
if (!process.env.NINFER_GATEWAY_KEY) throw new Error('NINFER_GATEWAY_KEY is not set');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const children = new Set();

function startDsh(port, home, label) {
  const env = {
    ...process.env,
    DSH_HOME: home,
    DSH_PERMISSION_MODE: 'danger-full-access',
    DSH_TELEMETRY_DISABLED: '1',
  };
  const child = spawn(process.execPath, [
    binPath, '--profile', 'web', '--patch', overlayPath,
    '--port', String(port), '--no-open', '--host', '127.0.0.1',
  ], {
    cwd: checkout,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const output = { text: '' };
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error(`${label} ready timeout\n${redact(output.text).slice(-2000)}`));
    }, 60_000);
    const onData = (chunk) => {
      output.text += chunk.toString();
      if (output.text.length > 100_000) output.text = output.text.slice(-50_000);
      if (settled) return;
      const match = /dsh web: (http:\/\/\S+)/.exec(output.text);
      if (match === null) return;
      settled = true;
      clearTimeout(timer);
      resolve({ child, label, port, home, url: match[1] });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${label} exited before ready (code=${code}, signal=${signal})`));
    });
  });
}

function stopDsh(track) {
  if (!track?.child || track.child.exitCode !== null || track.child.signalCode !== null) return;
  try { track.child.kill(); } catch { /* ignore */ }
}

async function waitForAny(events, fromIndex, types, waitMs) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    for (let index = fromIndex; index < events.length; index += 1) {
      if (types.has(events[index]?.type)) return events[index];
    }
    await sleep(100);
  }
  return null;
}

async function main() {
  const portA = await freePort();
  const portB = await freePort();
  const root = mkdtempSync(join(tmpdir(), 'dsh-web-runtime-'));
  const homeA = join(root, 'home-a');
  const homeB = join(root, 'home-b');
  const workA = join(root, 'work-a');
  for (const dir of [homeA, homeB, workA]) mkdirSync(dir, { recursive: true });
  const marker = `WEB-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  writeFileSync(join(workA, 'info.txt'), `${marker}\n`, 'utf8');
  const tracks = [];
  const result = {
    pass: false,
    marker,
    checks: {},
    session: null,
    handoff: null,
    cancelProbe: null,
  };
  try {
    const [a, b] = await Promise.all([
      startDsh(portA, homeA, 'A'),
      startDsh(portB, homeB, 'B'),
    ]);
    tracks.push(a, b);
    const clientA = new DshWebClient({ launchUrl: a.url });
    const clientB = new DshWebClient({ launchUrl: b.url });
    await Promise.all([clientA.authenticate(), clientB.authenticate()]);

    const runtime = new DshSessionRuntime({ client: clientA, timeoutMs });
    const prompt = '只做一件事：必须调用 read 工具读取当前目录下的 info.txt 文件，然后只回复该文件中的完整标记字符串。不要输出任何其他文字，不要调用其他工具。';
    const run = await runtime.execute({
      prompt,
      cwd: workA,
      allowed: [],
      required: {
        patient: 0, patientMax: 0, habits: 0, habitsMax: 0,
        guidelines: 0, guidelinesMax: 0, patientFoldersMax: 0,
      },
      patientRoot: workA,
    });
    const listed = await clientA.listSessions();
    const listedItem = listed.items.find((item) => item.sessionId === run.sessionId);
    result.session = {
      sessionId: run.sessionId,
      contentHasMarker: run.content.includes(marker),
      contentLength: run.content.length,
      durationMs: run.durationMs,
      auditSource: run.audit.source,
      eventCount: run.audit.eventCount,
      readCalls: run.audit.toolCallCounts.read ?? 0,
      readDurations: run.audit.toolDurations.filter((item) => item.name === 'read').map((item) => item.durationMs),
      listed: listedItem !== undefined,
      turnEndReason: run.turnEndReason,
    };
    result.checks.mainChain = result.session.contentHasMarker
      && result.session.readCalls >= 1
      && result.session.listed;

    // A 已静默（回合结束）；等待会话日志落盘后交接给 B。
    await sleep(1500);
    const handoff = await handoffSession({
      sourceHome: homeA,
      targetHome: homeB,
      sessionId: run.sessionId,
      targetClient: clientB,
      provider,
      model,
      quietMs: 500,
      timeoutMs: 20_000,
    });
    result.handoff = {
      ok: handoff.ok,
      reason: handoff.reason,
      detail: handoff.detail,
      copyMs: handoff.copyMs,
      followEventCount: handoff.followEventCount,
      restored: handoff.restored,
      authoritative: handoff.authoritative,
    };
    result.checks.handoff = handoff.ok === true && handoff.restored === true
      && handoff.authoritative === 'target';

    // 取消探测：让模型启动一个长命令后调用 session/cancel。
    const cancelSession = await clientA.createSession({ cwd: workA });
    const follow = await clientA.openFollow(cancelSession.sessionId);
    const events = [...follow.events];
    follow.onEvent((event) => events.push(event));
    const startIndex = events.length;
    await clientA.prompt({
      sessionId: cancelSession.sessionId,
      text: '必须只调用 pwsh 工具执行命令 Start-Sleep -Seconds 30，命令结束后回复 DONE。不要调用其他工具，不要输出其他内容。',
    });
    const started = await waitForAny(events, startIndex, new Set(['tool/call', 'turn/end']), 20_000);
    let cancelAccepted = false;
    let cancelError = null;
    let endEvent = null;
    if (started?.type === 'tool/call') {
      try {
        const cancelResult = await clientA.cancel(cancelSession.sessionId);
        cancelAccepted = cancelResult?.accepted !== false;
      } catch (error) {
        cancelError = error.message;
      }
      endEvent = await waitForAny(events, startIndex, new Set(['turn/end']), 20_000);
    } else if (started?.type === 'turn/end') {
      endEvent = started;
    } else {
      try {
        const cancelResult = await clientA.cancel(cancelSession.sessionId);
        cancelAccepted = cancelResult?.accepted !== false;
      } catch (error) {
        cancelError = error.message;
      }
    }
    follow.close();
    result.cancelProbe = {
      sessionId: cancelSession.sessionId,
      toolSeen: started?.type === 'tool/call',
      cancelAccepted,
      cancelError,
      turnEnded: endEvent !== null,
      turnEndReason: endEvent?.data?.reason?.kind ?? null,
    };
    // 取消路径按 TDD 说明单独记录，不把未验证能力写成通过。
    result.checks.cancelProbe = cancelAccepted && endEvent !== null
      && endEvent?.data?.reason?.kind === 'aborted';

    result.pass = result.checks.mainChain && result.checks.handoff;
  } catch (error) {
    result.error = redact(error?.stack ?? error);
  } finally {
    for (const track of tracks) stopDsh(track);
    for (const child of children) {
      try { child.kill(); } catch { /* ignore */ }
    }
    await sleep(300);
    try { rmSync(root, { recursive: true, force: true }); result.cleanup = { removedTemp: true }; }
    catch { result.cleanup = { removedTemp: false }; }
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(redact(error?.stack ?? error));
  process.exitCode = 1;
});
