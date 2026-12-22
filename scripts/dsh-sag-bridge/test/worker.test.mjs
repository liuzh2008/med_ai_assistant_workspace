import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DSHInstancePool } from '../instance-pool.mjs';
import { DshWorker, createWorkerFromEnv, workerConfigFromEnv } from '../worker.mjs';

function assertContainsSubset(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(actual[key], value, key);
  }
}

function makePool() {
  return new DSHInstancePool({
    instances: [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: '/home/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: '/home/b1' },
    ],
  });
}

function input(taskId) {
  return {
    taskId,
    request: {
      patientId: 'P1',
      templateName: '诊断分析',
      templateContent: '模板正文',
      templateVersion: 'v1',
      taskKind: 'diagnosis',
      docSlug: null,
      taskContext: null,
      retrievalMode: 'B',
      history: [],
      evidencePack: null,
    },
  };
}

function makeJava(tasks, overrides = {}) {
  const queue = [...tasks];
  const state = {
    claims: [],
    inputs: [],
    completed: [],
    failed: [],
    heartbeats: [],
    ...overrides,
  };
  state.client = {
    async claim(request) {
      state.claims.push(request);
      return queue.length === 0 ? [] : [queue.shift()];
    },
    async input(taskId) {
      state.inputs.push(taskId);
      return input(taskId);
    },
    async heartbeat(taskId) {
      state.heartbeats.push(taskId);
      return state.heartbeatResult ?? { renewed: true, status: 'PROCESSING' };
    },
    async complete(taskId, payload) {
      state.completed.push({ taskId, ...payload });
      return { status: 'COMPLETED' };
    },
    async fail(taskId, payload) {
      state.failed.push({ taskId, ...payload });
      return { status: 'FAILED' };
    },
  };
  return state;
}

function makeWorker({ java, runtimeExecute, heartbeatIntervalMs = 0, pollIntervalMs = 1000, controller = null, pool = makePool() }) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-worker-test-'));
  let active = 0;
  let maxActive = 0;
  const runtimeCalls = [];
  const providerCalls = [];
  const runtimeProvider = async (instance) => {
    providerCalls.push(instance.id);
    return {
      async execute(args) {
        runtimeCalls.push({ instance: instance.id, ...args });
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          return await runtimeExecute(args, instance);
        } finally {
          active -= 1;
        }
      },
    };
  };
  const worker = new DshWorker({
    pool,
    controller,
    javaClient: java.client,
    runtimeProvider,
    patientRootResolver: () => '/kb/P1',
    workspaceRoot: root,
    leaseSeconds: 120,
    heartbeatIntervalMs,
    pollIntervalMs,
    supportedTaskKinds: ['diagnosis', 'treatment', 'record'],
    executionMode: 'web',
    logger: { info() {}, warn() {}, error() {} },
  });
  return {
    worker,
    pool,
    root,
    runtimeCalls,
    providerCalls,
    maxActive: () => maxActive,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('成功执行：只领取活跃实例，回传正文/审计/session，并释放槽位', async () => {
  const java = makeJava([{ taskId: 1, templateName: '诊断分析' }]);
  const { worker, runtimeCalls, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => ({
      content: '临床正文', route: 'sag-wiki/dsh', sessionId: 'sess-1',
      audit: { checks: {}, toolCallCounts: {}, failedChecks: [] },
    }),
  });
  try {
    await worker.runOnce();
    assert.deepEqual(java.claims.map((c) => c.dshInstanceId), ['a1']);
    assert.equal(java.claims[0].slots, 1);
    assert.deepEqual(java.claims[0].supportedTaskKinds, ['diagnosis', 'treatment', 'record']);
    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].instance, 'a1');
    assert.equal(java.completed.length, 1);
    assert.equal(java.completed[0].content, '临床正文');
    assert.equal(java.completed[0].dshSessionId, 'sess-1');
    assert.equal(java.completed[0].dshInstanceId, 'a1');
    assert.equal(java.completed[0].templateVersion, 'v1');
    assertContainsSubset(JSON.parse(java.completed[0].auditJson), { failedChecks: [] });
    assert.equal(existsSync(runtimeCalls[0].cwd), false, '任务工作区应清理');
    assert.equal(worker.gate.busyCount, 0);
  } finally {
    cleanup();
  }
});

