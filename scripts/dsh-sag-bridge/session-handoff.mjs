/**
 * DSHSessionHandoff（Node 侧原语）。
 *
 * 供分册 06 的热备切换编排调用：A 静默后把当前/最近 session 目录复制到 B 的独立
 * DSH_HOME，B 通过 session/list 发现、session/follow 读取历史、session/selectModel
 * 触发恢复；B 副本作为权威副本，A 副本保留为审计/回放资料。
 *
 * 本模块不决定何时切换，也不实现 N+N 切换策略；不共享 A/B 的 DSH_HOME。
 * 任何无法安全完成（源不存在、未静默、复制/发现/读取/恢复失败）都返回 ok=false
 * 的失败标记，不伪造成成功。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const HANDOFF_FAILURES = {
  INVALID_INPUT: 'INVALID_INPUT',
  SHARED_HOME: 'SHARED_HOME',
  UNSAFE_PATH: 'UNSAFE_PATH',
  SOURCE_NOT_FOUND: 'SOURCE_NOT_FOUND',
  SOURCE_NOT_QUIET: 'SOURCE_NOT_QUIET',
  COPY_FAILED: 'COPY_FAILED',
  NOT_LISTED: 'NOT_LISTED',
  FOLLOW_FAILED: 'FOLLOW_FAILED',
  RESTORE_FAILED: 'RESTORE_FAILED',
};

async function chmodSessionDirs(dir) {
  await fsp.chmod(dir, 0o700);
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) await chmodSessionDirs(path.join(dir, entry.name));
  }
}

async function chmodSessionDirChain(dir, stopAt) {
  let current = dir;
  while (current === stopAt || current.startsWith(stopAt + path.sep)) {
    await fsp.chmod(current, 0o700);
    if (current === stopAt) break;
    current = path.dirname(current);
  }
}

export function sessionFileOf(dir) {
  const candidate = path.join(dir, 'session.v4.jsonl.zstd');
  return fs.existsSync(candidate) ? candidate : null;
}

/** 递归查找 session 目录（DSH 可能在 sessions 下按日期/工作区分层）。 */
export function findSessionDir(sessionsRoot, sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return null;
  const stack = [sessionsRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === sessionId) return full;
      stack.push(full);
    }
  }
  return null;
}

/** 找到最近写入的 session 目录（按 session 事件文件 mtime）。 */
export function findLatestSessionDir(sessionsRoot) {
  const candidates = [];
  const stack = [sessionsRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      const file = sessionFileOf(full);
      if (file) candidates.push({ dir: full, mtimeMs: fs.statSync(file).mtimeMs });
      stack.push(full);
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0]?.dir ?? null;
}

function newestMtimeInDir(dir) {
  let newest = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else {
        try { newest = Math.max(newest, fs.statSync(full).mtimeMs); } catch { /* ignore */ }
      }
    }
  }
  return newest;
}

