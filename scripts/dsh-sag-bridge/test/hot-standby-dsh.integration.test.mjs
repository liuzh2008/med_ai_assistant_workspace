import test from 'node:test';
import assert from 'node:assert/strict';

import { runHotStandbyIntegration } from '../../dsh-verify/verify-hot-standby-switch.mjs';

const ENABLED = process.env.DSH_HOT_STANDBY_INTEGRATION === '1';

test('T0-6 真实隔离 DSH 1+1 计划切换（需 DSH_HOT_STANDBY_INTEGRATION=1）', {
  skip: ENABLED ? false : '未设置 DSH_HOT_STANDBY_INTEGRATION=1（需要本机 DSH 编译入口与独立临时端口/home）',
  timeout: 180_000,
}, async () => {
  const report = await runHotStandbyIntegration();
  assert.equal(report.switch.ok, true);
  assert.equal(report.switch.mode, 'handoff');
  assert.equal(report.switch.authoritative, 'target');
  assert.equal(report.aStopped, true);
  assert.equal(report.aSessionPreserved.bytesBefore, report.aSessionPreserved.bytesAfter);
  assert.equal(report.bCopy.hasEndSeed, true);
  assert.equal(report.bCopy.hasModelSelection, true);
  assert.deepEqual(report.activeAfter, [{ id: 'b1' }]);
  assert.equal(report.history.authoritativeHome.endsWith('home-b'), true);
  assert.equal(report.switch.refill, 'started');
});
