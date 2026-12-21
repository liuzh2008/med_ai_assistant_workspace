import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const serverScript = fileURLToPath(new URL('../server.mjs', import.meta.url));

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startBridge(executionMode) {
  const port = await freePort();
  const root = mkdtempSync(join(tmpdir(), 'dsh-bridge-server-test-'));
  const child = spawn(process.execPath, [serverScript], {
    env: {
      ...process.env,
      BRIDGE_EXECUTION_MODE: executionMode,
      BRIDGE_TOKEN: 'test-token',
      BRIDGE_HOST: '127.0.0.1',
      BRIDGE_PORT: String(port),
      SAG_WIKI_ROOT: root,
      BRIDGE_RUN_ROOT: join(root, 'runs'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        return { child, port, root, health: await response.json() };
      }
    } catch { /* 等待启动 */ }
    if (child.exitCode !== null) throw new Error(`桥接提前退出: ${child.exitCode}`);
    await sleep(100);
  }
  child.kill();
  throw new Error('桥接启动超时');
}

async function stopBridge({ child, root }) {
  child.kill();
  await sleep(100);
  rmSync(root, { recursive: true, force: true });
}

test('web 模式：/generate（CLI）返回 409，health 标明 cliEnabled=false', async () => {
  const bridge = await startBridge('web');
  try {
    assert.equal(bridge.health.executionMode, 'web');
    assert.equal(bridge.health.cliEnabled, false);
    const response = await fetch(`http://127.0.0.1:${bridge.port}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.match(body.error, /Web worker/);
  } finally {
    await stopBridge(bridge);
  }
});

test('cli 模式：/generate 仍启用（未授权返回 401）', async () => {
  const bridge = await startBridge('cli');
  try {
    assert.equal(bridge.health.executionMode, 'cli');
    assert.equal(bridge.health.cliEnabled, true);
    const response = await fetch(`http://127.0.0.1:${bridge.port}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 401);
  } finally {
    await stopBridge(bridge);
  }
});
