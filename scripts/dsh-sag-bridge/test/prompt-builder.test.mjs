import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPrompt,
  resolveTask,
  SUPPORTED_TEMPLATES,
} from '../prompt-builder.mjs';

const root = '/srv/sag-wiki/instances/patient/kb/CASE_X';
const template = '### 模板\n要求：输出规定结构。';

test('supported templates are exactly the 24 T0 targets', () => {
  assert.equal(SUPPORTED_TEMPLATES.length, 24);
  for (const name of [
    '诊断分析', '诊疗计划表', '首次病程记录', '上级医师查房记录', '术前讨论记录', '术前小结',
    '入院记录', '出院证明书', '术前访视记录', '现病史', '病史语音识别校正', '病程记录',
    '请会诊记录', '上级医师查房记录(总结)', '转科记录', '四级手术术前多学科讨论记录',
    '多学科讨论记录', '入院医患沟通记录', '出院沟通记录', '手术或操作沟通记录',
    '会诊意见', '入院记录总结', '病情小结', '入院记录总结(自动)',
  ]) {
    assert.ok(SUPPORTED_TEMPLATES.includes(name), `${name} missing from target catalog`);
  }
});

test('excludes five direct templates and seven deferred variants', () => {
  const excluded = [
    '入院记录完善', '手术记录完善', '病历记录完善', '语音识别内容完善', '诊疗计划生成病程记录',
    '诊断分析(自动)', '鉴别诊断分析', '鉴别诊断分析(自动)', '诊疗计划补充',
    '诊疗计划补充(自动)', '诊疗计划整理', '术后治疗方案',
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
    docSlug: 'history-voice-correction',
    templateName: '病史语音识别校正',
  });
  assert.equal(task.inputClass, 'I1');
  assert.throws(() => buildPrompt(task, root, template), /缺少任务上下文/);
  const context = '原始语音：胸闷三天，无胸痛';
  const prompt = buildPrompt(task, root, template, context);
  assert.match(prompt, /【当前任务上下文】\n原始语音：胸闷三天，无胸痛/);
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
