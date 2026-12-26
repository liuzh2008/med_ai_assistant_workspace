/**
 * DSH 目标目录与检索预算。
 *
 * 目录是单事实来源：target-catalog.json；Java DshSagTemplateCatalog 与其逐项一致。
 * A/B/C 预算来自分册 02 已确认口径；默认 B。
 */

import fs from 'node:fs';

const CATALOG = JSON.parse(fs.readFileSync(new URL('./target-catalog.json', import.meta.url), 'utf8'));

export const TARGET_CATALOG = CATALOG;
export const SUPPORTED_TEMPLATES = CATALOG.targets.map((t) => t.templateName);

export const MODE_BUDGETS = {
  A: { patientMin: 1, patientMax: 1, knowledgeMin: 1, knowledgeMax: 1, patientFoldersMax: 0 },
  B: { patientMin: 0, patientMax: 1, knowledgeMin: 1, knowledgeMax: 1, patientFoldersMax: 0 },
  C: { patientMin: 1, patientMax: 6, knowledgeMin: 1, knowledgeMax: 3, patientFoldersMax: 3 },
};

export function normalizeRetrievalMode(value, fallback = 'B') {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  const mode = String(value).trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(MODE_BUDGETS, mode)) {
    throw new Error(`非法检索模式: ${value}（只允许 A/B/C）`);
  }
  return mode;
}

function allowedFor(taskKind) {
  if (taskKind === 'diagnosis') return ['patient', 'habits'];
  if (taskKind === 'treatment') return ['patient', 'guidelines'];
  if (taskKind === 'qa') return ['patient'];
  return ['patient'];
}

/**
 * 为审计提供上下限（同一对象）：patient/habits/guidelines 为下限，
 * patientMax/habitsMax/guidelinesMax/patientFoldersMax 为上限。
 */
function requiredFor(taskKind, mode) {
  const budget = MODE_BUDGETS[mode];
  if (taskKind === 'diagnosis') {
    return {
      patient: budget.patientMin,
      patientMax: budget.patientMax,
      habits: budget.knowledgeMin,
      habitsMax: budget.knowledgeMax,
      guidelines: 0,
      guidelinesMax: 0,
      patientFoldersMax: budget.patientFoldersMax,
    };
  }
  if (taskKind === 'treatment') {
    return {
      patient: budget.patientMin,
      patientMax: budget.patientMax,
      habits: 0,
      habitsMax: 0,
      guidelines: budget.knowledgeMin,
      guidelinesMax: budget.knowledgeMax,
      patientFoldersMax: budget.patientFoldersMax,
    };
  }
  if (taskKind === 'qa') {
    return {
      patient: 1,
      patientMax: budget.patientMax,
      habits: 0,
      habitsMax: 0,
      guidelines: 0,
      guidelinesMax: 0,
      patientFoldersMax: budget.patientFoldersMax,
    };
  }
  return {
    patient: 1,
    patientMax: budget.patientMax,
    habits: 0,
    habitsMax: 0,
    guidelines: 0,
    guidelinesMax: 0,
    patientFoldersMax: budget.patientFoldersMax,
  };
}

/**
 * 解析请求中的任务。返回 null 表示不支持或参数不一致；非法检索模式抛出异常。
 */
export function resolveTask({ taskKind, docSlug, templateName, retrievalMode }) {
  if (!templateName || typeof templateName !== 'string') return null;
  if (taskKind === 'qa') {
    if (templateName !== 'AI问答') return null;
    const mode = normalizeRetrievalMode(retrievalMode);
    return {
      taskKind: 'qa',
      docSlug: null,
      templateName,
      inputClass: 'I1',
      context: '请完成当前病例的已确认 QA 目标。',
      allowed: allowedFor('qa'),
      required: requiredFor('qa', mode),
      retrievalMode: mode,
    };
  }
  const target = CATALOG.targets.find((item) => item.templateName === templateName);
  if (!target || target.taskKind !== taskKind) return null;
  if (target.taskKind === 'record') {
    if (docSlug !== target.docSlug) return null;
  } else if (docSlug) {
    return null;
  }
  const mode = normalizeRetrievalMode(retrievalMode);
  return {
    taskKind: target.taskKind,
    docSlug: target.docSlug,
    templateName: target.templateName,
    inputClass: target.inputClass,
    context: target.context,
    allowed: allowedFor(target.taskKind),
    required: requiredFor(target.taskKind, mode),
    retrievalMode: mode,
  };
}

/**
 * 没有可用证据包时，患者检索至少 1 次的硬下限。
 *
 * B 模式允许 0 次患者检索的前提是“证据包已提供完整结果值”；
 * 如果证据包为空/未提供，不能沿用 B 的 0 次下限，否则模型可能在无患者资料时直接下诊断。
 */
export function withEvidenceRequirement(task, evidencePack) {
  if (!task || !task.required) return task;
  const hasValues = Boolean(evidencePack
    && Array.isArray(evidencePack.items)
    && evidencePack.items.length > 0);
  if (hasValues) return task;
  if ((task.required.patient ?? 0) >= 1) return task;
  return {
    ...task,
    required: { ...task.required, patient: 1 },
  };
}
