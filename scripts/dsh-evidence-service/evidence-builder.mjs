/**
 * 独立证据服务：从 SAG 患者 KB 文件构建不可变证据包（T3）。
 *
 * 只读取 Markdown frontmatter 与正文；不访问数据库、不调用模型、不生成临床结论。
 * 时间过滤保守：event_time/available_at 任一晚于 asOf 或两者都缺失的文档不进入证据包。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const EVIDENCE_VERSION = 'evidence-pack/v1';

export const DIAGNOSIS_DATA_SCOPE = 'diagnosis-baseline';
export const FULL_DATA_SCOPE = 'all-patient-records';
const DIAGNOSIS_SOURCES = new Set([
  'LABRESULTS',
  'EXAMINATIONRESULTS',
  'DIAGNOSIS',
  'MEDICAL_RECORDS',
]);

function sha256(text) {
  return crypto.createHash('sha256').update(text ?? '', 'utf8').digest('hex');
}

function unquote(value) {
  const trimmed = String(value ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return trimmed;
}

export function parseFrontmatter(markdown) {
  const text = String(markdown ?? '');
  if (!text.startsWith('---')) return { meta: {}, body: text };
  const lines = text.split(/\r?\n/);
  if (lines[0].trim() !== '---') return { meta: {}, body: text };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) return { meta: {}, body: text };
  const meta = {};
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    meta[line.slice(0, idx).trim()] = unquote(line.slice(idx + 1));
  }
  const body = lines.slice(end + 1).join('\n').trim();
  return { meta, body };
}

function listMarkdownFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.md')) files.push(full);
    }
  };
  walk(root);
  return files.sort();
}

function safePatientRoot(kbRoot, patientId) {
  if (typeof patientId !== 'string' || !patientId.trim()) throw new Error('缺少 patientId');
  const id = patientId.trim();
  if (id.includes('/') || id.includes('\\') || id.includes('..') || id.includes('\0')) {
    throw new Error('patientId 非法');
  }
  const base = path.resolve(kbRoot);
  const root = path.resolve(base, id);
  if (root === base || !root.startsWith(base + path.sep)) {
    throw new Error('patientId 超出患者资料根目录');
  }
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    throw new Error('患者资料目录不存在');
  }
  if (!stat.isDirectory()) throw new Error('患者资料路径不是目录');
  return root;
}

function toInstant(value, field) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${field} 不是合法时间: ${value}`);
  return date;
}

function canonical(patientId, templateName, asOf, dataScope, items, currentDiagnoses) {
  const lines = [
    `version=${EVIDENCE_VERSION}`,
    `patientId=${patientId}`,
    `templateName=${templateName}`,
    `asOf=${asOf.toISOString()}`,
    `dataScope=${dataScope}`,
    `currentDiagnoses=${currentDiagnoses.join('\u0002')}`,
  ];
  for (const item of items) {
    lines.push([
      `item.docId=${item.docId}`,
      `sourceTable=${item.sourceTable}`,
      `sourceId=${item.sourceId}`,
      `docType=${item.docType}`,
      `eventTime=${item.eventTime}`,
      `availableAt=${item.availableAt}`,
      `contentHash=${item.contentHash}`,
      `content=${item.content}`,
    ].join('\u0001'));
  }
  return lines.join('\u0000');
}

/**
 * 构建证据包。
 *
 * @param {{
 *   patientId: string,
 *   kbRoot: string,
 *   asOf: string|Date,
 *   templateName?: string,
 *   dataScope?: string,
 *   visitId?: string|number,
 *   currentDiagnoses?: string[],
 * }} input
 */
export function buildEvidencePack(input) {
  const {
    patientId,
    kbRoot,
    asOf,
    templateName = '诊断分析',
    dataScope = FULL_DATA_SCOPE,
    visitId,
    currentDiagnoses = [],
  } = input || {};
  if (!kbRoot) throw new Error('缺少 kbRoot');
  const asOfDate = asOf instanceof Date ? asOf : toInstant(asOf, 'asOf');
  if (!asOfDate) throw new Error('缺少 asOf');
  const patientRoot = safePatientRoot(kbRoot, patientId);

  const items = [];
  let excludedFutureCount = 0;
  let excludedMissingTimeCount = 0;
  let excludedInvalidCount = 0;
  const seen = new Set();

  for (const file of listMarkdownFiles(patientRoot)) {
    let parsed;
    try {
      parsed = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    } catch {
      excludedInvalidCount += 1;
      continue;
    }
    const { meta, body } = parsed;
    const sourceTable = meta.source_table || meta.sourceTable || '';
    const sourceId = meta.source_id || meta.sourceId || '';
    const docType = meta.doc_type || meta.docType || '';
    const docId = meta.doc_id || (sourceTable && sourceId ? `${sourceTable}:${sourceId}` : '');
    const eventTime = toInstant(meta.event_time || meta.eventTime, 'event_time');
    const availableAt = toInstant(meta.available_at || meta.availableAt, 'available_at');
    if (!docId || !sourceTable || !sourceId || !docType || !body) {
      excludedInvalidCount += 1;
      continue;
    }
    if (!eventTime && !availableAt) {
      excludedMissingTimeCount += 1;
      continue;
    }
    if (visitId !== undefined && visitId !== null
      && String(meta.visit_id ?? meta.visitId ?? '') !== String(visitId)) {
      continue;
    }
    if (dataScope === DIAGNOSIS_DATA_SCOPE && !DIAGNOSIS_SOURCES.has(sourceTable)) {
      continue;
    }
    const effectiveEvent = eventTime || availableAt;
    const effectiveAvailable = availableAt || eventTime;
    if (effectiveEvent.getTime() > asOfDate.getTime()
      || effectiveAvailable.getTime() > asOfDate.getTime()) {
      excludedFutureCount += 1;
      continue;
    }
    if (seen.has(docId)) {
      excludedInvalidCount += 1;
      continue;
    }
    seen.add(docId);
    items.push({
      docId,
      sourceTable,
      sourceId,
      docType,
      content: body,
      eventTime: effectiveEvent.toISOString(),
      availableAt: effectiveAvailable.toISOString(),
      contentHash: sha256(body),
    });
  }
  items.sort((a, b) => a.docId.localeCompare(b.docId));

  const coverageMap = new Map();
  for (const item of items) {
    coverageMap.set(item.docType, (coverageMap.get(item.docType) || 0) + 1);
  }
  const coverage = [...coverageMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([docType, itemCount]) => ({ docType, itemCount }));
  const diagnoses = [...new Set((currentDiagnoses || []).filter((n) => typeof n === 'string' && n.trim())
    .map((n) => n.trim()))].sort();
  const hash = sha256(canonical(patientId, templateName, asOfDate, dataScope, items, diagnoses));
  const packId = `EP-${hash.slice(0, 24).toUpperCase()}`;

  return {
    packId,
    version: EVIDENCE_VERSION,
    patientId,
    asOf: asOfDate.toISOString(),
    templateName,
    dataScope,
    items,
    coverage,
    excludedFutureCount,
    excludedMissingTimeCount,
    excludedInvalidCount,
    currentDiagnoses: diagnoses,
    hash,
  };
}

export { sha256 };
