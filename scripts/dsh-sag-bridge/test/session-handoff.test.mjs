import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findLatestSessionDir, handoffSession, HANDOFF_FAILURES } from '../session-handoff.mjs';

function makeHome(root, sessionId, mtime) {
  const sessionDir = join(root, 'sessions', sessionId);
  mkdirSync(sessionDir, { recursive: true });
  const file = join(sessionDir, 'session.v4.jsonl.zstd');
  writeFileSync(file, `session ${sessionId}\n`, 'utf8');
  if (mtime) utimesSync(file, mtime, mtime);
  return sessionDir;
}

function tempHomes() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-handoff-test-'));
  const homeA = join(root, 'home-a');
  const homeB = join(root, 'home-b');
  mkdirSync(homeA, { recursive: true });
  mkdirSync(homeB, { recursive: true });
  return { root, homeA, homeB };
}

function fakeTarget(sessionId, options = {}) {
  const calls = [];
  return {
    calls,
    async listSessions() {
      calls.push('list');
      if (options.listError) throw new Error('list failed');
      return { items: options.listed === false ? [] : [{ sessionId, agentAvailable: true }] };
    },
    async openFollow(id) {
      calls.push(`follow:${id}`);
      if (options.followError) throw new Error('follow failed');
      const stream = { events: [{ type: 'turn/end' }], closed: false, close() { this.closed = true; } };
      return stream;
    },
    async selectModel(args) {
      calls.push('selectModel');
      if (options.restoreError) throw new Error('restore failed');
      return { selected: { provider: args.provider, model: args.model } };
    },
  };
}

test('交接指定 session：复制到 B、list/follow/restore 成功后 B 为权威', async () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    makeHome(homeA, 's1');
    const target = fakeTarget('s1');
    const result = await handoffSession({
      sourceHome: homeA,
      targetHome: homeB,
      sessionId: 's1',
      targetClient: target,
      provider: 'local-ninfer',
      model: 'qwen4',
    });
    assert.equal(result.ok, true);
    assert.equal(result.sessionId, 's1');
    assert.equal(result.authoritative, 'target');
    assert.equal(result.listed, true);
    assert.equal(result.restored, true);
    assert.equal(result.followEventCount, 1);
    assert.equal(fs.existsSync(join(homeB, 'sessions', 's1', 'session.v4.jsonl.zstd')), true);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(join(homeB, 'sessions')).mode & 0o777, 0o700);
      assert.equal(fs.statSync(join(homeB, 'sessions', 's1')).mode & 0o777, 0o700);
    }
    assert.equal(target.calls.includes('selectModel'), true);
    assert.equal(result.note.includes('B 副本为权威'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('未指定 sessionId 时选择 A 最近的 session', async () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    makeHome(homeA, 'old', new Date(Date.now() - 60_000));
    const latest = makeHome(homeA, 'new', new Date());
    assert.equal(findLatestSessionDir(join(homeA, 'sessions')), latest);
    const result = await handoffSession({
      sourceHome: homeA,
      targetHome: homeB,
      targetClient: fakeTarget('new'),
      provider: 'p',
      model: 'm',
    });
    assert.equal(result.ok, true);
    assert.equal(result.sessionId, 'new');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('A/B 共享 home、源缺失、未静默均返回失败标记', async () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    makeHome(homeA, 's1');
    const shared = await handoffSession({
      sourceHome: homeA, targetHome: homeA, sessionId: 's1', targetClient: fakeTarget('s1'),
    });
    assert.equal(shared.ok, false);
    assert.equal(shared.reason, HANDOFF_FAILURES.SHARED_HOME);

    const missing = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 'nope',
      targetClient: fakeTarget('nope'), restore: false,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, HANDOFF_FAILURES.SOURCE_NOT_FOUND);

    const notQuiet = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 's1',
      targetClient: fakeTarget('s1'), quietMs: 60_000, restore: false,
    });
    assert.equal(notQuiet.ok, false);
    assert.equal(notQuiet.reason, HANDOFF_FAILURES.SOURCE_NOT_QUIET);

    const noTarget = await handoffSession({
      sourceHome: homeA, targetHome: join(root, 'missing-home'),
      sessionId: 's1', targetClient: fakeTarget('s1'), restore: false,
    });
    assert.equal(noTarget.ok, false);
    assert.equal(noTarget.reason, HANDOFF_FAILURES.SOURCE_NOT_FOUND);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('B 看不到 session / follow 失败 / restore 失败都返回失败标记', async () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    makeHome(homeA, 's1');
    const notListed = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 's1',
      targetClient: fakeTarget('s1', { listed: false }),
      provider: 'p', model: 'm', timeoutMs: 40, pollIntervalMs: 10,
    });
    assert.equal(notListed.ok, false);
    assert.equal(notListed.reason, HANDOFF_FAILURES.NOT_LISTED);

    const followFailed = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 's1',
      targetClient: fakeTarget('s1', { followError: true }), restore: false,
    });
    assert.equal(followFailed.ok, false);
    assert.equal(followFailed.reason, HANDOFF_FAILURES.FOLLOW_FAILED);

    const restoreFailed = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 's1',
      targetClient: fakeTarget('s1', { restoreError: true }), provider: 'p', model: 'm',
    });
    assert.equal(restoreFailed.ok, false);
    assert.equal(restoreFailed.reason, HANDOFF_FAILURES.RESTORE_FAILED);
    assert.equal(restoreFailed.followEventCount, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('恢复缺少 provider/model 时显式失败，不伪造成成功', async () => {
  const { root, homeA, homeB } = tempHomes();
  try {
    makeHome(homeA, 's1');
    const result = await handoffSession({
      sourceHome: homeA, targetHome: homeB, sessionId: 's1',
      targetClient: fakeTarget('s1'),
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, HANDOFF_FAILURES.INVALID_INPUT);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
