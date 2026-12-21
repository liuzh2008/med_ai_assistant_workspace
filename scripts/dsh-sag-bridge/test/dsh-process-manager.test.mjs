import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DshProcessManager } from '../dsh-process-manager.mjs';

function makeCheckout() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-process-test-'));
  const bin = join(root, 'apps', 'cli', 'lib', 'bin.js');
  mkdirSync(join(root, 'apps', 'cli', 'lib'), { recursive: true });
  writeFileSync(bin, '#!/usr/bin/env node\n', 'utf8');
  return { root, bin };
}

function makeSpawn() {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 4242 + calls.length;
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {
      child.killed = true;
      child.exitCode = 0;
      setImmediate(() => child.emit('exit', 0, null));
      return true;
    };
    calls.push({ command, args, options, child });
    return child;
  };
  return { spawnImpl, calls };
}

test('T0-1 进程启动/停止与角色管理分离：启动参数只改端口和独立 home', async () => {
  const { root, bin } = makeCheckout();
  const { spawnImpl, calls } = makeSpawn();
  const manager = new DshProcessManager({
    checkout: root, binPath: bin, patchPath: null, spawnImpl,
    logger: { info() {}, warn() {}, error() {} },
  });
  try {
    const home = join(root, 'home-a');
    const starting = manager.start({ id: 'a1', home, port: 4567 });
    const child = calls[0].child;
    child.stdout.write('dsh web: http://127.0.0.1:4567/?token=SECRET-TOKEN\n');
    const started = await starting;
    assert.deepEqual(calls[0].args.slice(1), [
      '--profile', 'web', '--port', '4567', '--no-open', '--host', '127.0.0.1',
    ]);
    assert.equal(calls[0].options.env.DSH_HOME, home);
    assert.equal(calls[0].options.env.DSH_PERMISSION_MODE, 'danger-full-access');
    assert.equal(started.url.includes('SECRET-TOKEN'), true, '启动 URL 只在内存返回');
    assert.equal(typeof started.urlReadyMs, 'number');
    assert.equal(manager.isRunning('a1'), true);
    const listed = manager.list();
    assert.equal(listed.length, 1);
    assert.equal(Object.hasOwn(listed[0], 'url'), false, 'list 不回显带 token 的 URL');

    await assert.rejects(() => manager.start({ id: 'a2', home: join(root, 'home-x'), port: 4567 }), /端口/);
    await assert.rejects(() => manager.start({ id: 'a3', home, port: 4568 }), /DSH_HOME/);

    const stopped = await manager.stop('a1');
    assert.equal(stopped.stopped, true);
    assert.equal(manager.isRunning('a1'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('T0-1 进程启动失败：启动前退出/超时显式失败，错误信息脱敏 token', async () => {
  const { root, bin } = makeCheckout();
  const { spawnImpl, calls } = makeSpawn();
  const manager = new DshProcessManager({
    checkout: root, binPath: bin, spawnImpl, startupTimeoutMs: 30,
    logger: { info() {}, warn() {}, error() {} },
  });
  try {
    const exited = manager.start({ id: 'a1', home: join(root, 'home-a'), port: 5001 });
    calls[0].child.stdout.write('bootstrap http://127.0.0.1:5001/?token=SECRET-X\n');
    calls[0].child.exitCode = 1;
    calls[0].child.emit('exit', 1, null);
    await assert.rejects(() => exited, (error) => {
      assert.match(error.message, /启动前退出/);
      assert.equal(error.message.includes('SECRET-X'), false);
      assert.equal(error.message.includes('token=[redacted]'), true);
      return true;
    });

    const timedOut = manager.start({ id: 'a2', home: join(root, 'home-b'), port: 5002 });
    await assert.rejects(() => timedOut, /启动超时/);
    await assert.rejects(() => manager.start({ id: 'a3', port: 5003 }), /缺少 DSH_HOME/);
    await assert.rejects(() => manager.start({ id: 'a4', home: join(root, 'home-c'), port: 0 }), /端口不合法/);

    const running = manager.start({ id: 'a5', home: join(root, 'home-d'), port: 5004 });
    calls.at(-1).child.stdout.write('dsh web: http://127.0.0.1:5004/?token=T\n');
    await running;
    await assert.rejects(() => manager.start({ id: 'a5', home: join(root, 'home-e'), port: 5005 }), /已在运行/);
  } finally {
    await manager.stopAll().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
