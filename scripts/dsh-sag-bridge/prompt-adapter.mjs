/**
 * DSH PromptAdapter（Node 侧）。
 *
 * 这是业务 PromptComposition 与 DSH 运行时之间的边界：
 * - 输入：业务模板、证据包（或引用）、检索模式、任务上下文、业务历史；
 * - 输出：DSH 最终 user prompt（注入工具边界、技能要求、检索预算）；
 * - 不生成任何临床结论、诊断或审计报告，不读取患者原始文件。
 */

import {
  normalizeRetrievalMode,
} from './task-catalog.mjs';
import {
  ACCESS_POLICY,
  DIAGNOSIS_FINAL_PREFIX,
  DIAGNOSIS_POLICY,
  FOLDER_RULES,
  QA_FINAL,
  QA_POLICY,
  RECORD_FINAL,
  RECORD_GUARD,
  RECORD_POLICY,
  TREATMENT_FINAL_PREFIX,
  TREATMENT_POLICY,
  modeRuleFor,
} from './prompt-policies.mjs';

const MAX_TASK_CONTEXT_CHARS = 8000;
const MAX_HISTORY_ITEMS = 8;
const MAX_HISTORY_CHARS = 8000;
const configuredEvidenceMax = Number(process.env.BRIDGE_MAX_EVIDENCE_CHARS || 0);
const DEFAULT_MAX_EVIDENCE_CHARS = configuredEvidenceMax > 0 ? configuredEvidenceMax : 120000;

function normalizeTaskContext(task, taskContext) {
  const context = typeof taskContext === 'string' ? taskContext.trim() : '';
  if (!context) {
    if (task.inputClass === 'I1') {
      throw new Error('缺少任务上下文');
    }
    return '';
  }
  if (context.length > MAX_TASK_CONTEXT_CHARS) {
    throw new Error(`任务上下文超过 ${MAX_TASK_CONTEXT_CHARS} 字符`);
  }
  return context;
}

function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const entries = history
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter(Boolean);
  if (entries.length > MAX_HISTORY_ITEMS) {
    throw new Error(`任务历史不能超过 ${MAX_HISTORY_ITEMS} 条`);
  }
  const total = entries.reduce((sum, entry) => sum + entry.length, 0);
  if (total > MAX_HISTORY_CHARS) {
    throw new Error(`任务历史超过 ${MAX_HISTORY_CHARS} 字符`);
  }
  return entries;
}

function toDate(value, field) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`证据包 ${field} 不是合法时间: ${value}`);
  }
  return date;
}

function renderCoverage(coverage) {
  if (!Array.isArray(coverage) || coverage.length === 0) return '（无）';
  return coverage
    .map((entry) => `${entry.docType ?? entry.type ?? '未分类'}(${entry.itemCount ?? entry.count ?? 0})`)
    .join('、');
}

/**
 * 证据包内容作为“完整结果值”进入模型输入；只接受 availableAt/eventTime <= asOf 的条目。
 * 时间不符合时显式拒绝，而不是静默截断或丢弃。
 */
function renderEvidenceBlock(evidencePack, maxEvidenceChars = DEFAULT_MAX_EVIDENCE_CHARS) {
  if (!evidencePack) return '';
  if (typeof evidencePack !== 'object') {
    throw new Error('证据包格式不正确');
  }
  if (!evidencePack.packId && !evidencePack.id) {
    throw new Error('证据包缺少 packId');
  }
  if (!evidencePack.hash) {
    throw new Error('证据包缺少 hash');
  }
  const asOf = toDate(evidencePack.asOf, 'asOf');
  if (!asOf) throw new Error('证据包缺少 asOf');
  const items = Array.isArray(evidencePack.items) ? evidencePack.items : [];
  const totalContentChars = items.reduce((sum, item) => sum + String(item.content ?? '').length, 0);
  if (totalContentChars > maxEvidenceChars) {
    throw new Error(`证据包内容超过 ${maxEvidenceChars} 字符上限，请缩小 dataScope 或拆分任务`);
  }
  for (const item of items) {
    const availableAt = toDate(item.availableAt, 'availableAt');
    const eventTime = toDate(item.eventTime, 'eventTime');
    if (!availableAt || !eventTime) {
      throw new Error(`证据条目缺少时间: ${item.docId || 'unknown'}`);
    }
    if (availableAt.getTime() > asOf.getTime() || eventTime.getTime() > asOf.getTime()) {
      throw new Error(`证据包包含 asOf 之后的资料: ${item.docId || 'unknown'}`);
    }
  }
  const currentDiagnoses = Array.isArray(evidencePack.currentDiagnoses)
    ? evidencePack.currentDiagnoses.filter((name) => typeof name === 'string' && name.trim())
    : [];

  const lines = [];
  lines.push('【证据包引用】');
  lines.push(`- 证据包ID：${evidencePack.packId || evidencePack.id || '未提供'}`);
  lines.push(`- 证据包哈希：${evidencePack.hash || '未提供'}`);
  lines.push(`- 分析时点（asOf）：${asOf.toISOString()}`);
  if (evidencePack.dataScope) lines.push(`- 数据范围：${evidencePack.dataScope}`);
  lines.push(`- 覆盖清单：${renderCoverage(evidencePack.coverage)}`);
  lines.push('- 规则：只允许使用本证据包中 availableAt/eventTime 不晚于 asOf 的资料；不得引入 asOf 之后的资料。');
  lines.push('');
  lines.push('【证据包完整结果值（优先使用，患者检索只用于核对/缺口/冲突）】');
  if (items.length === 0) {
    lines.push('（证据包为空。若任务需要患者资料，请按本任务检索预算从 SAG 患者库补充检索，并遵守 asOf 时点限制。）');
  } else {
    items.forEach((item, index) => {
      lines.push(`--- 证据 ${index + 1} | 类型：${item.docType || '未分类'} | 来源：${item.sourceTable || ''}:${item.sourceId || ''} | 文档ID：${item.docId || ''} | 事件时间：${item.eventTime} | 可用时间：${item.availableAt} ---`);
      lines.push(String(item.content ?? ''));
    });
  }
  if (currentDiagnoses.length > 0) {
    lines.push('');
    lines.push('【任务时点当前诊断（医生已录入，输入诊断必须保留；类别不得随意改写）】');
    currentDiagnoses.forEach((name, index) => lines.push(`${index + 1}. ${name}`));
  }
  return `\n\n${lines.join('\n')}\n`;
}

