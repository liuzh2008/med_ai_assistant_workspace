#!/usr/bin/env node
/**
 * 分册 06 周期 6：真实隔离 DSH 1+1 计划切换集成验证。
 *
 * 启动两个独立 DSH Web 实例（各自临时 DSH_HOME + 独立端口），在 A 上创建业务 session，
 * 由 HotStandbySwitchController 执行 drain → 等待静默 → SessionHandoff → B 恢复 →
 * 换角 → 停止 A → 补新热备 C，并验证 B 副本成为权威、加载事件可见。
 *
 * 不操作生产 3081/3083；不读取患者资料；模型推理不参与本测试。
 * 需要本机 DSH 编译入口（默认 0.2.1-rc.2）与本地 NInfer overlay 配置存在。
 *
 * 用法：
 *   node scripts/dsh-verify/verify-hot-standby-switch.mjs
 * 可选环境变量：DSH_VERIFY_CHECKOUT、DSH_HOT_STANDBY_PROVIDER、DSH_HOT_STANDBY_MODEL。
 */

import net from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { DSHInstancePool } from '../dsh-sag-bridge/instance-pool.mjs';
import { DshProcessManager } from '../dsh-sag-bridge/dsh-process-manager.mjs';
import { DshWebClient } from '../dsh-sag-bridge/dsh-web-client.mjs';
import { HotStandbySwitchController } from '../dsh-sag-bridge/hot-standby-switch.mjs';
import { findSessionDir, sessionFileOf } from '../dsh-sag-bridge/session-handoff.mjs';
import { listPairHistory } from '../dsh-sag-bridge/history-access.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

const SILENT_LOGGER = { info() {}, warn() {}, error() {} };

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

export function assertIsolatedPort(port) {
  if (port === 3081 || port === 3083) {
    throw new Error(`禁止使用生产端口 ${port}（3081/3083 是正在使用的 DSH 入口）`);
  }
}

/**
 * @returns {Promise<object>} 验证报告；任何关键断言失败会抛错。
 */
