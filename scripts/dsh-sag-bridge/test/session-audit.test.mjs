import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateAuditChecks, isToolAllowed } from '../session-audit.mjs';

function sag(overrides = {}) {
  return {
    patientSearch: { calls: 0, modeFast: 0, pathScoped: 0, pathViolations: 0, missingPaths: 0 },
    habitsSearch: { calls: 0, modeFast: 0 },
    guidelinesSearch: { calls: 0, modeFast: 0 },
    patientFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
    habitFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
    guidelineFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
    ...overrides,
  };
}

test('patient folders are allowed only when the mode budget permits them', () => {
  assert.equal(isToolAllowed('mcp__sag-patient__folders', new Set(), { patientFoldersMax: 0 }), false);
  assert.equal(isToolAllowed('mcp__sag-patient__folders', new Set(), { patientFoldersMax: 3 }), true);
});

test('habits/guidelines folders are always disallowed', () => {
  const libraries = new Set(['habits', 'guidelines']);
  assert.equal(isToolAllowed('mcp__sag-habits__folders', libraries, { patientFoldersMax: 3 }), false);
  assert.equal(isToolAllowed('mcp__sag-guidelines__folders', libraries, { patientFoldersMax: 3 }), false);
  assert.equal(isToolAllowed('mcp__sag-habits__search', libraries, { patientFoldersMax: 3 }), true);
  assert.equal(isToolAllowed('mcp__sag-guidelines__search', libraries, { patientFoldersMax: 3 }), true);
});

test('B mode audit permits zero patient searches when evidence supplies the data', () => {
  const checks = evaluateAuditChecks({
    sag: sag({
      habitsSearch: { calls: 1, modeFast: 1 },
    }),
    requiredMap: {
      patient: 0, patientMax: 1, habits: 1, habitsMax: 1,
      guidelines: 0, guidelinesMax: 0, patientFoldersMax: 0,
    },
    disallowedTools: {},
    skillNames: ['sag-wiki-retrieval'],
  });
  assert.equal(checks.patientSearchMin, true);
  assert.equal(checks.patientAllScoped, true);
  assert.equal(checks.patientFoldersMax, true);
  assert.equal(Object.values(checks).every(Boolean), true);
});

test('C mode permits patient folders within budget and rejects over budget', () => {
  const requiredMap = {
    patient: 1, patientMax: 6, habits: 1, habitsMax: 3,
    guidelines: 0, guidelinesMax: 0, patientFoldersMax: 3,
  };
  const within = evaluateAuditChecks({
    sag: sag({
      patientSearch: { calls: 2, modeFast: 2, pathScoped: 2, pathViolations: 0, missingPaths: 0 },
      habitsSearch: { calls: 2, modeFast: 2 },
      patientFolders: { calls: 3, pathScoped: 3, missingPath: 0, pathViolations: 0 },
    }),
    requiredMap,
    disallowedTools: {},
    skillNames: ['sag-wiki-retrieval'],
  });
  assert.equal(within.patientFoldersMax, true);
  assert.equal(within.patientSearchMax, true);
  assert.equal(within.habitsSearchMax, true);

  const over = evaluateAuditChecks({
    sag: sag({
      patientSearch: { calls: 2, modeFast: 2, pathScoped: 2, pathViolations: 0, missingPaths: 0 },
      habitsSearch: { calls: 2, modeFast: 2 },
      patientFolders: { calls: 4, pathScoped: 4, missingPath: 0, pathViolations: 0 },
    }),
    requiredMap,
    disallowedTools: {},
    skillNames: ['sag-wiki-retrieval'],
  });
  assert.equal(over.patientFoldersMax, false);
});
