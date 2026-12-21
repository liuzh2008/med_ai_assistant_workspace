import test from 'node:test';
import assert from 'node:assert/strict';

import { DshSessionRuntime } from '../session-runtime.mjs';

class FakeFollow {
  constructor() {
    this.events = [];
    this.listeners = new Set();
    this.error = undefined;
    this.closed = false;
  }

  push(event) {
    this.events.push(event);
    for (const listener of [...this.listeners]) listener();
  }

  onEvent(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  close() {
    this.closed = true;
  }
}

function fakeClient({ promptEvents = [], promptError = null, hold = false, pageEvents = null, pageError = null, followError = null } = {}) {
  const follow = new FakeFollow();
  const calls = [];
  let createArgs;
  const client = {
    follow,
    calls,
    get createArgs() { return createArgs; },
    get cancelled() { return calls.some(([name]) => name === 'cancel'); },
    async createSession(args) {
      calls.push(['create']);
      createArgs = args;
      return { sessionId: 's1' };
    },
    async openFollow(sessionId) {
      calls.push(['follow', sessionId]);
      if (followError) throw followError;
      return follow;
    },
    async prompt({ sessionId }) {
      calls.push(['prompt', sessionId]);
      if (promptError) throw promptError;
      if (!hold) {
        for (const event of promptEvents) follow.push(event);
      }
    },
    async cancel(sessionId) {
      calls.push(['cancel', sessionId]);
    },
  };
  if (pageEvents !== null || pageError !== null) {
    client.page = async ({ throughSeq }) => {
      calls.push(['page', throughSeq]);
      if (pageError) throw pageError;
      return {
        records: pageEvents.map((event) => ({ type: 'event', event })),
        hasMore: false,
      };
    };
  }
  return client;
}

const patientRoot = '/srv/sag-wiki/instances/patient/kb/P1';
const allowed = ['patient'];
const required = {
  patient: 1, patientMax: 1, habits: 0, habitsMax: 0, guidelines: 0, guidelinesMax: 0, patientFoldersMax: 0,
};

function protocolEvents(finalText = '最终正文') {
  return [
    { type: 'tool/call', seq: 1, time: 1, data: { callId: 'c1', name: 'skill', arguments: JSON.stringify({ name: 'sag-wiki-retrieval' }) } },
    { type: 'tool/call', seq: 2, time: 2, data: { callId: 'c2', name: 'mcp__sag-patient__search', arguments: JSON.stringify({ mode: 'fast', paths: [patientRoot] }) } },
    { type: 'assistant/message', seq: 3, time: 3, data: { message: { content: [{ type: 'text', text: finalText }] } } },
    { type: 'turn/end', seq: 4, time: 4, data: { reason: { kind: 'completed' } } },
  ];
}

test('执行顺序 create → follow → prompt，返回正文、sessionId 与审计', async () => {
  const client = fakeClient({ promptEvents: protocolEvents() });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 1000 });
  const result = await runtime.execute({
    prompt: '业务 prompt', cwd: '/work/t1', allowed, required, patientRoot,
  });
  assert.deepEqual(client.calls.map(([name]) => name), ['create', 'follow', 'prompt']);
  assert.equal(client.createArgs.cwd, '/work/t1');
  assert.equal('sessionId' in client.createArgs, false);
  assert.equal(result.sessionId, 's1');
  assert.equal(result.content, '最终正文');
  assert.equal(result.route, 'sag-wiki/dsh');
  assert.equal(result.audit.failedChecks.length, 0);
  assert.equal(result.audit.toolCallCounts['mcp__sag-patient__search'], 1);
  assert.equal(result.turnEndReason, 'completed');
  assert.equal(result.audit.source, 'follow');
  assert.equal(client.follow.closed, true);
});

test('session/page 持久化事件可用时优先用于审计，正文仍来自 follow', async () => {
  const pageEvents = protocolEvents('page 正文');
  const client = fakeClient({ promptEvents: protocolEvents('follow 正文'), pageEvents });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 1000 });
  const result = await runtime.execute({
    prompt: 'p', allowed, required, patientRoot,
  });
  assert.equal(result.content, 'follow 正文');
  assert.equal(result.audit.source, 'page');
  assert.equal(result.audit.eventCount, pageEvents.length);
  assert.equal(client.calls.some(([name]) => name === 'page'), true);
});

test('page 不可用时审计回退到 follow', async () => {
  const client = fakeClient({
    promptEvents: protocolEvents('正文'), pageError: new Error('page down'),
  });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 1000 });
  const result = await runtime.execute({
    prompt: 'p', allowed, required, patientRoot,
  });
  assert.equal(result.audit.source, 'follow');
});

test('超时调用 session/cancel，错误携带 sessionId 与审计', async () => {
  const client = fakeClient({
    promptEvents: [{ type: 'assistant/message', time: 1, data: { message: { content: '未完成' } } }],
  });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 20 });
  await assert.rejects(runtime.execute({
    prompt: 'p', allowed, required, patientRoot,
  }), (error) => {
    assert.match(error.message, /超时/);
    assert.equal(error.sessionId, 's1');
    assert.ok(error.audit);
    return true;
  });
  assert.equal(client.cancelled, true);
  assert.equal(client.follow.closed, true);
});

test('prompt 失败调用 cancel 并释放', async () => {
  const client = fakeClient({ promptError: new Error('prompt boom') });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 1000 });
  await assert.rejects(runtime.execute({
    prompt: 'p', allowed, required, patientRoot,
  }), /session\/prompt 失败: prompt boom/);
  assert.equal(client.cancelled, true);
});

test('中止信号取消运行中的 session', async () => {
  const client = fakeClient({ hold: true });
  const runtime = new DshSessionRuntime({ client, timeoutMs: 1000 });
  const controller = new AbortController();
  const promise = runtime.execute({
    prompt: 'p', allowed, required, patientRoot, signal: controller.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await assert.rejects(promise, /等待失败: DSH session 已取消/);
  assert.equal(client.cancelled, true);
});

test('非 completed 回合与空正文明确失败', async () => {
  const failedClient = fakeClient({
    promptEvents: [{ type: 'turn/end', data: { reason: { kind: 'error', error: { message: '模型错误' } } } }],
  });
  await assert.rejects(new DshSessionRuntime({ client: failedClient }).execute({
    prompt: 'p', allowed, required, patientRoot,
  }), /回合未正常完成: error/);

  const emptyClient = fakeClient({
    promptEvents: [{ type: 'turn/end', data: { reason: { kind: 'completed' } } }],
  });
  await assert.rejects(new DshSessionRuntime({ client: emptyClient }).execute({
    prompt: 'p', allowed, required, patientRoot,
  }), /最终回复为空/);
});

test('session/follow 打开失败时错误仍携带 sessionId，便于 Java 记录', async () => {
  const client = fakeClient({ followError: new Error('follow down') });
  await assert.rejects(new DshSessionRuntime({ client }).execute({
    prompt: 'p', allowed, required, patientRoot,
  }), (error) => {
    assert.match(error.message, /打开 session\/follow 失败/);
    assert.equal(error.sessionId, 's1');
    return true;
  });
});

test('缺少 prompt/患者根目录直接拒绝', async () => {
  const runtime = new DshSessionRuntime({ client: fakeClient() });
  await assert.rejects(runtime.execute({ prompt: '', allowed, required, patientRoot }), /缺少 DSH prompt/);
  await assert.rejects(runtime.execute({ prompt: 'p', allowed, required, patientRoot: '' }), /缺少患者根目录/);
});
