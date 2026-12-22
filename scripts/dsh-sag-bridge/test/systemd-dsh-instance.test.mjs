import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  extractBootstrapUrl,
  redactBootstrapToken,
  startInstance,
} from '../systemd-dsh-instance.mjs';

function makeHarness(root, envOverrides = {}) {
  const child = new EventEmitter();
  child.pid = 12345;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let killed = null;
  child.kill = (signal) => { killed = signal; return true; };
  let spawnArgs = null;
  const spawnImpl = (file, args, options) => {
    spawnArgs = { file, args, options };
    return child;
  };
  let out = '';
  let err = '';
  const processImpl = {
    stdout: { write: (text) => { out += text; } },
    stderr: { write: (text) => { err += text; } },
    on: () => {},
    off: () => {},
  };
  const runtimeDir = join(root, 'run');
  const env = {
    DSH_INSTANCE_ID: 'a1',
    DSH_HOME: join(root, 'home'),
    DSH_PORT: '3131',
    DSH_RUNTIME_STATE_DIR: runtimeDir,
    DSH_BIN: '/usr/local/bin/dsh',
    DSH_PROFILE: 'web',
    DSH_PROFILE_PATCH: '/opt/medai/dsh-sag-bridge/profiles/cordis.patch.yml',
    ...envOverrides,
  };
  const promise = startInstance(env, { spawnImpl, processImpl });
  return {
    child,
    env,
    runtimeDir,
    promise,
    getSpawnArgs: () => spawnArgs,
    getOut: () => out,
    getErr: () => err,
    getKilled: () => killed,
  };
}

test('P0-1 wrapper 解析 bootstrap URL 并从日志中脱敏 token', () => {
  const log = 'dsh web: http://127.0.0.1:3131/?token=secret-token&x=1';
  assert.equal(extractBootstrapUrl(`booting\n${log}\n`), 'http://127.0.0.1:3131/?token=secret-token&x=1');
  const redacted = redactBootstrapToken(log);
  assert.equal(redacted.includes('secret-token'), false);
  assert.equal(redacted.includes('token=[redacted]'), true);
  assert.equal(redacted.includes('&x=1'), true);
});

test('P0-1 wrapper 显式调试时转发日志并脱敏 token', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-systemd-wrapper-'));
  try {
    const harness = makeHarness(root, { DSH_INSTANCE_FORWARD_LOGS: '1' });
    assert.equal(harness.getSpawnArgs().file, '/usr/local/bin/dsh');
    assert.deepEqual(harness.getSpawnArgs().args.slice(0, 2), ['--profile', 'web']);
    assert.equal(harness.getSpawnArgs().options.env.DSH_RUNTIME_STATE_DIR, undefined);
    harness.child.stdout.write('booting\ndsh web: http://127.0.0.1:3131/?token=secret-value&x=1\n');
    await new Promise((resolve) => setImmediate(resolve));
    const stateFile = join(harness.runtimeDir, 'a1.runtime.json');
    assert.equal(existsSync(stateFile), true);
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    assert.equal(state.url.includes('token=secret-value'), true);
    assert.equal(harness.getOut().includes('secret-value'), false);
    assert.equal(harness.getOut().includes('token=[redacted]'), true);
    assert.equal(harness.getErr().includes('secret-value'), false);
    harness.child.emit('exit', 0, null);
    const result = await harness.promise;
    assert.equal(result.code, 0);
    assert.equal(existsSync(stateFile), false);
    assert.equal(harness.getKilled(), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('P0-1 wrapper 默认不把 DSH stdout/stderr 转发到 journal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-systemd-wrapper-'));
  try {
    const harness = makeHarness(root);
    harness.child.stdout.write('booting\ndsh web: http://127.0.0.1:3131/?token=secret-value\n');
    harness.child.stderr.write('internal diagnostic with token=secret-value\n');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(existsSync(join(harness.runtimeDir, 'a1.runtime.json')), true);
    assert.equal(harness.getOut(), '');
    assert.equal(harness.getErr().includes('secret-value'), false);
    assert.equal(harness.getErr().includes('DSH bootstrap ready'), true);
    harness.child.emit('exit', 0, null);
    await harness.promise;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
