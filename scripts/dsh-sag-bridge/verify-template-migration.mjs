/**
 * 模板批次迁移校验（T2）。
 *
 * 校验：
 * 1. 批次模板与 target-catalog.json 的 23 个目标完全一致（无缺失、无多余、无重复）；
 * 2. 批次中不得出现已排除的“病史语音识别校正”；
 * 3. 每个批次自身不重复。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_TEMPLATES } from './task-catalog.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const batchesFile = process.env.DSH_TEMPLATE_BATCHES
  || path.join(here, 'template-migration-batches.json');

export function verifyMigrationBatches() {
  const catalog = new Set(SUPPORTED_TEMPLATES);
  const parsed = JSON.parse(fs.readFileSync(batchesFile, 'utf8'));
  const errors = [];
  const seen = new Map();
  const batches = Array.isArray(parsed.batches) ? parsed.batches : [];

  for (const batch of batches) {
    const id = batch.id || 'unnamed';
    const names = Array.isArray(batch.templates) ? batch.templates : [];
    const local = new Set();
    for (const name of names) {
      if (local.has(name)) errors.push(`${id} 内重复模板: ${name}`);
      local.add(name);
      if (seen.has(name)) errors.push(`${name} 出现在多个批次: ${seen.get(name)} 与 ${id}`);
      seen.set(name, id);
      if (!catalog.has(name)) errors.push(`${id} 包含非目标模板: ${name}`);
    }
  }

  for (const name of catalog) {
    if (!seen.has(name)) errors.push(`目标模板未纳入批次: ${name}`);
  }
  if (seen.has('病史语音识别校正')) errors.push('已排除模板仍在批次中: 病史语音识别校正');

  return {
    ok: errors.length === 0,
    batchCount: batches.length,
    targetCount: catalog.size,
    batchTargetCount: seen.size,
    errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = verifyMigrationBatches();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