function failure(reason, detail, extra = {}) {
  return { ok: false, reason, detail: detail ? String(detail) : reason, ...extra };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 把 A 的一个 session 交接给 B。
 *
 * @param {{
 *   sourceHome: string, targetHome: string, sessionId?: string|null,
 *   targetClient: import('./dsh-web-client.mjs').DshWebClient,
 *   provider?: string, model?: string, restore?: boolean,
 *   quietMs?: number, timeoutMs?: number, pollIntervalMs?: number,
 * }} input
 * @returns {Promise<object>} 成功 ok=true；失败 ok=false + reason，不抛业务异常
 */
export async function handoffSession({
  sourceHome, targetHome, sessionId = null, targetClient,
  provider, model, restore = true, quietMs = 0,
  timeoutMs = 15_000, pollIntervalMs = 100,
}) {
  if (!sourceHome || !targetHome || !targetClient) {
    return failure(HANDOFF_FAILURES.INVALID_INPUT, '缺少 sourceHome/targetHome/targetClient');
  }
  const resolvedSource = path.resolve(sourceHome);
  const resolvedTarget = path.resolve(targetHome);
  if (resolvedSource === resolvedTarget) {
    return failure(HANDOFF_FAILURES.SHARED_HOME, 'A/B 不能共享 DSH_HOME');
  }
  if (restore && (!provider || !model)) {
    return failure(HANDOFF_FAILURES.INVALID_INPUT, '恢复 session 需要 provider 与 model');
  }
  const sourceSessionsRoot = path.join(resolvedSource, 'sessions');
  const targetSessionsRoot = path.join(resolvedTarget, 'sessions');
  if (!fs.existsSync(sourceSessionsRoot)) {
    return failure(HANDOFF_FAILURES.SOURCE_NOT_FOUND, 'A 的 sessions 目录不存在');
  }
  if (!fs.existsSync(resolvedTarget)) {
    return failure(HANDOFF_FAILURES.SOURCE_NOT_FOUND, 'B 的 DSH_HOME 不存在');
  }

  let sourceDir = sessionId
    ? findSessionDir(sourceSessionsRoot, sessionId)
    : findLatestSessionDir(sourceSessionsRoot);
  if (!sourceDir) {
    return failure(HANDOFF_FAILURES.SOURCE_NOT_FOUND,
      sessionId ? `A 中未找到 session: ${sessionId}` : 'A 中没有可交接的 session');
  }
  const relative = path.relative(sourceSessionsRoot, sourceDir);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return failure(HANDOFF_FAILURES.UNSAFE_PATH, 'session 目录不在 A 的 sessions 根目录内');
  }
  const resolvedSessionId = path.basename(sourceDir);
  const sourceFile = sessionFileOf(sourceDir);
  if (!sourceFile) {
    return failure(HANDOFF_FAILURES.SOURCE_NOT_FOUND, 'session 缺少事件日志文件');
  }
  if (quietMs > 0) {
    const newest = newestMtimeInDir(sourceDir);
    if (newest > 0 && Date.now() - newest < quietMs) {
      return failure(HANDOFF_FAILURES.SOURCE_NOT_QUIET, `A 的 session 在 ${quietMs}ms 内仍有写入`);
    }
  }

  const destDir = path.join(targetSessionsRoot, relative);
  if (!destDir.startsWith(targetSessionsRoot + path.sep)) {
    return failure(HANDOFF_FAILURES.UNSAFE_PATH, '目标 session 目录超出 B 的 sessions 根目录');
  }
  const tempDir = `${destDir}.handoff-${crypto.randomUUID()}`;
  const copyStart = Date.now();
  try {
    fs.mkdirSync(path.dirname(destDir), { recursive: true });
    await chmodSessionDirChain(path.dirname(destDir), targetSessionsRoot);
    await fsp.cp(sourceDir, tempDir, { recursive: true });
    await chmodSessionDirs(tempDir);
    await fsp.rm(destDir, { recursive: true, force: true });
    await fsp.rename(tempDir, destDir);
  } catch (error) {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    return failure(HANDOFF_FAILURES.COPY_FAILED, error?.message ?? error);
  }
  const copyMs = Date.now() - copyStart;
  const copiedBytes = (() => {
    try { return fs.statSync(path.join(destDir, 'session.v4.jsonl.zstd')).size; } catch { return null; }
  })();

  const listPoll = async () => {
    const deadline = Date.now() + timeoutMs;
    let lastCount = null;
    while (Date.now() <= deadline) {
      const value = await targetClient.listSessions();
      const items = Array.isArray(value?.items) ? value.items : [];
      lastCount = items.length;
      const item = items.find((entry) => entry.sessionId === resolvedSessionId);
      if (item) return { item, sessionCount: items.length };
      await sleep(pollIntervalMs);
    }
    return { item: null, sessionCount: lastCount };
  };
  let listed;
  try {
    listed = await listPoll();
  } catch (error) {
    return failure(HANDOFF_FAILURES.NOT_LISTED, error?.message ?? error, { copyMs });
  }
  if (!listed.item) {
    return failure(HANDOFF_FAILURES.NOT_LISTED, `B 在 ${timeoutMs}ms 内未列出 session`, {
      copyMs, copiedBytes, sessionCount: listed.sessionCount,
    });
  }

  let follow;
  let followEventCount = 0;
  try {
    follow = await targetClient.openFollow(resolvedSessionId);
    followEventCount = follow.events.length;
    follow.close();
  } catch (error) {
    try { follow?.close(); } catch { /* ignore */ }
    return failure(HANDOFF_FAILURES.FOLLOW_FAILED, error?.message ?? error, {
      copyMs, copiedBytes, sessionCount: listed.sessionCount,
    });
  }

  let restored = false;
  let restoredModel = null;
  if (restore) {
    try {
      const selected = await targetClient.selectModel({
        sessionId: resolvedSessionId, provider, model,
      });
      restored = true;
      restoredModel = selected?.selected ?? { provider, model };
    } catch (error) {
      return failure(HANDOFF_FAILURES.RESTORE_FAILED, error?.message ?? error, {
        copyMs, copiedBytes, sessionCount: listed.sessionCount, followEventCount,
      });
    }
  }

  return {
    ok: true,
    sessionId: resolvedSessionId,
    source: { home: resolvedSource, sessionDir: sourceDir },
    target: { home: resolvedTarget, sessionDir: destDir },
    copiedBytes,
    copyMs,
    listed: true,
    sessionCount: listed.sessionCount,
    followEventCount,
    restored,
    restoredModel,
    authoritative: 'target',
    note: 'B 副本为权威；A 副本保留为审计/回放资料',
  };
}
