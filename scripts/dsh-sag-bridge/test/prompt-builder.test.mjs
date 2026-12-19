import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPrompt,
  resolveTask,
  SUPPORTED_TEMPLATES,
} from '../prompt-builder.mjs';

const root = '/srv/sag-wiki/instances/patient/kb/CASE_X';
const template = '### 模板\n要求：输出规定结构。';

test('supported templates are exactly the six verified ones', () => {
  assert.deepEqual(SUPPORTED_TEMPLATES, [
    '诊断分析', '诊疗计划表',
    '首次病程记录', '上级医师查房记录', '术前讨论记录', '术前小结',
  ]);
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
