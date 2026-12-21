import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolvePatientKbRoot, resolvePatientRoot } from '../patient-root.mjs';

test('患者资料根目录解析并阻止路径穿越', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-patient-root-'));
  try {
    const kb = join(root, 'kb');
    mkdirSync(join(kb, 'P1'), { recursive: true });
    writeFileSync(join(kb, 'P2'), 'not a dir', 'utf8');
    assert.equal(resolvePatientKbRoot({ sagWikiRoot: root, patientKbRel: 'kb' }), kb);
    assert.equal(resolvePatientRoot(kb, 'P1'), join(kb, 'P1'));
    assert.equal(resolvePatientRoot(kb, ' P1 '), join(kb, 'P1'));
    assert.throws(() => resolvePatientRoot(kb, 'P2'), (error) => {
      assert.equal(error.statusCode, 404);
      assert.match(error.message, /不是目录/);
      return true;
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('非法 id 与不存在目录返回明确状态码', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-patient-root-'));
  try {
    const kb = join(root, 'kb');
    mkdirSync(kb, { recursive: true });
    for (const id of ['', 'a/b', 'a\\b', '..', 'a..b']) {
      assert.throws(() => resolvePatientRoot(kb, id), (error) => {
        assert.equal(error.statusCode, 400);
        return true;
      });
    }
    assert.throws(() => resolvePatientRoot(kb, 'missing'), (error) => {
      assert.equal(error.statusCode, 404);
      return true;
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