test('单实例单活跃：执行中不再领取，结束后才领取下一个任务', async () => {
  const java = makeJava([
    { taskId: 1, templateName: '诊断分析' },
    { taskId: 2, templateName: '诊断分析' },
  ]);
  let callCount = 0;
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise((resolve) => { markFirstStarted = resolve; });
  const { worker, maxActive, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => resolve({
            content: '一', route: 'sag-wiki/dsh', sessionId: 's1', audit: { failedChecks: [] },
          });
          markFirstStarted();
        });
      }
      return { content: '二', route: 'sag-wiki/dsh', sessionId: 's2', audit: { failedChecks: [] } };
    },
  });
  try {
    const firstRun = await worker.runOnce({ waitForCompletion: false });
    await firstStarted;
    assert.equal(java.claims.length, 1);
    await worker.runOnce({ waitForCompletion: false });
    assert.equal(java.claims.length, 1, '槽位占用期间不得再次领取');
    assert.equal(worker.gate.busyCount, 1);
    assert.equal(maxActive(), 1);
    releaseFirst();
    await Promise.allSettled(firstRun);
    assert.equal(worker.gate.busyCount, 0);
    await worker.runOnce();
    assert.equal(java.claims.length, 2);
    assert.equal(java.completed.length, 2);
    assert.equal(maxActive(), 1);
  } finally {
    cleanup();
  }
});

test('执行失败回传 fail，仍释放槽位', async () => {
  const java = makeJava([{ taskId: 3, templateName: '诊断分析' }]);
  const { worker, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => { throw new Error('DSH 执行失败'); },
  });
  try {
    await worker.runOnce();
    assert.equal(java.failed.length, 1);
    assert.equal(java.failed[0].taskId, 3);
    assert.match(java.failed[0].errorMessage, /DSH 执行失败/);
    assert.equal(java.completed.length, 0);
    assert.equal(worker.gate.busyCount, 0);
  } finally {
    cleanup();
  }
});

test('审计检查失败时不回传正文，标记失败并携带审计', async () => {
  const java = makeJava([{ taskId: 4, templateName: '诊断分析' }]);
  const { worker, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => ({
      content: '不应写库的正文', route: 'sag-wiki/dsh', sessionId: 's4',
      audit: { failedChecks: ['skillLoaded'], checks: { skillLoaded: false } },
    }),
  });
  try {
    await worker.runOnce();
    assert.equal(java.completed.length, 0);
    assert.equal(java.failed.length, 1);
    assert.match(java.failed[0].errorMessage, /skillLoaded/);
    assert.equal(JSON.parse(java.failed[0].auditJson).failedChecks[0], 'skillLoaded');
    assert.equal(JSON.stringify(java.failed[0]).includes('不应写库的正文'), false);
  } finally {
    cleanup();
  }
});

test('心跳续租失败时中止执行，不伪造完成或失败终态', async () => {
  const java = makeJava([{ taskId: 5, templateName: '诊断分析' }]);
  java.heartbeatResult = { renewed: false, status: 'PROCESSING' };
  let aborted = false;
  const { worker, cleanup } = makeWorker({
    java,
    heartbeatIntervalMs: 10,
    runtimeExecute: async ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    }),
  });
  try {
    await worker.runOnce();
    assert.equal(java.heartbeats.length >= 1, true);
    assert.equal(aborted, true);
    assert.equal(java.completed.length, 0);
    assert.equal(java.failed.length, 0, '租约丢失由 Java 回收，不再重复写终态');
    assert.equal(worker.gate.busyCount, 0);
  } finally {
    cleanup();
  }
});

