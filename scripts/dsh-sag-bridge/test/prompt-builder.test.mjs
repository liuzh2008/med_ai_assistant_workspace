import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPrompt,
  resolveTask,
  SUPPORTED_TEMPLATES,
  TARGET_CATALOG,
} from '../prompt-builder.mjs';
import { withEvidenceRequirement } from '../task-catalog.mjs';
import { buildDshPrompt } from '../prompt-adapter.mjs';

const root = '/srv/sag-wiki/instances/patient/kb/CASE_X';
const template = '### 模板\n要求：输出规定结构。';

test('supported templates are exactly the 23 T0 targets', () => {
  assert.equal(SUPPORTED_TEMPLATES.length, 23);
  assert.equal(TARGET_CATALOG.targets.length, 23);
  for (const name of [
    '诊断分析', '诊疗计划表', '首次病程记录', '上级医师查房记录', '术前讨论记录', '术前小结',
    '入院记录', '出院证明书', '术前访视记录', '现病史', '病程记录',
    '请会诊记录', '上级医师查房记录(总结)', '转科记录', '四级手术术前多学科讨论记录',
    '多学科讨论记录', '入院医患沟通记录', '出院沟通记录', '手术或操作沟通记录',
    '会诊意见', '入院记录总结', '病情小结', '入院记录总结(自动)',
  ]) {
    assert.ok(SUPPORTED_TEMPLATES.includes(name), `${name} missing from target catalog`);
  }
  assert.equal(SUPPORTED_TEMPLATES.includes('病史语音识别校正'), false);
});

test('excludes five direct templates, seven deferred variants and voice correction', () => {
  const excluded = [
    '入院记录完善', '手术记录完善', '病历记录完善', '语音识别内容完善', '诊疗计划生成病程记录',
    '诊断分析(自动)', '鉴别诊断分析', '鉴别诊断分析(自动)', '诊疗计划补充',
    '诊疗计划补充(自动)', '诊疗计划整理', '术后治疗方案', '病史语音识别校正',
  ];
  for (const name of excluded) {
    assert.equal(SUPPORTED_TEMPLATES.includes(name), false, `${name} must not be a target`);
  }
});

test('resolves supported tasks and rejects unknown combinations', () => {
  assert.equal(resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' }).taskKind, 'diagnosis');
  assert.equal(resolveTask({ taskKind: 'record', docSlug: 'ward-round', templateName: '上级医师查房记录' }).docSlug, 'ward-round');
  assert.equal(resolveTask({ taskKind: 'record', docSlug: 'ward-round', templateName: '术前小结' }), null);
  assert.equal(resolveTask({ taskKind: 'treatment', docSlug: null, templateName: '诊断分析' }), null);
  assert.equal(resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '自动分析' }), null);
  assert.equal(resolveTask({ taskKind: 'record', docSlug: 'history-voice-correction', templateName: '病史语音识别校正' }), null);
});

test('all 23 targets can be resolved and build a prompt', () => {
  for (const target of TARGET_CATALOG.targets) {
    const task = resolveTask({
      taskKind: target.taskKind,
      docSlug: target.docSlug,
      templateName: target.templateName,
      retrievalMode: 'B',
    });
    assert.ok(task, `${target.templateName} should resolve`);
    const prompt = buildPrompt(task, root, template, target.inputClass === 'I1' ? '任务上下文' : '');
    assert.ok(prompt.includes('患者资料根目录为'), `${target.templateName} prompt should include patient root`);
  }
});

test('diagnosis prompt includes patient root, template, and SAG-only rules', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const prompt = buildPrompt(task, root, template);
  assert.match(prompt, /患者资料根目录为：\n   \/srv\/sag-wiki\/instances\/patient\/kb\/CASE_X/);
  assert.match(prompt, /mode 必须为 "fast"/);
  assert.match(prompt, /诊断分析模板/);
  assert.match(prompt, /要求：输出规定结构/);
  assert.doesNotMatch(prompt, /测试病例/);
});

test('record prompts include the correct document context and guardrails', () => {
  const task = resolveTask({ taskKind: 'record', docSlug: 'preop-summary', templateName: '术前小结' });
  const prompt = buildPrompt(task, root, template);
  assert.match(prompt, /请撰写术前小结/);
  assert.match(prompt, /资料未提供，待补充/);
  assert.match(prompt, /不得根据模板中的“局麻”/);
});

test('rejects missing template content', () => {
  const task = resolveTask({ taskKind: 'treatment', docSlug: null, templateName: '诊疗计划表' });
  assert.throws(() => buildPrompt(task, root, '   '), /缺少模板正文/);
});

test('I1 target requires context and includes only the supplied context', () => {
  const task = resolveTask({
    taskKind: 'record',
    docSlug: 'consultation-request',
    templateName: '请会诊记录',
  });
  assert.equal(task.inputClass, 'I1');
  assert.throws(() => buildPrompt(task, root, template), /缺少任务上下文/);
  const context = '会诊目的：协助明确胸闷原因';
  const prompt = buildPrompt(task, root, template, context);
  assert.match(prompt, /【当前任务上下文】\n会诊目的：协助明确胸闷原因/);
  assert.doesNotMatch(prompt, /完整患者资料/);
});

test('I1 context over 8000 chars is rejected', () => {
  const task = resolveTask({
    taskKind: 'record',
    docSlug: 'consultation-request',
    templateName: '请会诊记录',
  });
  assert.throws(() => buildPrompt(task, root, template, 'x'.repeat(8001)), /任务上下文超过/);
});