export async function runHotStandbyIntegration({
  checkout = process.env.DSH_VERIFY_CHECKOUT
    ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev',
  provider = process.env.DSH_HOT_STANDBY_PROVIDER ?? 'local-ninfer',
  model = process.env.DSH_HOT_STANDBY_MODEL ?? 'qwen4-35b-a3b',
  logger = SILENT_LOGGER,
} = {}) {
  const overlayPath = fileURLToPath(new URL('./local-ninfer-overlay.yml', import.meta.url));
  if (!existsSync(overlayPath)) throw new Error(`overlay 不存在: ${overlayPath}`);
  const root = mkdtempSync(join(tmpdir(), 'dsh-hot-standby-'));
  const workspace = join(root, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const env = { NINFER_GATEWAY_KEY: process.env.NINFER_GATEWAY_KEY || 'local-test-key' };
  const manager = new DshProcessManager({ checkout, patchPath: overlayPath, logger });
  const clients = new Map();
  const clientFor = async (instance) => {
    if (!clients.has(instance.id)) {
      const client = new DshWebClient({ launchUrl: instance.url });
      await client.authenticate();
      clients.set(instance.id, client);
    }
    return clients.get(instance.id);
  };
  try {
    const portA = await freePort();
    const portB = await freePort();
    assertIsolatedPort(portA);
    assertIsolatedPort(portB);
    const homeA = join(root, 'home-a');
    const homeB = join(root, 'home-b');
    const a = await manager.start({ id: 'a1', home: homeA, port: portA, env });
    const b = await manager.start({ id: 'b1', home: homeB, port: portB, env });
    const pool = new DSHInstancePool({
      instances: [
        { id: 'a1', role: 'active', pairId: 'p1', url: a.url, home: homeA },
        { id: 'b1', role: 'standby', pairId: 'p1', url: b.url, home: homeB },
      ],
    });

    // A 上创建一个业务 session（不推理，只用 session/create 生成持久化日志）。
    const clientA = await clientFor(pool.get('a1'));
    const created = await clientA.createSession({ cwd: workspace });
    const sessionId = created?.sessionId;
    if (!sessionId) throw new Error('A 上未创建 session');
    await sleep(200);
    const sourceDir = findSessionDir(join(homeA, 'sessions'), sessionId);
    if (!sourceDir) throw new Error('A 的 session 目录不存在');
    const sourceFile = sessionFileOf(sourceDir);
    const sourceBytesBefore = statSync(sourceFile).size;

    let cStarted = null;
    const createStandby = async (pairId) => {
      if (cStarted) return null;
      const portC = await freePort();
      assertIsolatedPort(portC);
      const homeC = join(root, 'home-c');
      cStarted = await manager.start({ id: 'c1', home: homeC, port: portC, env });
      return { id: 'c1', role: 'standby', pairId, url: cStarted.url, home: homeC };
    };
    const controller = new HotStandbySwitchController({
      pool,
      clientFor,
      taskTracker: {
        waitForIdle: async () => true,
        inFlightCount: () => 0,
      },
      processes: manager,
      provider,
      model,
      quietMs: 200,
      quietTimeoutMs: 10_000,
      drainTimeoutMs: 5_000,
      handoffTimeoutMs: 15_000,
      createStandby,
      logger,
    });
    const switchStarted = performance.now();
    const result = await controller.requestSwitch('p1', { reason: 'isolated-integration' });
    const switchMs = performance.now() - switchStarted;
    if (!result.ok) throw new Error(`切换失败: ${JSON.stringify(result)}`);
    if (result.mode !== 'handoff') throw new Error(`未按默认加载旧 session 完成切换: mode=${result.mode}`);

    const activeAfter = pool.activeInstances();
    if (activeAfter.length !== 1 || activeAfter[0].id !== 'b1') {
      throw new Error(`active 不唯一或未切到 B: ${JSON.stringify(activeAfter.map((i) => i.id))}`);
    }
    if (manager.isRunning('a1')) throw new Error('A 未停止');
    const sourceBytesAfter = statSync(sourceFile).size;
    if (sourceBytesAfter !== sourceBytesBefore) throw new Error('A 的旧 session 在切换中被改写');

    const bCopyDir = findSessionDir(join(homeB, 'sessions'), sessionId);
    if (!bCopyDir) throw new Error('B 的 home 中未发现复制的 session');
    const clientB = await clientFor(pool.get('b1'));
    const follow = await clientB.openFollow(sessionId);
    const eventTypes = follow.events.map((event) => event?.type).filter(Boolean);
    follow.close();
    const hasEndSeed = eventTypes.includes('session/end-seed');
    const hasModelSelection = eventTypes.includes('model/selection');
    if (!hasEndSeed || !hasModelSelection) {
      throw new Error(`B 副本未包含加载事件: ${JSON.stringify(eventTypes)}`);
    }

    const history = listPairHistory({ homes: [homeA, homeB], authoritativeHome: homeB });
    const historyEntry = history.sessions.find((entry) => entry.sessionId === sessionId);
    if (!historyEntry || historyEntry.authoritativeHome !== homeB) {
      throw new Error('跨实例历史未以 B 副本为权威');
    }

    return {
      environment: {
        dshVersion: await readDshVersion(checkout),
        nodeVersion: process.version,
        platform: process.platform,
        checkout,
        activePort: portA,
        standbyPort: portB,
        homes: 'temp',
        note: 'isolated temp DSH_HOME/ports; no model inference; no production 3081/3083',
      },
      bootstrap: {
        aUrlReadyMs: round(a.urlReadyMs),
        bUrlReadyMs: round(b.urlReadyMs),
      },
      switch: {
        ok: result.ok,
        mode: result.mode,
        authoritative: result.authoritative,
        sessionId,
        switchMs: round(switchMs),
        copyMs: result.handoff?.copyMs ?? null,
        copyBytes: result.handoff?.copiedBytes ?? null,
        followEventCount: result.handoff?.followEventCount ?? null,
        stop: result.stop,
        refill: result.refill,
        timings: result.timings ?? {},
      },
      activeAfter: activeAfter.map((instance) => ({ id: instance.id })),
      aStopped: !manager.isRunning('a1'),
      aSessionPreserved: { bytesBefore: sourceBytesBefore, bytesAfter: sourceBytesAfter },
      bCopy: { dir: bCopyDir, eventTypes, hasEndSeed, hasModelSelection },
      history: {
        sessions: history.sessions.length,
        authoritativeHome: historyEntry.authoritativeHome,
        copies: historyEntry.copies.length,
      },
    };
  } finally {
    await manager.stopAll().catch(() => undefined);
    await sleep(200);
    try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function readDshVersion(checkout) {
  try {
    const { readFileSync } = await import('node:fs');
    return JSON.parse(readFileSync(join(checkout, 'apps', 'cli', 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

const isMain = process.argv[1]
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runHotStandbyIntegration()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error(`热备 1+1 隔离切换验证失败: ${error?.stack ?? error}`);
      process.exitCode = 1;
    });
}
