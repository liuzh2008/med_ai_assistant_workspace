import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

test('P0-1 sudoers helper 拒绝额外参数、非法单元与非法动作', { skip: process.platform === 'win32' }, () => {
  const helper = fileURLToPath(new URL('../medai-dsh-control', import.meta.url));
  const cases = [
    ['start'],
    ['start', 'medai-dsh-web@a1.service', 'sshd.service'],
    ['start', 'medai-dsh-web@a1.service sshd.service'],
    ['start', 'medai-dsh-web@a1.service;sshd.service'],
    ['restart', 'medai-dsh-web@a1.service'],
  ];
  for (const args of cases) {
    const result = spawnSync('/bin/sh', [helper, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 2, `${args.join(' ')} 应被 helper 拒绝`);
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

test('P0-1 createStandby 模板复制失败清理半成品，不留下 p1-s1 home', async () => {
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
    const originalEnsure = lifecycle._ensureHome.bind(lifecycle);
    lifecycle._ensureHome = async (instance, options) => {
      if (instance.id === 'p1-s1') {
        mkdirSync(instance.home, { recursive: true });
        writeFileSync(join(instance.home, 'partial.txt'), 'partial', 'utf8');
        throw new Error('copy failed');
      }
      return originalEnsure(instance, options);
    };
    await assert.rejects(() => lifecycle.createStandby('p1', { ...a1 }), /copy failed/);
    assert.equal(existsSync(join(setup.instanceRoot, 'p1-s1')), false);
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.deepEqual(state.instances.map((item) => item.id).sort(), ['a1', 'b1']);
    assert.equal(state.nextSeq, 1);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 createStandby 启动后失败且旧单元无法停止时保留现场并推进游标', async () => {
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
    const originalRun = lifecycle._runSystemctl;
    lifecycle._runSystemctl = async (action, unit) => {
      const id = /@(.+)\.service$/.exec(unit)?.[1];
      if (id === 'p1-s1' && action === 'stop') return { code: 1, stdout: '', stderr: 'stop failed' };
      if (id === 'p1-s1' && action === 'is-active') return { code: 0, stdout: 'active\n', stderr: '' };
      return originalRun(action, unit);
    };
    lifecycle._waitForRuntime = async () => { throw new Error('runtime missing'); };
    await assert.rejects(() => lifecycle.createStandby('p1', { ...a1 }), /runtime missing/);
    assert.equal(existsSync(join(setup.instanceRoot, 'p1-s1')), true);
    assert.equal(setup.units.get('p1-s1'), true);
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.deepEqual(state.instances.map((item) => item.id).sort(), ['a1', 'b1']);
    assert.equal(state.nextSeq, 2);
    assert.equal(state.nextPort, 3134);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 prepare 清理状态外 env/runtime，推进游标并保留 orphan home 记录', async () => {
  const setup = makeSetup();
  try {
    const first = setup.makeLifecycle();
    await first.prepare();
    const orphanId = 'p1-s1';
    const orphanHome = join(setup.instanceRoot, orphanId);
    const orphanPort = 3133;
    mkdirSync(orphanHome, { recursive: true });
    writeFileSync(join(orphanHome, 'settings.yaml'), 'orphan\n', 'utf8');
    writeFileSync(join(setup.runtimeDir, `${orphanId}.env`), [
      `DSH_INSTANCE_ID=${orphanId}`,
      `DSH_HOME=${orphanHome}`,
      `DSH_PORT=${orphanPort}`,
      '',
    ].join('\n'), 'utf8');
    writeFileSync(join(setup.runtimeDir, `${orphanId}.runtime.json`), JSON.stringify({
      url: 'http://127.0.0.1:3133/?token=orphan',
      port: orphanPort,
      home: orphanHome,
    }), 'utf8');
    setup.units.set(orphanId, true);

    const second = setup.makeLifecycle();
    const instances = await second.prepare();
    assert.deepEqual(instances.map((item) => item.id).sort(), ['a1', 'b1']);
    assert.equal(setup.units.get(orphanId), false);
    assert.equal(existsSync(join(setup.runtimeDir, `${orphanId}.env`)), false);
    assert.equal(existsSync(join(setup.runtimeDir, `${orphanId}.runtime.json`)), false);
    assert.equal(existsSync(orphanHome), true);
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.equal(state.nextSeq, 2);
    assert.equal(state.nextPort, 3134);
    assert.equal(state.orphans.some((item) => item.id === orphanId), true);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 retired home 不重复记为 orphan', async () => {
  const setup = makeSetup();
  try {
    const first = setup.makeLifecycle();
    await first.prepare();
    const retiredId = 'p1-s1';
    const retiredHome = join(setup.instanceRoot, retiredId);
    mkdirSync(retiredHome, { recursive: true });
    const statePath = setup.stateFile;
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    state.retired = [{
      id: retiredId,
      role: 'standby',
      pairId: 'p1',
      port: 3133,
      home: retiredHome,
      retiredAt: new Date().toISOString(),
    }];
    writeFileSync(statePath, JSON.stringify(state), 'utf8');

    const second = setup.makeLifecycle();
    await second.prepare();
    const after = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(after.retired.some((item) => item.id === retiredId), true);
    assert.equal(after.orphans.some((item) => item.id === retiredId), false);
  } finally {
    cleanup(setup.root);
  }
});

test('P0-1 N+N 并发补位由生命周期锁串行化，不丢状态更新', async () => {
  const setup = makeSetup();
  try {
    const initialFour = [
      { id: 'a1', role: 'active', pairId: 'p1', port: 3131, home: join(setup.instanceRoot, 'a1') },
      { id: 'b1', role: 'standby', pairId: 'p1', port: 3132, home: join(setup.instanceRoot, 'b1') },
      { id: 'a2', role: 'active', pairId: 'p2', port: 3133, home: join(setup.instanceRoot, 'a2') },
      { id: 'b2', role: 'standby', pairId: 'p2', port: 3134, home: join(setup.instanceRoot, 'b2') },
    ];
    const lifecycle = setup.makeLifecycle({ initialInstances: initialFour, portEnd: 3140 });
    const initial = await lifecycle.prepare();
    const a1 = initial.find((item) => item.id === 'a1');
    const b1 = initial.find((item) => item.id === 'b1');
    const a2 = initial.find((item) => item.id === 'a2');
    const b2 = initial.find((item) => item.id === 'b2');
    await lifecycle.saveInstances([
      { ...a1, role: 'standby' },
      { ...b1, role: 'active' },
      { ...a2, role: 'standby' },
      { ...b2, role: 'active' },
    ]);
    await lifecycle.stop('a1');
    await lifecycle.stop('a2');
    const [c1, c2] = await Promise.all([
      lifecycle.createStandby('p1', { id: 'a1' }),
      lifecycle.createStandby('p2', { id: 'a2' }),
    ]);
    const state = JSON.parse(fs.readFileSync(setup.stateFile, 'utf8'));
    assert.deepEqual(state.instances.map((item) => item.id).sort(), ['b1', 'b2', c1.id, c2.id].sort());
    assert.equal(state.instances.find((item) => item.id === 'b1').role, 'active');
    assert.equal(state.instances.find((item) => item.id === 'b2').role, 'active');
    assert.equal(state.instances.find((item) => item.id === c1.id).role, 'standby');
    assert.equal(state.instances.find((item) => item.id === c2.id).role, 'standby');
    assert.equal(new Set([c1.id, c2.id]).size, 2);
    assert.equal(new Set([c1.port, c2.port]).size, 2);
  } finally {
    cleanup(setup.root);
  }
});