function renderHistoryBlock(history) {
  const entries = normalizeHistory(history);
  if (entries.length === 0) return '';
  const lines = ['【任务历史（仅业务摘要）】'];
  entries.forEach((entry, index) => lines.push(`${index + 1}. ${entry}`));
  return `\n\n${lines.join('\n')}\n`;
}

function folderRuleFor(mode) {
  return mode === 'C' ? FOLDER_RULES.patientLimited : FOLDER_RULES.restrict;
}

function accessPolicy(patientRoot, mode) {
  return ACCESS_POLICY
    .split('PATIENT_ROOT').join(patientRoot)
    .split('FOLDER_RULE').join(folderRuleFor(mode));
}

/**
 * 构建 DSH 最终 user prompt。
 *
 * @param {{
 *   task: object,
 *   patientRoot: string,
 *   templateContent: string,
 *   taskContext?: string,
 *   retrievalMode?: string,
 *   evidencePack?: object|null,
 *   history?: string[],
 * }} input
 * @returns {string}
 */
export function buildDshPrompt(input) {
  const {
    task,
    patientRoot,
    templateContent,
    taskContext = '',
    retrievalMode,
    evidencePack = null,
    history = [],
    maxEvidenceChars = DEFAULT_MAX_EVIDENCE_CHARS,
  } = input || {};
  if (!task) throw new Error('未识别的 DSH 任务');
  if (!patientRoot) throw new Error('缺少患者根目录');
  if (!templateContent || !String(templateContent).trim()) throw new Error('缺少模板正文');

  const mode = normalizeRetrievalMode(retrievalMode ?? task.retrievalMode ?? 'B');
  const access = accessPolicy(patientRoot, mode);
  const template = String(templateContent).trim();
  const context = normalizeTaskContext(task, taskContext);
  const contextBlock = context ? `\n\n【当前任务上下文】\n${context}\n` : '';
  const evidenceBlock = renderEvidenceBlock(evidencePack, maxEvidenceChars);
  const historyBlock = renderHistoryBlock(history);
  const hasEvidenceValues = Boolean(evidencePack
    && Array.isArray(evidencePack.items)
    && evidencePack.items.length > 0);
  const requiredPatientMin = hasEvidenceValues
    ? task.required?.patient
    : Math.max(1, task.required?.patient ?? 1);
  const modeRule = modeRuleFor(task.taskKind, mode, requiredPatientMin);

  if (task.taskKind === 'diagnosis') {
    return `${access}你正在完成当前病例的《诊断分析》。\n\n${DIAGNOSIS_POLICY.replace('MODE_RULE', modeRule)}${template}${evidenceBlock}${contextBlock}${historyBlock}\n${DIAGNOSIS_FINAL_PREFIX}${mode}模式；患者资料必须遵守 asOf 时点；\n`;
  }
  if (task.taskKind === 'treatment') {
    return `${access}你正在完成当前病例的《诊疗计划分析》。\n\n${TREATMENT_POLICY.replace('MODE_RULE', modeRule)}${template}${evidenceBlock}${contextBlock}${historyBlock}\n${TREATMENT_FINAL_PREFIX}${mode}模式；患者资料必须遵守 asOf 时点；\n`;
  }
  if (task.taskKind === 'record') {
    const contextLabel = task.context || '请完成当前病例的本次文书。';
    return `${access}${contextLabel}\n\n${RECORD_POLICY.replace('MODE_RULE', modeRule)}${RECORD_GUARD}${template}${evidenceBlock}${contextBlock}${historyBlock}\n${RECORD_FINAL}\n`;
  }
  if (task.taskKind === 'qa') {
    return `${access}${QA_POLICY.replace('MODE_RULE', modeRule)}${template}${evidenceBlock}${contextBlock}${historyBlock}\n${QA_FINAL}\n`;
  }
  throw new Error(`未知任务类型: ${task.taskKind}`);
}
