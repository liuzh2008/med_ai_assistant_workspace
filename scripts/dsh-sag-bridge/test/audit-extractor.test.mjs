import test from 'node:test';
import assert from 'node:assert/strict';

import { extractAudit, toolDurationsOf, turnDurationOf } from '../audit-extractor.mjs';

function call(seq, name, args, time = seq * 10) {
  return { type: 'tool/call', seq, time, data: { callId: `c${seq}`, name, arguments: JSON.stringify(args) } };
}

function result(seq, callId, text, time = seq * 10) {
  return {
    type: 'tool/result', seq, time,
    data: { message: { toolCallId: callId, content: [{ type: 'text', text }], isError: false } },
  };
}

const patientRoot = '/srv/sag-wiki/instances/patient/kb/P1';
const required = {
  patient: 1, patientMax: 1, habits: 1, habitsMax: 1, guidelines: 0, guidelinesMax: 0, patientFoldersMax: 0,
};

test('提取工具/检索/耗时审计，只保留元数据不保留结果正文', () => {
  const events = [
    { type: 'turn/start', seq: 1, time: 100, data: { turn: 1 } },
    call(2, 'skill', { name: 'sag-wiki-retrieval' }, 110),
    call(3, 'mcp__sag-patient__search', { mode: 'fast', paths: [patientRoot] }, 120),
    call(4, 'mcp__sag-habits__search', { mode: 'fast' }, 130),
    result(5, 'c3', '患者检索结果 SECRET-RESULT', 180),
    result(6, 'c4', '习惯检索结果 SECRET-RESULT', 200),
    { type: 'turn/end', seq: 7, time: 400, data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const audit = extractAudit({ events, patientRoot, allowed: ['patient', 'habits'], required, durationMs: 500, sessionId: 's1' });
  assert.deepEqual(audit.failedChecks, []);
  assert.equal(audit.sessionId, 's1');
  assert.equal(audit.durationMs, 500);
  assert.equal(audit.turnDurationMs, 300);
  assert.equal(audit.toolCallCounts.skill, 1);
  assert.equal(audit.toolCallCounts['mcp__sag-patient__search'], 1);
  assert.equal(audit.toolDurations.find((d) => d.name === 'mcp__sag-patient__search').durationMs, 60);
  assert.equal(JSON.stringify(audit).includes('SECRET-RESULT'), false);
  assert.equal(JSON.stringify(audit).includes(patientRoot), false);
});

test('缺少技能或检索超预算时 failedChecks 列出检查项', () => {
  const events = [
    call(1, 'mcp__sag-habits__search', { mode: 'slow' }, 10),
    call(2, 'mcp__sag-patient__search', { mode: 'fast', paths: ['/etc/passwd'] }, 20),
    call(3, 'shell', { cmd: 'x' }, 30),
  ];
  const audit = extractAudit({ events, patientRoot, allowed: ['habits'], required });
  for (const key of ['skillLoaded', 'patientAllScoped', 'habitsAllModeFast', 'noDisallowedTools']) {
    assert.equal(audit.failedChecks.includes(key), true, key);
  }
});

test('工具耗时只配对 callId，孤立结果被忽略；没有回合时耗时为空', () => {
  assert.deepEqual(toolDurationsOf([result(1, 'unknown', 'x')]), []);
  assert.equal(turnDurationOf([{ type: 'turn/start', time: 1 }]), null);
  assert.equal(turnDurationOf([]), null);
  const events = [
    call(1, 'skill', { name: 'sag-wiki-retrieval' }, 5),
    result(2, 'c1', 'x', 9),
  ];
  assert.equal(toolDurationsOf(events)[0].durationMs, 4);
});