test('warmup 只预热活跃实例，不把 standby 当业务槽位', async () => {
  const java = makeJava([]);
  const { worker, providerCalls, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    const summary = await worker.warmup();
    assert.deepEqual(summary, { active: ['a1'], standby: ['b1'] });
    assert.deepEqual(providerCalls, ['a1']);
  } finally {
    cleanup();
  }
});

test('无任务、领取异常时释放槽位；一次领取多于槽位时失败多余任务', async () => {
  const empty = makeJava([]);
  const workerNoTask = makeWorker({
    java: empty,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    await workerNoTask.worker.runOnce();
    assert.equal(empty.claims.length, 1);
    assert.equal(workerNoTask.worker.gate.busyCount, 0);
  } finally {
    workerNoTask.cleanup();
  }

  const broken = makeJava([]);
  broken.client.claim = async () => { throw new Error('claim down'); };
  const workerBroken = makeWorker({
    java: broken,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    await workerBroken.worker.runOnce();
    assert.equal(workerBroken.worker.gate.busyCount, 0);
    assert.equal(workerBroken.runtimeCalls.length, 0);
  } finally {
    workerBroken.cleanup();
  }

  const extra = makeJava([]);
  extra.client.claim = async (request) => {
    extra.claims.push(request);
    return [
      { taskId: 11, templateName: '诊断分析' },
      { taskId: 12, templateName: '诊断分析' },
    ];
  };
  const workerExtra = makeWorker({
    java: extra,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    await workerExtra.worker.runOnce();
    assert.equal(extra.completed.length, 1);
    assert.equal(extra.failed.length, 1);
    assert.equal(extra.failed[0].taskId, 12);
    assert.match(extra.failed[0].errorMessage, /槽位与领取数量不一致/);
  } finally {
    workerExtra.cleanup();
  }
});

test('完成时租约丢失不重复标记失败；失败回调失败仍释放槽位', async () => {
  const leaseLost = makeJava([{ taskId: 21, templateName: '诊断分析' }]);
  leaseLost.client.complete = async () => {
    throw Object.assign(new Error('租约丢失'), { status: 409 });
  };
  const workerLease = makeWorker({
    java: leaseLost,
    runtimeExecute: async () => ({
      content: 'x', route: 'sag-wiki/dsh', sessionId: 's21', audit: { failedChecks: [] },
    }),
  });
  try {
    await workerLease.worker.runOnce();
    assert.equal(leaseLost.failed.length, 0);
    assert.equal(workerLease.worker.gate.busyCount, 0);
  } finally {
    workerLease.cleanup();
  }

  const inputLost = makeJava([{ taskId: 23, templateName: '诊断分析' }]);
  inputLost.client.input = async () => {
    throw Object.assign(new Error('租约丢失'), { status: 409 });
  };
  const workerInputLost = makeWorker({
    java: inputLost,
    runtimeExecute: async () => ({
      content: 'x', route: 'sag-wiki/dsh', sessionId: 's23', audit: { failedChecks: [] },
    }),
  });
  try {
    await workerInputLost.worker.runOnce();
    assert.equal(inputLost.failed.length, 0);
    assert.equal(workerInputLost.worker.gate.busyCount, 0);
  } finally {
    workerInputLost.cleanup();
  }

  const failBroken = makeJava([{ taskId: 22, templateName: '诊断分析' }]);
  failBroken.client.fail = async () => { throw new Error('fail callback down'); };
  const workerFailBroken = makeWorker({
    java: failBroken,
    runtimeExecute: async () => { throw new Error('runtime down'); },
  });
  try {
    await workerFailBroken.worker.runOnce();
    assert.equal(workerFailBroken.worker.gate.busyCount, 0);
  } finally {
    workerFailBroken.cleanup();
  }
});

test('心跳临时失败不中断执行，最终仍回传结果', async () => {
  const java = makeJava([{ taskId: 31, templateName: '诊断分析' }]);
  java.client.heartbeat = async () => { throw new Error('心跳临时失败'); };
  const { worker, cleanup } = makeWorker({
    java,
    heartbeatIntervalMs: 10,
    runtimeExecute: async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        content: '临床正文', route: 'sag-wiki/dsh', sessionId: 's31', audit: { failedChecks: [] },
      };
    },
  });
  try {
    await worker.runOnce();
    assert.equal(java.completed.length, 1);
    assert.equal(java.failed.length, 0);
  } finally {
    cleanup();
  }
});

test('输入为空或不支持的模板时标记失败，仍释放槽位', async () => {
  const empty = makeJava([{ taskId: 41, templateName: '诊断分析' }]);
  empty.client.input = async () => null;
  const workerEmpty = makeWorker({
    java: empty,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    await workerEmpty.worker.runOnce();
    assert.equal(empty.failed.length, 1);
    assert.match(empty.failed[0].errorMessage, /Java 未返回任务输入/);
    assert.equal(workerEmpty.worker.gate.busyCount, 0);
  } finally {
    workerEmpty.cleanup();
  }

  const unsupported = makeJava([{ taskId: 42, templateName: '诊断分析' }]);
  const originalInput = unsupported.client.input;
  unsupported.client.input = async (taskId) => {
    const response = await originalInput(taskId);
    response.request.templateName = '不存在的模板';
    return response;
  };
  const workerUnsupported = makeWorker({
    java: unsupported,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    await workerUnsupported.worker.runOnce();
    assert.equal(unsupported.failed.length, 1);
    assert.match(unsupported.failed[0].errorMessage, /不支持的 Prompt 模板/);
  } finally {
    workerUnsupported.cleanup();
  }
});

test('后台循环可启动/停止，status 可观测实例池与槽位', async () => {
  const java = makeJava([]);
  const { worker, cleanup } = makeWorker({
    java,
    pollIntervalMs: 20,
    runtimeExecute: async () => ({ content: 'x', audit: { failedChecks: [] } }),
  });
  try {
    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(worker.status().running, true);
    assert.equal(worker.status().pool.active[0], 'a1');
    await worker.stop();
    assert.equal(worker.status().running, false);
  } finally {
    cleanup();
  }
});

test('workerConfigFromEnv 解析租约/心跳/任务类型，createWorkerFromEnv 可构造', () => {
  const env = {
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    DSH_WORKER_API_KEY: 'test-key',
    BRIDGE_WORKER_ID: 'worker-test',
    BRIDGE_INSTANCES: JSON.stringify([
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: '/home/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: '/home/b1' },
    ]),
    SAG_WIKI_ROOT: 'D:/tmp/sag',
    SAG_PATIENT_KB_REL: 'kb',
    BRIDGE_WORKER_TASK_KINDS: 'diagnosis, treatment',
    BRIDGE_WORKER_LEASE_SECONDS: '60',
    BRIDGE_WORKER_HEARTBEAT_MS: '2000',
    BRIDGE_WORKER_TIMEOUT_SECONDS: '30',
    BRIDGE_WORKER_POLL_MS: '300',
    BRIDGE_RUN_ROOT: 'D:/tmp/runs',
    BRIDGE_ROUTE: 'sag-wiki/dsh',
  };
  const config = workerConfigFromEnv(env);
  assert.equal(config.executionMode, 'web');
  assert.equal(config.workerId, 'worker-test');
  assert.equal(config.leaseSeconds, 60);
  assert.equal(config.heartbeatIntervalMs, 2000);
  assert.equal(config.timeoutMs, 30_000);
  assert.equal(config.pollIntervalMs, 300);
  assert.deepEqual(config.supportedTaskKinds, ['diagnosis', 'treatment']);
  assert.equal(config.patientKbRoot.replaceAll('\\', '/').endsWith('/tmp/sag/kb'), true);

  const worker = createWorkerFromEnv(env, { logger: { info() {}, warn() {}, error() {} } });
  assert.equal(worker instanceof DshWorker, true);
  assert.throws(
    () => workerConfigFromEnv({ ...env, BRIDGE_WORKER_LEASE_SECONDS: 'abc' }),
    /必须为正数/,
  );
});

test('非 web 模式拒绝构造 worker', () => {
  assert.throws(() => new DshWorker({
    pool: makePool(),
    javaClient: makeJava([]).client,
    runtimeProvider: async () => ({}),
    patientRootResolver: () => '/kb/P1',
    workspaceRoot: '/tmp',
    executionMode: 'cli',
  }), /只能在 BRIDGE_EXECUTION_MODE=web/);
});

test('T0/T2/T3 开关启用：worker 装配切换控制器、健康监控与容量守卫', () => {
  const env = {
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    DSH_WORKER_API_KEY: 'test-key',
    BRIDGE_INSTANCES: JSON.stringify([
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: '/home/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: '/home/b1' },
    ]),
    BRIDGE_SWITCH_ENABLED: '1',
    DSH_HANDOFF_PROVIDER: 'local-ninfer',
    DSH_HANDOFF_MODEL: 'qwen4-35b-a3b',
    BRIDGE_SWITCH_TASK_THRESHOLD: '5',
  };
  const worker = createWorkerFromEnv(env, { logger: { info() {}, warn() {}, error() {} } });
  assert.equal(worker.controller instanceof Object, true);
  assert.equal(worker.controller.switchTaskThreshold, 5);
  assert.equal(worker.controller.provider, 'local-ninfer');
  assert.equal(worker.controller.model, 'qwen4-35b-a3b');
  assert.equal(worker.healthMonitor instanceof Object, true);
  assert.equal(worker.capacityGuard instanceof Object, true);
  assert.equal(worker.status().switch.pairs[0].active, 'a1');
  assert.throws(
    () => createWorkerFromEnv({ ...env, DSH_HANDOFF_PROVIDER: '' }, { logger: { info() {}, warn() {}, error() {} } }),
    /DSH_HANDOFF_PROVIDER/,
  );
});

test('T0-2/T0-5 drain：被 drain 的活跃实例不领取新任务，解除后恢复', async () => {
  const java = makeJava([{ taskId: 1, templateName: '诊断分析' }]);
  const controller = {
    draining: new Set(['a1']),
    isAccepting(id) { return !this.draining.has(id); },
  };
  const { worker, cleanup } = makeWorker({
    java,
    controller,
    runtimeExecute: async () => ({
      content: '临床正文', sessionId: 'sess-drain',
      audit: { checks: {}, toolCallCounts: {}, failedChecks: [] },
    }),
  });
  try {
    await worker.runOnce();
    assert.equal(java.claims.length, 0, 'drain 期间不向 Java 领取任务');
    controller.draining.clear();
    await worker.runOnce();
    assert.equal(java.claims.length, 1);
    assert.equal(java.claims[0].dshInstanceId, 'a1');
  } finally {
    cleanup();
  }
});

test('T0-5 角色路由：换角后只向新 active 领取，旧 active 不再领取', async () => {
  const java = makeJava([
    { taskId: 1, templateName: '诊断分析' },
    { taskId: 2, templateName: '诊断分析' },
  ]);
  const { worker, pool, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => ({
      content: '临床正文', sessionId: 'sess-role',
      audit: { checks: {}, toolCallCounts: {}, failedChecks: [] },
    }),
  });
  try {
    await worker.runOnce();
    pool.swapRoles('p1');
    await worker.runOnce();
    assert.deepEqual(java.claims.map((claim) => claim.dshInstanceId), ['a1', 'b1']);
    const status = worker.status();
    assert.deepEqual(status.pool.active, ['b1']);
    assert.deepEqual(status.gate.free, ['b1']);
    assert.equal(status.gate.capacity, 1);
  } finally {
    cleanup();
  }
});

test('T0-2 inFlightCount/waitForIdle：等待当前 turn 完成', async () => {
  let releaseTask;
  const gate = new Promise((resolve) => { releaseTask = resolve; });
  const java = makeJava([{ taskId: 1, templateName: '诊断分析' }]);
  const { worker, cleanup } = makeWorker({
    java,
    runtimeExecute: async () => {
      await gate;
      return {
        content: '临床正文', sessionId: 'sess-idle',
        audit: { checks: {}, toolCallCounts: {}, failedChecks: [] },
      };
    },
  });
  try {
    const started = await worker.runOnce({ waitForCompletion: false });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(worker.inFlightCount('a1'), 1);
    let waitResolved = false;
    const waiting = worker.waitForIdle('a1', { timeoutMs: 1000, pollMs: 5 })
      .then((value) => { waitResolved = true; return value; });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(waitResolved, false, 'turn 未完成时 waitForIdle 不返回');
    releaseTask();
    assert.equal(await waiting, true);
    assert.equal(worker.inFlightCount('a1'), 0);
    await Promise.allSettled(started);
  } finally {
    cleanup();
  }
});

test('P0-1 worker.runOnce 调用补位失败重试', async () => {
  let retried = 0;
  const controller = {
    retryPendingRefills: async () => { retried += 1; },
    isAccepting: () => true,
  };
  const java = makeJava([]);
  const { worker, cleanup } = makeWorker({
    java,
    controller,
    runtimeExecute: async () => ({}),
  });
  try {
    await worker.runOnce();
    assert.equal(retried, 1);
  } finally {
    cleanup();
  }
});

test('P0-1 createWorkerFromEnv 使用注入的 systemd 生命周期实例池与切换适配器', async () => {
  const savedPools = [];
  let standbyCall = null;
  const lifecycle = {
    currentInstances: () => [
      { id: 'a1', role: 'active', pairId: 'p1', url: 'http://127.0.0.1:3101/?token=a', home: '/home/a1' },
      { id: 'b1', role: 'standby', pairId: 'p1', url: 'http://127.0.0.1:3102/?token=b', home: '/home/b1' },
    ],
    processes: {
      stop: async () => ({ stopped: true }),
      isRunning: async () => true,
    },
    createStandby: async (pairId, previous) => {
      standbyCall = { pairId, previous };
      return null;
    },
    saveInstances: async (instances) => { savedPools.push(instances); },
  };
  const env = {
    BRIDGE_EXECUTION_MODE: 'web',
    BRIDGE_JAVA_BASE_URL: 'http://127.0.0.1:8081',
    DSH_WORKER_API_KEY: 'test-key',
    BRIDGE_SWITCH_ENABLED: '1',
    DSH_HANDOFF_PROVIDER: 'local-ninfer',
    DSH_HANDOFF_MODEL: 'qwen4-35b-a3b',
    BRIDGE_RUN_ROOT: '/tmp/runs',
  };
  const worker = createWorkerFromEnv(env, {
    lifecycle,
    logger: { info() {}, warn() {}, error() {} },
  });
  assert.deepEqual(worker.pool.activeInstances().map((instance) => instance.id), ['a1']);
  assert.equal(worker.controller.processes, lifecycle.processes);
  assert.equal(typeof worker.controller.createStandby, 'function');
  assert.equal(typeof worker.controller.onPoolChanged, 'function');
  await worker.controller.createStandby('p1', { id: 'a1' });
  assert.deepEqual(standbyCall, { pairId: 'p1', previous: { id: 'a1' } });
  await worker.controller.onPoolChanged(worker.pool.all());
  assert.equal(savedPools.length, 1);
  assert.deepEqual(savedPools[0].map((instance) => instance.id).sort(), ['a1', 'b1']);
});