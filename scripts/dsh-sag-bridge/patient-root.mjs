/**
 * 患者资料根目录解析（CLI 桥接与 Web worker 共用）。
 * patientId 只允许单层目录名，禁止路径穿越；解析后必须仍在患者 KB 根目录内。
 */

import fs from 'node:fs';
import path from 'node:path';

export function resolvePatientKbRoot({ sagWikiRoot, patientKbRel }) {
  return path.resolve(sagWikiRoot, patientKbRel);
}

export function resolvePatientRoot(patientKbRoot, patientId) {
  if (typeof patientId !== 'string' || !patientId.trim()) {
    throw Object.assign(new Error('缺少 patientId'), { statusCode: 400 });
  }
  const id = patientId.trim();
  if (id.includes('/') || id.includes('\\') || id.includes('..') || id.includes('\0')) {
    throw Object.assign(new Error('patientId 非法'), { statusCode: 400 });
  }
  const root = path.resolve(patientKbRoot, id);
  if (root === patientKbRoot || !root.startsWith(patientKbRoot + path.sep)) {
    throw Object.assign(new Error('patientId 超出患者资料根目录'), { statusCode: 400 });
  }
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    throw Object.assign(new Error('患者资料目录不存在'), { statusCode: 404 });
  }
  if (!stat.isDirectory()) {
    throw Object.assign(new Error('患者资料路径不是目录'), { statusCode: 404 });
  }
  return root;
}
