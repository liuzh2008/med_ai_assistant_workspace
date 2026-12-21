#!/usr/bin/env node
/**
 * 独立证据来源服务（分册 02 扩展 T3）。
 *
 * POST /evidence/packs  { patientId, asOf, templateName?, dataScope?, currentDiagnoses? }
 * GET  /evidence/packs/:packId
 * GET  /health
 *
 * 服务只从 SAG 患者 KB 读取 Markdown，按 asOf 过滤后返回不可变证据包；
 * 不访问模型、不生成临床结论、不保存患者原文到日志。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildEvidencePack } from './evidence-builder.mjs';

const MAX_BODY_BYTES = Number(process.env.EVIDENCE_MAX_BODY_BYTES || 1024 * 1024);

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('读取请求体失败'), { statusCode: 400 })));
  });
}

function authorized(req, token) {
  if (!token) return true;
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();
  const left = Buffer.from(provided);
  const right = Buffer.from(token);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function writePack(storeRoot, pack) {
  if (!storeRoot) return;
  fs.mkdirSync(storeRoot, { recursive: true, mode: 0o700 });
  const target = path.join(storeRoot, `${pack.packId}.json`);
  if (fs.existsSync(target)) return;
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(pack), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, target);
}

function readPack(storeRoot, packId) {
  if (!storeRoot) return null;
  if (!/^EP-[A-F0-9]{24}$/.test(packId)) return null;
  const target = path.join(storeRoot, `${packId}.json`);
  if (!fs.existsSync(target)) return null;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

export function createEvidenceServer({ kbRoot, storeRoot, token = '' } = {}) {
  if (!kbRoot) throw new Error('缺少 kbRoot');
  return http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'dsh-evidence-service',
          storeEnabled: Boolean(storeRoot),
        });
        return;
      }
      if (!authorized(req, token)) {
        sendJson(res, 401, { success: false, error: '未授权' });
        return;
      }
      if (req.method === 'POST' && pathname === '/evidence/packs') {
        let body;
        try {
          body = await readBody(req);
        } catch (e) {
          sendJson(res, e.statusCode || 400, { success: false, error: e.message });
          return;
        }
        try {
          const pack = buildEvidencePack({
            patientId: body.patientId,
            kbRoot,
            asOf: body.asOf,
            templateName: body.templateName,
            dataScope: body.dataScope,
            visitId: body.visitId,
            currentDiagnoses: body.currentDiagnoses,
          });
          writePack(storeRoot, pack);
          console.log(JSON.stringify({
            at: new Date().toISOString(),
            event: 'evidence.pack.built',
            packId: pack.packId,
            itemCount: pack.items.length,
            excludedFutureCount: pack.excludedFutureCount,
          }));
          sendJson(res, 200, { success: true, pack });
        } catch (e) {
          sendJson(res, 400, { success: false, error: e.message });
        }
        return;
      }
      const match = pathname.match(/^\/evidence\/packs\/(EP-[A-F0-9]{24})$/);
      if (req.method === 'GET' && match) {
        const pack = readPack(storeRoot, match[1]);
        if (!pack) {
          sendJson(res, 404, { success: false, error: '证据包不存在' });
          return;
        }
        sendJson(res, 200, { success: true, pack });
        return;
      }
      sendJson(res, 404, { success: false, error: 'not found' });
    } catch (e) {
      console.error(JSON.stringify({
        at: new Date().toISOString(),
        event: 'evidence.request.error',
        error: e && e.message ? e.message : 'unknown',
      }));
      if (!res.headersSent) sendJson(res, 500, { success: false, error: '内部错误' });
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const HOST = process.env.EVIDENCE_HOST || '127.0.0.1';
  const PORT = Number(process.env.EVIDENCE_PORT || 8795);
  const kbRoot = process.env.EVIDENCE_PATIENT_KB_ROOT
    || '/srv/sag-wiki/instances/patient/kb';
  const storeRoot = process.env.EVIDENCE_STORE_ROOT
    || '/home/liuzh2008/dsh-evidence-packs';
  const token = (process.env.EVIDENCE_TOKEN || '').trim();
  const server = createEvidenceServer({ kbRoot, storeRoot, token });
  server.listen(PORT, HOST, () => {
    console.log(JSON.stringify({
      at: new Date().toISOString(),
      event: 'evidence.started',
      host: HOST,
      port: PORT,
      storeEnabled: Boolean(storeRoot),
    }));
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
