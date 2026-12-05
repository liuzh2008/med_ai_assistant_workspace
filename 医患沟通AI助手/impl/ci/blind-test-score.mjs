#!/usr/bin/env node
/**
 * 盲测判读表统计：把医务科人员填的"哪段是真人、哪段是AI"汇总成"判不出比例"。
 *
 * 用法：
 *   node ci/blind-test-score.mjs ci/blind-test-sheet.csv
 *
 * CSV 列（首行是表头）：
 *   pairId,judgment
 *   judgment 取值：真人 / AI / 不确定
 *
 * 指标：判不出比例 = 不确定 / 总配对数（门槛 ≥60%，见《盲测方案与判读表-20261205.md》）。
 * 注意：这个脚本只做算术；它不能替你拿到真实语料。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REQUIRED = ['pairId', 'judgment'];
const VALID = new Set(['真人', 'AI', '不确定']);

function main() {
  const path = process.argv[2];
  if (!path) {
    console.error('用法：node ci/blind-test-score.mjs <判读表.csv>');
    process.exit(2);
  }
  const text = readFileSync(resolve(path), 'utf8').replace(/^\uFEFF/, '');
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(',').map((cell) => cell.trim());
  const index = (name) => header.indexOf(name);
  for (const column of REQUIRED) {
    if (index(column) < 0) {
      console.error(`[blind] 缺少列 ${column}（表头应为 pairId,judgment）`);
      process.exit(2);
    }
  }

  let total = 0;
  let unsure = 0;
  let correctHuman = 0;
  let correctAi = 0;
  let invalid = 0;
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const cells = line.split(',');
    const judgment = (cells[index('judgment')] ?? '').trim();
    if (!VALID.has(judgment)) {
      invalid += 1;
      continue;
    }
    total += 1;
    if (judgment === '不确定') unsure += 1;
    if (judgment === '真人') correctHuman += 1;
    if (judgment === 'AI') correctAi += 1;
  }

  if (total === 0) {
    console.error('[blind] 没有有效判读行');
    process.exit(2);
  }
  const unsureRate = (100 * unsure) / total;
  console.log(`[blind] 有效配对 ${total}，判不出 ${unsure}（${unsureRate.toFixed(1)}%），判为真人 ${correctHuman}，判为AI ${correctAi}，无效行 ${invalid}`);
  if (unsureRate + 1e-9 >= 60) {
    console.log('[blind] 达到门槛（≥60% 判不出）');
  } else {
    console.log('[blind] 未达门槛（<60%）：要么规则太像剧本，要么语料选取有偏，先别急着调 prompt');
    process.exit(1);
  }
}

main();
