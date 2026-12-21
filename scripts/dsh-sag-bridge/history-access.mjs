/**
 * 分册 06 T3：跨实例历史访问（只读元数据）。
 *
 * 切换后 A 的旧 session 留作审计、B 的副本为权威；本模块把一对实例的两个独立
 * DSH_HOME 中的 session 合并列出，并标记权威副本。只扫描目录/文件元数据，
 * 不读取事件正文，避免把临床内容带入日志或监控。
 */

import fs from 'node:fs';
import path from 'node:path';
import { sessionFileOf } from './session-handoff.mjs';

/**
 * 列出单个 DSH_HOME 下的 session 元数据。
 * @param {string} home
 * @returns {{home: string, sessions: Array<{sessionId: string, sessionDir: string,
 *   updatedAtMs: number, eventLogBytes: number|null}>}}
 */
export function listHomeSessions(home) {
  const rootHome = String(home ?? '');
  const sessions = [];
  if (!rootHome) return { home: rootHome, sessions };
  const sessionsRoot = path.join(rootHome, 'sessions');
  const stack = [sessionsRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      const file = sessionFileOf(full);
      if (!file) {
        stack.push(full);
        continue;
      }
      try {
        const stat = fs.statSync(file);
        sessions.push({
          sessionId: path.basename(full),
          sessionDir: full,
          updatedAtMs: stat.mtimeMs,
          eventLogBytes: stat.size,
        });
      } catch {
        // 读取元数据失败时跳过该 session，不伪造成存在
      }
    }
  }
  sessions.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return { home: rootHome, sessions };
}

/**
 * 合并一对实例的多个 home 的 session，标记权威副本。
 * @param {{homes: string[], authoritativeHome: string}} input
 */
export function listPairHistory({ homes, authoritativeHome }) {
  const homeList = [...new Set((homes ?? []).filter(Boolean).map((home) => String(home)))];
  const authoritative = authoritativeHome === null || authoritativeHome === undefined
    ? null
    : String(authoritativeHome);
  const byId = new Map();
  for (const home of homeList) {
    const listed = listHomeSessions(home);
    for (const session of listed.sessions) {
      if (!byId.has(session.sessionId)) {
        byId.set(session.sessionId, { sessionId: session.sessionId, copies: [] });
      }
      byId.get(session.sessionId).copies.push({
        home,
        ...session,
        authoritative: authoritative !== null && home === authoritative,
      });
    }
  }
  const sessions = [...byId.values()].map((entry) => {
    entry.copies.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    const authoritativeCopy = entry.copies.find((copy) => copy.authoritative) ?? null;
    return {
      sessionId: entry.sessionId,
      authoritativeHome: authoritativeCopy?.home ?? null,
      updatedAtMs: Math.max(...entry.copies.map((copy) => copy.updatedAtMs)),
      copies: entry.copies,
    };
  });
  sessions.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return { homes: homeList, authoritativeHome: authoritative, sessions };
}

/** 按 sessionId 定位一对实例中的 session 记录；找不到返回 null。 */
export function findPairSession({ homes, authoritativeHome, sessionId }) {
  if (!sessionId) return null;
  return listPairHistory({ homes, authoritativeHome })
    .sessions.find((entry) => entry.sessionId === sessionId) ?? null;
}
