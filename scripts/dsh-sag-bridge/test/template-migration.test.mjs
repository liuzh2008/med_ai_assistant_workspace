import test from 'node:test';
import assert from 'node:assert/strict';

import { verifyMigrationBatches } from '../verify-template-migration.mjs';

test('template migration batches cover the 23 targets without duplicates', () => {
  const result = verifyMigrationBatches();
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.equal(result.targetCount, 23);
  assert.equal(result.batchTargetCount, 23);
  assert.equal(result.batchCount, 3);
});
