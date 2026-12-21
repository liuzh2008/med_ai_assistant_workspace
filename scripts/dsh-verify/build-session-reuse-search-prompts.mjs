#!/usr/bin/env node
/**
 * 生成“允许患者检索”的首诊/新增资料提示词（统一 3 次重复测试用）。
 * B 模式：患者检索 0–1 次，习惯检索 1 次；首诊范围仅 2026-03-01 病史+医嘱，
 * 二次范围额外包含 2026-03-01 检验和 2026-03-02 腹部彩超。
 */

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = 'D:/MedAiAssistant 1.0 BS'
const outDir = 'D:/sag-wiki-local/state/session-reuse3-20261221'
const dev = 'D:/medai-dev'
const patientEnv = Object.fromEntries(
  fs.readFileSync(`${dev}/config/diagnosis-test.env`, 'utf8').split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => {
      const index = line.indexOf('=')
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()]
    }),
)
const patientId = patientEnv.DIAG_TEST_PATIENT_ID
if (!patientId) throw new Error('缺少 DIAG_TEST_PATIENT_ID')
const patientRoot = `${dev}/sag-wiki/instances/patient/kb/${patientId}`
const templateJson = JSON.parse(fs.readFileSync(
  `${repo}/med_ai_assistant_1.0_bs_backend/prompt-templates/诊断分析/诊断分析.json`, 'utf8'))
const promptBuilderCatalog = `${repo}/temp/dsh-standard/target-catalog.json`
if (!fs.existsSync(promptBuilderCatalog)) {
  fs.copyFileSync(`${dev}/dsh-sag-bridge/target-catalog.json`, promptBuilderCatalog)
}
const { buildPrompt, resolveTask } = await import(pathToFileURL(`${repo}/temp/dsh-standard/prompt-builder.mjs`).href)
const task = resolveTask({ taskKind: 'diagnosis', templateName: '诊断分析' })
if (!task) throw new Error('诊断任务解析失败')

const firstBaseline = fs.readFileSync(
  'D:/sag-wiki-local/state/dsh-history-only-test-20261220/tooltrace-257/prefetch-block.md', 'utf8')
  .replaceAll('/srv/sag-wiki/instances/patient/kb/' + patientId, patientRoot)
  .replace('日期目录：2:2026-03-01、2026-03-02、2026-03-03、2026-03-04、2026-03-05、2026-03-06', '日期目录：2:2026-03-01')
  .replace('本次资料类型：入院时资料（首诊）', '本次资料类型：入院时资料（首诊，仅 2026-03-01 病史与医嘱）')
  .replace('当前审计仍要求至少一次患者检索和至少一次习惯检索。', '本次效率模式B：患者资料已由系统预取；患者检索可为0次，确有缺口/冲突时最多1次；院内习惯检索至少1次且最多1次。')

const labs = fs.readFileSync('D:/sag-wiki-local/state/incremental-day2-20261220/labs.md', 'utf8').trim()
const exam = fs.readFileSync('D:/sag-wiki-local/state/incremental-day2-20261220/exam-us.md', 'utf8').trim()
const newData = `【本次新增资料（2026-03-02）】\n以下为 2026-03-02 可用的 6 份检验报告和 1 份腹部彩超，已完整提供；患者库当前仅保留病史、长期/临时医嘱、上述检验及彩超，不包含 2026-03-02 之后资料。\n\n${labs}\n\n${exam}`

const B_RULE = '- 本次效率模式B：患者资料已由系统预取；患者检索可为0次，确有缺口/冲突时最多1次；院内诊断习惯检索至少1次、最多1次；不得调用患者 folders；不要为已预取或不存在的报告追加检索。'
const B_FINAL = '效率模式B：患者资料可检索0次，确有缺口时最多1次；院内习惯至少检索1次且最多1次；不得调用 folders；'
const FOLDER_RULE = '患者根目录由系统预取块直接提供；本次不调用 mcp__sag-patient__folders；不要遍历 KB 根目录或其他患者目录。'
const PRELOADED_NOTE = '患者资料已由系统代码完整预取；患者可通过 SAG 患者检索核对或补充缺口。系统注入的【本次任务基线/新增资料】可直接使用。'

function applyBMode(prompt, preloadedBlock) {
  return prompt
    .replaceAll('患者资料只能通过 SAG-Wiki 患者 MCP 工具获取。', PRELOADED_NOTE)
    .replaceAll('患者资料只能通过 SAG 患者 MCP 检索，', '患者资料已由系统代码完整预取，患者检索只用于核对或缺口；')
    .replace('如需确认目录，mcp__sag-patient__folders 的 path 也必须是上述患者根目录；不要遍历 KB 根目录或其他患者目录。', FOLDER_RULE)
    .replace('- 至少完成一次患者资料检索和一次院内诊断习惯检索。', B_RULE)
    .replace('至少检索一次患者资料和一次院内习惯；', B_FINAL)
    .replace('【最后再次强调】', `${preloadedBlock}\n\n【最后再次强调】`)
}

const first = applyBMode(
  buildPrompt(task, patientRoot, templateJson.prompt, '')
    .replace('你正在完成当前病例的《诊断分析》。', '你正在完成当前病例的《诊断分析》。本次是首诊诊断分析：当前尚无入院诊断、首次病程及后续资料，仅使用本会话提供的 2026-03-01 首诊资料（病史+长期/临时医嘱）。'),
  firstBaseline,
)

const second = applyBMode(
  buildPrompt(task, patientRoot, templateJson.prompt, '')
    .replace('你正在完成当前病例的《诊断分析》。', '你正在完成当前病例的《诊断分析》。本会话上一轮已完成首诊诊断分析；上一轮诊断列表作为本次【目前诊断】，本次仅基于新增资料更新。'),
  newData,
)

fs.mkdirSync(outDir, { recursive: true })
const firstPath = path.join(outDir, 'prompt-first-search.txt')
const secondPath = path.join(outDir, 'prompt-second-search.txt')
fs.writeFileSync(firstPath, first, 'utf8')
fs.writeFileSync(secondPath, second, 'utf8')
console.log(JSON.stringify({
  firstPath,
  secondPath,
  firstChars: first.length,
  secondChars: second.length,
  firstDataDate: '2026-03-01',
  newDataDate: '2026-03-02',
  patientSearchMin: 0,
  patientSearchMax: 1,
  habitsSearchMin: 1,
  habitsSearchMax: 1,
  dataScope: 'first: history-entry + order; second: first + lab-report(6) + exam-report(1)',
}, null, 2))