test('A/B/C retrieval modes set budgets and prompt rules', () => {
  const a = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析', retrievalMode: 'A' });
  const b = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析', retrievalMode: 'B' });
  const c = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析', retrievalMode: 'C' });

  assert.deepEqual(
    { patient: a.required.patient, patientMax: a.required.patientMax, habits: a.required.habits },
    { patient: 1, patientMax: 1, habits: 1 },
  );
  assert.equal(b.required.patient, 0);
  assert.equal(b.required.patientMax, 1);
  assert.equal(c.required.patient, 1);
  assert.equal(c.required.patientMax, 6);
  assert.equal(c.required.habitsMax, 3);
  assert.equal(c.required.patientFoldersMax, 3);

  const promptA = buildPrompt(a, root, template);
  assert.match(promptA, /A模式/);
  assert.match(promptA, /患者 search 至少1次且最多1次/);
  assert.match(promptA, /不允许调用任何 folders 工具/);

  const promptB = buildPrompt(b, root, template);
  assert.match(promptB, /B模式/);
  assert.match(promptB, /患者 search 至少1次且最多1次/);
  assert.match(promptB, /不允许调用任何 folders 工具/);

  const promptC = buildPrompt(c, root, template);
  assert.match(promptC, /C模式/);
  assert.match(promptC, /最多6次/);
  assert.match(promptC, /最多3次/);
  assert.match(promptC, /可按需调用 mcp__sag-patient__folders/);
});

test('invalid retrieval mode is rejected', () => {
  assert.throws(
    () => resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析', retrievalMode: 'X' }),
    /非法检索模式/,
  );
});

test('evidence pack values and reference are injected without future data', () => {
  const asOf = '2026-03-02T00:00:00.000Z';
  const evidencePack = {
    packId: 'EP-TEST',
    hash: 'HASH-TEST',
    asOf,
    dataScope: 'diagnosis-baseline',
    coverage: [{ docType: '检验报告', itemCount: 1 }],
    currentDiagnoses: ['高血压病'],
    items: [{
      docId: 'LABRESULTS:lab-1',
      sourceTable: 'LABRESULTS',
      sourceId: 'lab-1',
      docType: '检验报告',
      content: '肌酐 100 μmol/L',
      eventTime: '2026-03-01T10:00:00.000Z',
      availableAt: '2026-03-01T11:00:00.000Z',
    }],
  };
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const prompt = buildPrompt(task, root, template, '', { evidencePack, history: ['上次摘要'] });

  assert.match(prompt, /EP-TEST/);
  assert.match(prompt, /HASH-TEST/);
  assert.match(prompt, /肌酐 100 μmol\/L/);
  assert.match(prompt, /高血压病/);
  assert.match(prompt, /患者 search 可为0次/);
  assert.match(prompt, /【任务历史（仅业务摘要）】/);
  assert.match(prompt, /上次摘要/);

  const future = { ...evidencePack, items: [{ ...evidencePack.items[0], availableAt: '2026-03-03T00:00:00.000Z' }] };
  assert.throws(() => buildPrompt(task, root, template, '', { evidencePack: future }), /asOf 之后/);
});

test('prompt adapter injects tool boundaries and contains no model parameters or audit appendix', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const prompt = buildDshPrompt({ task, patientRoot: root, templateContent: template, retrievalMode: 'B' });

  assert.match(prompt, /只允许使用 skill 工具和本任务授权的 mcp__sag-\* 工具/);
  assert.doesNotMatch(prompt, /maxTokens/i);
  assert.doesNotMatch(prompt, /审计附录/);
  assert.doesNotMatch(prompt, /session/i);
  assert.doesNotMatch(prompt, /## 附：院内诊断习惯检索与采用审计/);
});

test('without evidence values, B mode cannot keep a zero patient-search minimum', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析', retrievalMode: 'B' });
  const withoutEvidence = withEvidenceRequirement(task, null);
  assert.equal(withoutEvidence.required.patient, 1);
  const prompt = buildDshPrompt({
    task: withoutEvidence,
    patientRoot: root,
    templateContent: template,
    retrievalMode: 'B',
  });
  assert.match(prompt, /患者 search 至少1次且最多1次/);

  const withEvidence = withEvidenceRequirement(task, {
    items: [{ docId: 'LAB:1', content: '肌酐 100' }],
  });
  assert.equal(withEvidence.required.patient, 0);
});

test('patient root containing replacement metacharacters is inserted literally', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const specialRoot = '/srv/sag-wiki/instances/patient/kb/CASE_$&_X';
  const prompt = buildPrompt(task, specialRoot, template);
  assert.ok(prompt.includes(specialRoot));
});

test('evidence pack without version reference is rejected', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const pack = {
    asOf: '2026-03-02T00:00:00.000Z',
    items: [],
  };
  assert.throws(() => buildPrompt(task, root, template, '', { evidencePack: pack }), /缺少 packId/);
});

test('oversized evidence content fails explicitly instead of overflowing context', () => {
  const task = resolveTask({ taskKind: 'diagnosis', docSlug: null, templateName: '诊断分析' });
  const pack = {
    packId: 'EP-BIG',
    hash: 'HASH-BIG',
    asOf: '2026-03-02T00:00:00.000Z',
    items: [{
      docId: 'LAB:1',
      sourceTable: 'LABRESULTS',
      sourceId: '1',
      docType: '检验报告',
      content: 'x'.repeat(100),
      eventTime: '2026-03-01T10:00:00.000Z',
      availableAt: '2026-03-01T11:00:00.000Z',
    }],
  };
  assert.throws(
    () => buildPrompt(task, root, template, '', { evidencePack: pack, maxEvidenceChars: 10 }),
    /证据包内容超过 10 字符上限/,
  );
});
