import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildEvidencePack } from '../evidence-builder.mjs';
import { createEvidenceServer } from '../server.mjs';

function writeDoc(root, relativePath, meta, body) {
  const full = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const frontmatter = Object.entries(meta)
    .map(([key, value]) => `${key}: "${value}"`)
    .join('\n');
  fs.writeFileSync(full, `---\n${frontmatter}\n---\n\n${body}\n`, 'utf8');
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-evidence-'));
  const kbRoot = path.join(root, 'kb');
  const patientRoot = path.join(kbRoot, 'CASE_X', 'visit-1', '2026-03-01');
  writeDoc(patientRoot, 'lab-1.md', {
    doc_id: 'LABRESULTS:lab-1',
    source_table: 'LABRESULTS',
    source_id: 'lab-1',
    visit_id: '1',
    doc_type: '检验报告',
    event_time: '2026-03-01T10:00:00Z',
    available_at: '2026-03-01T11:00:00Z',
  }, '# 检验报告\n\n肌酐 100');
  writeDoc(patientRoot, 'lab-2.md', {
    doc_id: 'LABRESULTS:lab-2',
    source_table: 'LABRESULTS',
    source_id: 'lab-2',
    visit_id: '1',
    doc_type: '检验报告',
    event_time: '2026-03-03T10:00:00Z',
    available_at: '2026-03-03T11:00:00Z',
  }, '# 检验报告\n\n肌酐 999');
  writeDoc(patientRoot, 'lab-3.md', {
    doc_id: 'LABRESULTS:lab-3',
    source_table: 'LABRESULTS',
    source_id: 'lab-3',
    visit_id: '1',
    doc_type: '检验报告',
  }, '# 检验报告\n\n无时间资料');
  writeDoc(patientRoot, 'order-1.md', {
    doc_id: 'LONGTERMORDERS:order-1',
    source_table: 'LONGTERMORDERS',
    source_id: 'order-1',
    visit_id: '1',
    doc_type: '医嘱',
    event_time: '2026-03-01T10:00:00Z',
    available_at: '2026-03-01T11:00:00Z',
  }, '# 医嘱\n\n长期医嘱');
  return { root, kbRoot };
}

test('evidence builder filters future and missing-time docs and keeps complete values', () => {
  const { root, kbRoot } = fixture();
  try {
    const pack = buildEvidencePack({
      patientId: 'CASE_X',
      kbRoot,
      asOf: '2026-03-02T00:00:00Z',
      dataScope: 'diagnosis-baseline',
      currentDiagnoses: ['高血压病'],
    });
    assert.equal(pack.items.length, 1);
    assert.equal(pack.items[0].docId, 'LABRESULTS:lab-1');
    assert.match(pack.items[0].content, /肌酐 100/);
    assert.equal(pack.items[0].availableAt, '2026-03-01T11:00:00.000Z');
    assert.equal(pack.excludedFutureCount, 1);
    assert.equal(pack.excludedMissingTimeCount, 1);
    assert.match(pack.packId, /^EP-[A-F0-9]{24}$/);
    assert.equal(pack.hash.length, 64);
    assert.deepEqual(pack.coverage, [{ docType: '检验报告', itemCount: 1 }]);

    const again = buildEvidencePack({
      patientId: 'CASE_X',
      kbRoot,
      asOf: '2026-03-02T00:00:00Z',
      dataScope: 'diagnosis-baseline',
      currentDiagnoses: ['高血压病'],
    });
    assert.equal(pack.packId, again.packId);
    assert.equal(pack.hash, again.hash);

    const allScopes = buildEvidencePack({
      patientId: 'CASE_X',
      kbRoot,
      asOf: '2026-03-02T00:00:00Z',
      dataScope: 'all-patient-records',
    });
    assert.equal(allScopes.items.length, 2);
    assert.ok(allScopes.items.some((item) => item.docId === 'LONGTERMORDERS:order-1'));

    const visitFiltered = buildEvidencePack({
      patientId: 'CASE_X',
      kbRoot,
      asOf: '2026-03-02T00:00:00Z',
      dataScope: 'all-patient-records',
      visitId: '2',
    });
    assert.equal(visitFiltered.items.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('evidence builder rejects path traversal patient ids', () => {
  const { root, kbRoot } = fixture();
  try {
    assert.throws(() => buildEvidencePack({
      patientId: '../other',
      kbRoot,
      asOf: '2026-03-02T00:00:00Z',
    }), /patientId/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('evidence service builds, stores and serves an immutable pack', async () => {
  const { root, kbRoot } = fixture();
  const storeRoot = path.join(root, 'packs');
  const server = createEvidenceServer({ kbRoot, storeRoot, token: 'test-token' });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  try {
    const unauthorized = await fetch(`http://127.0.0.1:${port}/evidence/packs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patientId: 'CASE_X', asOf: '2026-03-02T00:00:00Z' }),
    });
    assert.equal(unauthorized.status, 401);

    const created = await fetch(`http://127.0.0.1:${port}/evidence/packs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-token',
      },
      body: JSON.stringify({ patientId: 'CASE_X', asOf: '2026-03-02T00:00:00Z', dataScope: 'diagnosis-baseline' }),
    });
    assert.equal(created.status, 200);
    const createdBody = await created.json();
    assert.equal(createdBody.success, true);
    assert.equal(createdBody.pack.items.length, 1);

    const fetched = await fetch(`http://127.0.0.1:${port}/evidence/packs/${createdBody.pack.packId}`, {
      headers: { authorization: 'Bearer test-token' },
    });
    assert.equal(fetched.status, 200);
    const fetchedBody = await fetched.json();
    assert.equal(fetchedBody.pack.hash, createdBody.pack.hash);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
