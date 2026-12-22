import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SystemdInstanceLifecycle, createSystemdLifecycleFromEnv } from '../systemd-lifecycle.mjs';

const silentLogger = { info() {}, warn() {}, error() {} };

function parseEnv(file) {
  const values = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index > 0) values[line.slice(0, index)] = line.slice(index + 1);
  }
  return values;
}

function makeSetup() {
  const root = mkdtempSync(join(tmpdir(), 'systemd-lifecycle-test-'));
  const runtimeDir = join(root, 'run');
  const stateFile = join(root, 'state', 'lifecycle-state.json');
  const instanceRoot = join(root, 'instances');
  const templateHome = join(root, 'template-home');
  mkdirSync(join(templateHome, 'skills', 'sag-wiki-retrieval'), { recursive: true });
  writeFileSync(join(templateHome, 'settings.yaml'), 'model: test\n', 'utf8');
  writeFileSync(join(templateHome, 'skills', 'sag-wiki-retrieval', 'SKILL.md'), 'test skill\n', 'utf8');
  const profilePatch = join(root, 'overlay.yml');
  writeFileSync(profilePatch, '[]\n', 'utf8');

  const units = new Map();
  const calls = [];
  const runSystemctl = async (action, unit) => {
    const match = /^medai-dsh-web@(.+)\.service$/.exec(unit);
    assert.match(unit, /^medai-dsh-web@.+\.service$/);
    const id = match[1];
    calls.push({ action, id });
    if (action === 'is-active') {
      const active = units.get(id) === true;
      return { code: active ? 0 : 3, stdout: active ? 'active\n' : 'inactive\n', stderr: '' };
    }
    if (action === 'start') {
      if (units.get(id) === true) return { code: 0, stdout: '', stderr: '' };
      const env = parseEnv(join(runtimeDir, `${id}.env`));
      units.set(id, true);
      writeFileSync(join(runtimeDir, `${id}.runtime.json`), JSON.stringify({
        id,
        url: `http://127.0.0.1:${env.DSH_PORT}/?token=secret-${id}`,
        port: Number(env.DSH_PORT),
        home: env.DSH_HOME,
        pid: 1000 + units.size,
        startedAt: new Date().toISOString(),
      }), 'utf8');
      return { code: 0, stdout: '', stderr: '' };
    }
    if (action === 'stop') {
      units.set(id, false);
      try { rmSync(join(runtimeDir, `${id}.runtime.json`), { force: true }); } catch { /* ignore */ }
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unknown action ${action}` };
  };

  const initialInstances = [
    { id: 'a1', role: 'active', pairId: 'p1', port: 3131, home: join(instanceRoot, 'a1') },
    { id: 'b1', role: 'standby', pairId: 'p1', port: 3132, home: join(instanceRoot, 'b1') },
  ];
  const makeLifecycle = (overrides = {}) => new SystemdInstanceLifecycle({
    initialInstances,
    stateFile,
    runtimeDir,
    instanceRoot,
    templateHome,
    profilePatch,
    dshBin: process.execPath,
    portStart: 3131,
    portEnd: 3135,
    runSystemctl,
    logger: silentLogger,
    ...overrides,
  });
  return { root, runtimeDir, stateFile, instanceRoot, templateHome, profilePatch, units, calls, runSystemctl, initialInstances, makeLifecycle };
}

function cleanup(root) {
  rmSync(root, { recursive: true, force: true });
}

test('P0-1 prepare 启动初始 A/B，token 只在 runtime 状态中', async () => {
  const setup = makeSetup();
  try {
    const lifecycle = setup.makeLifecycle();
    const instances = await lifecycle.prepare();
    assert.deepEqual(instances.map((item) => item.role).sort(), ['active', 'standby']);
    assert.equal(instances.find((item) => item.id === 'a1').url.includes('token='), true);
    assert.equal(existsSync(join(setup.instanceRoot, 'a1', 'settings.yaml')), true);
    const env = parseEnv(join(setup.runtimeDir, 'a1.env'));
    assert.equal(env.DSH_PORT, '3131');
    assert.equal(env.DSH_HOME.endsWith('a1'), true);
    const stateText = fs.readFileSync(setup.stateFile, 'utf8');
    assert.equal(stateText.includes('token='), false);
    assert.equal(stateText.includes('secret-'), false);
    assert.deepEqual(lifecycle.currentInstances().map((item) => item.id).sort(), ['a1', 'b1']);
    assert.equal(await lifecycle.isRunning('a1'), true);
    await lifecycle.stop('a1');
    assert.equal(await lifecycle.isRunning('a1'), false);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 createStandby 分配新 id/端口、复制模板并更新状态；重启后恢复当前角色', async () => {
  const setup = makeSetup();
  try {
    const lifecycle = setup.makeLifecycle();
    const initial = await lifecycle.prepare();
    const a1 = initial.find((item) => item.id === 'a1');
    const b1 = initial.find((item) => item.id === 'b1');

    await lifecycle.saveInstances([
      { ...a1, role: 'standby' },
      { ...b1, role: 'active' },
    ]);
    await lifecycle.stop('a1');
    const c = await lifecycle.createStandby('p1', { ...a1 });
    assert.equal(c.id, 'p1-s1');
    assert.equal(c.port, 3133);
    assert.equal(c.role, 'standby');
    assert.equal(existsSync(join(c.home, 'skills', 'sag-wiki-retrieval', 'SKILL.md')), true);
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.deepEqual(state.instances.map((item) => item.id).sort(), ['b1', 'p1-s1']);
    assert.equal(state.instances.find((item) => item.id === 'b1').role, 'active');
    assert.equal(state.instances.find((item) => item.id === 'p1-s1').role, 'standby');
    assert.equal(state.nextSeq, 2);
    assert.equal(state.nextPort, 3134);
    const stateText = fs.readFileSync(setup.stateFile, 'utf8');
    assert.equal(stateText.includes('secret-'), false);

    const reloaded = setup.makeLifecycle({ initialInstances: setup.initialInstances });
    const restored = await reloaded.prepare();
    assert.deepEqual(restored.map((item) => item.id).sort(), ['b1', 'p1-s1']);
    assert.equal(restored.find((item) => item.id === 'b1').role, 'active');
    assert.equal(restored.find((item) => item.id === 'p1-s1').role, 'standby');
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 createStandby 拒绝旧实例仍在运行，避免产生孤儿 standby', async () => {
  const setup = makeSetup();
  try {
    const lifecycle = setup.makeLifecycle();
    const initial = await lifecycle.prepare();
    const a1 = initial.find((item) => item.id === 'a1');
    const b1 = initial.find((item) => item.id === 'b1');
    await lifecycle.saveInstances([
      { ...a1, role: 'standby' },
      { ...b1, role: 'active' },
    ]);
    await assert.rejects(
      () => lifecycle.createStandby('p1', { ...a1 }),
      /旧实例 a1 仍在运行/,
    );
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.deepEqual(state.instances.map((item) => item.id).sort(), ['a1', 'b1']);
    assert.equal(existsSync(join(setup.instanceRoot, 'p1-s1')), false);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 systemctl 启动失败显式报错且不泄露 token', async () => {
  const setup = makeSetup();
  try {
    const lifecycle = setup.makeLifecycle({
      runSystemctl: async (action) => {
        if (action === 'is-active') return { code: 3, stdout: 'inactive\n', stderr: '' };
        if (action === 'start') return { code: 1, stdout: '', stderr: 'unit failed token=secret-should-redact' };
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    await assert.rejects(() => lifecycle.prepare(), (error) => {
      assert.match(error.message, /启动实例 a1 失败/);
      assert.equal(error.message.includes('secret-should-redact'), false);
      return true;
    });
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 createSystemdLifecycleFromEnv 仅在 BRIDGE_LIFECYCLE=systemd 时启用', () => {
  assert.equal(createSystemdLifecycleFromEnv({}), null);
  const lifecycle = createSystemdLifecycleFromEnv({
    BRIDGE_LIFECYCLE: 'systemd',
    BRIDGE_SYSTEMD_INSTANCES: JSON.stringify([
      { id: 'a1', role: 'active', pairId: 'p1', port: 3131 },
      { id: 'b1', role: 'standby', pairId: 'p1', port: 3132 },
    ]),
    BRIDGE_SYSTEMD_STATE_FILE: join(tmpdir(), 'systemd-lifecycle-test-state.json'),
  });
  assert.equal(lifecycle instanceof SystemdInstanceLifecycle, true);
  assert.equal(lifecycle.unitOf('a1'), 'medai-dsh-web@a1.service');
});
