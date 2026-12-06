#!/usr/bin/env node
/**
 * 覆盖率门禁（本地与 CI 共用）。
 *
 * 为什么不交给 JaCoCo 的 check goal：我们要按"模块"设不同门槛（规则模块 90%、
 * Reactor 85%），且不想让整个构建因为一个 getter 未被覆盖就红；这个脚本只回答一个问题：
 * 这次改动有没有把某一块的覆盖率拖到门槛以下。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEFAULT_REPORT = resolve(process.cwd(), 'core/target/site/jacoco/jacoco.csv');

/** 每个包的行覆盖率门槛。新增模块必须在这里登记，否则视为"未登记模块"直接失败。 */
const THRESHOLDS = {
  'com.medcomm.content': 90,
  'com.medcomm.persona': 90,
  'com.medcomm.session': 90,
  'com.medcomm.judge': 90,
  'com.medcomm.marker': 90,
  'com.medcomm.guard': 90,
  'com.medcomm.assessor': 90,
  'com.medcomm.gate': 90,
  'com.medcomm.ledger': 90,
  'com.medcomm.safety': 90,
  'com.medcomm.playback': 90,
  'com.medcomm.admin': 90,
  'com.medcomm.composer': 90,
  'com.medcomm.orchestrator': 90,
  'com.medcomm.speech': 90,
  'com.medcomm.support': 90,
  'com.medcomm.reactor': 85,
};

const TOTAL_THRESHOLD = 93;

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(',');
  const index = (name) => header.indexOf(name);
  const rows = lines.slice(1).map((line) => {
    const cells = line.split(',');
    return {
      package: cells[index('PACKAGE')],
      lineMissed: Number(cells[index('LINE_MISSED')]),
      lineCovered: Number(cells[index('LINE_COVERED')]),
    };
  });
  return rows;
}

function main() {
  const reportPath = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_REPORT;
  let csv;
  try {
    csv = readFileSync(reportPath, 'utf8');
  } catch (e) {
    console.error(`[gate] 找不到覆盖率报告：${reportPath}`);
    console.error('[gate] 先跑 `mvn clean test`（并先删掉 %TEMP%/medcomm-jacoco.exec，否则会合并旧数据）');
    process.exit(2);
  }

  const rows = parseCsv(csv);
  const byPackage = new Map();
  for (const row of rows) {
    const current = byPackage.get(row.package) ?? { missed: 0, covered: 0 };
    current.missed += row.lineMissed;
    current.covered += row.lineCovered;
    byPackage.set(row.package, current);
  }

  let failed = false;
  let totalMissed = 0;
  let totalCovered = 0;
  const failures = [];
  for (const [pkg, stats] of [...byPackage.entries()].sort()) {
    const total = stats.missed + stats.covered;
    if (total === 0) continue;
    totalMissed += stats.missed;
    totalCovered += stats.covered;
    const coverage = (100 * stats.covered) / total;
    const threshold = THRESHOLDS[pkg];
    if (threshold === undefined) {
      failures.push(`${pkg} 未登记门槛（新增模块必须在 ci/coverage-gate.mjs 里登记）`);
      failed = true;
      continue;
    }
    const ok = coverage + 1e-9 >= threshold;
    console.log(`[gate] ${pkg.padEnd(26)} ${coverage.toFixed(1).padStart(5)}% 门槛 ${threshold}%  ${ok ? 'OK' : 'FAIL'}`);
    if (!ok) {
      failures.push(`${pkg} ${coverage.toFixed(1)}% < ${threshold}%`);
      failed = true;
    }
  }

  const total = totalMissed + totalCovered;
  if (total > 0) {
    const coverage = (100 * totalCovered) / total;
    const ok = coverage + 1e-9 >= TOTAL_THRESHOLD;
    console.log(`[gate] ${'TOTAL'.padEnd(26)} ${coverage.toFixed(1).padStart(5)}% 门槛 ${TOTAL_THRESHOLD}%  ${ok ? 'OK' : 'FAIL'}`);
    if (!ok) {
      failures.push(`整体 ${coverage.toFixed(1)}% < ${TOTAL_THRESHOLD}%`);
      failed = true;
    }
  }

  if (failed) {
    console.error('[gate] 覆盖率门禁未通过：');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log('[gate] 覆盖率门禁通过');
}

main();
