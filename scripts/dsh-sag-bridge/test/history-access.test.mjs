import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  listHomeSessions,
  listPairHistory,
  findPairSession,
} from '../history-access.mjs';

function makeSession(home, sessionId, mtime) {
  const sessionDir = join(home, 'sessions', sessionId);
  mkdirSync(sessionDir, { recursive: true });
  const file = join(sessionDir, 'session.v4.jsonl.zstd');
  writeFileSync(file, `session ${sessionId}\n`, 'utf8');
  if (mtime) utimesSync(file, mtime, mtime);
  return sessionDir;
}

function tempHomes() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-history-test-'));
  const homeA = join(root, 'home-a');
  const homeB = join(root, 'home-b');
  mkdirSync(homeA, { recursive: true });
  mkdirSync(homeB, { recursive: true });
  return { root, homeA, homeB };
}

test('T3 跨实例历史：合并 A/B 两份 home 的 session，标记权威副本', () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    const old = new Date(Date.now() - 60_000);
    const now = new Date();
    makeSession(homeA, 's-old', old);
    makeSession(homeB, 's-old', now);
    makeSession(homeB, 's-new', now);
    const history = listPairHistory({
      homes: [homeA, homeB],
      authoritativeHome: homeB,
    });
    assert.equal(history.sessions.length, 2);
    const sOld = history.sessions.find((entry) => entry.sessionId === 's-old');
    assert.equal(sOld.copies.length, 2);
    assert.equal(sOld.copies.find((c) => c.home === homeB).authoritative, true);
    assert.equal(sOld.copies.find((c) => c.home === homeA).authoritative, false);
    assert.equal(sOld.authoritativeHome, homeB);
    const sNew = history.sessions.find((entry) => entry.sessionId === 's-new');
    assert.equal(sNew.copies.length, 1);
    assert.equal(sNew.copies[0].authoritative, true);
    assert.equal(sNew.updatedAtMs > 0, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('T3 跨实例历史：按 sessionId 定位，缺失返回 null，不读正文内容', () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    const dir = makeSession(homeA, 's1', new Date());
    const found = findPairSession({ homes: [homeA, homeB], authoritativeHome: homeA, sessionId: 's1' });
    assert.equal(found.sessionId, 's1');
    assert.equal(found.copies.length, 1);
    assert.equal(found.copies[0].sessionDir, dir);
    assert.equal(found.copies[0].eventLogBytes, fsSize(join(dir, 'session.v4.jsonl.zstd')));
    assert.equal(findPairSession({ homes: [homeA, homeB], authoritativeHome: homeA, sessionId: 'nope' }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function fsSize(file) {
  return existsSync(file) ? statSync(file).size : null;
}

test('T3 跨实例历史：单个 home 列表返回元数据，缺失/空 home 不抛错', () => {
  const { root, homeA } = tempHomes();
  try {
    makeSession(homeA, 's1', new Date());
    const home = listHomeSessions(homeA);
    assert.equal(home.sessions.length, 1);
    assert.equal(home.sessions[0].sessionId, 's1');
    assert.equal(typeof home.sessions[0].updatedAtMs, 'number');
    assert.equal(listHomeSessions(join(root, 'missing')).sessions.length, 0);
    const history = listPairHistory({ homes: [homeA, join(root, 'missing')], authoritativeHome: homeA });
    assert.equal(history.sessions.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
