/**
 * 兼容入口：保留旧调用方使用的 buildPrompt/resolveTask 导出。
 *
 * 目录与检索预算在 task-catalog.mjs；DSH 工具边界与最终提示封装在
 * prompt-adapter.mjs。新代码请直接使用 PromptAdapter。
 */

import { buildDshPrompt } from './prompt-adapter.mjs';
import {
  SUPPORTED_TEMPLATES,
  TARGET_CATALOG,
  resolveTask,
} from './task-catalog.mjs';

export { SUPPORTED_TEMPLATES, TARGET_CATALOG, resolveTask };

/**
 * 构造 DSH 任务提示（兼容旧签名）。
 *
 * @param {object} task resolveTask 的结果
 * @param {string} patientRoot 患者资料根目录
 * @param {string} templateContent 生产模板正文
 * @param {string} taskContext I1 最小任务上下文
 * @param {{retrievalMode?: string, evidencePack?: object|null, history?: string[], maxEvidenceChars?: number}} options
 */
export function buildPrompt(task, patientRoot, templateContent, taskContext = '', options = {}) {
  return buildDshPrompt({
    task,
    patientRoot,
    templateContent,
    taskContext,
    retrievalMode: options.retrievalMode ?? task?.retrievalMode,
    evidencePack: options.evidencePack ?? null,
    history: options.history ?? [],
    maxEvidenceChars: options.maxEvidenceChars,
  });
}
