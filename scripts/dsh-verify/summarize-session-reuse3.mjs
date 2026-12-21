#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const dir = 'D:/sag-wiki-local/state/session-reuse3-20261221'
const arms = ['A', 'B']
const phases = ['first', 'second']

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length }
function normalize(name) {
  let value = String(name).replace(/\*\*/g, '').trim()
  value = value.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim()
  if (value.includes('心房颤动')) return '心房颤动'
  if (value.includes('糖尿病前期') || value.includes('糖代谢异常')) return '糖代谢异常'
  if (value.includes('正常甲状腺功能病态综合征')) return '正常甲状腺功能病态综合征'
  if (value.includes('肾性贫血')) return '肾性贫血'
  if (value.includes('腹腔积液')) return '腹腔积液'
  if (value.includes('右肾积水')) return '右肾积水'
  if (value.includes('胆囊结石')) return '胆囊结石'
  return value
}
function extractDiagnoses(text) {
  const section = String(text || '').split(/\n###?\s*数据冲突点/u)[0]
  const names = []
  for (const line of section.split(/\r?\n/u)) {
    const match = /诊断名称[:：]\s*(.+)$/u.exec(line)
    if (match) names.push(normalize(match[1]))
  }
  return names
}
function jaccard(a, b) {
  const left = new Set(a)
  const right = new Set(b)
  let intersection = 0
  for (const item of left) if (right.has(item)) intersection++
  const union = new Set([...left, ...right]).size
  return union === 0 ? 1 : intersection / union
}
function severeFlags(result) {
  const text = result.finalText || ''
  const diagnoses = extractDiagnoses(text)
  const egfrMatches = [...text.matchAll(/eGFR[^\d]{0,30}(\d+(?:\.\d+)?)(?:\s*[～~\-–]\s*(\d+(?:\.\d+)?))?/giu)]
    .map(match => ({ low: Number(match[1]), high: match[2] === undefined ? null : Number(match[2]) }))
  return {
    leftKidneyAgenesisDiagnosis: diagnoses.some(name => /左肾.*缺如|肾缺如/u.test(name)),
    egfrValues: egfrMatches,
    egfr21: egfrMatches.some(value => value.low === 21 || value.high === 21),
    gallbladderStoneDiagnosis: diagnoses.includes('胆囊结石'),
    leftKidneyNotShownDiagnosis: diagnoses.includes('左肾未显示'),
    rightHydronephrosis: diagnoses.includes('右肾积水'),
    ascites: diagnoses.includes('腹腔积液'),
    thyroidSickSyndrome: diagnoses.includes('正常甲状腺功能病态综合征'),
    glucoseAbnormal: diagnoses.includes('糖代谢异常'),
  }
}

const runs = []
for (const arm of arms) {
  for (let index = 1; index <= 3; index++) {
    for (const phase of phases) {
      const file = `${arm}${index}-${phase}-result.json`
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
      const diagnoses = extractDiagnoses(data.finalText)
      const toolNames = (data.tools || []).map(tool => tool.name)
      runs.push({
        arm,
        index,
        phase,
        file,
        durationMs: data.durationMs,
        toolCalls: data.toolCalls,
        toolResults: data.toolResults,
        tools: toolNames,
        patientSearches: toolNames.filter(name => name.includes('sag-patient__search')).length,
        habitsSearches: toolNames.filter(name => name.includes('sag-habits__search')).length,
        skillCalls: toolNames.filter(name => name === 'skill').length,
        diagnosisCount: diagnoses.length,
        primaryDiagnosis: diagnoses[0] ?? null,
        diagnoses,
        severe: severeFlags(data),
        finalChars: (data.finalText || '').length,
        turnReason: data.turnEndReason?.kind,
        baselineEventCount: data.baselineEventCount,
      })
    }
  }
}

const summary = {}
for (const arm of arms) {
  summary[arm] = {}
  for (const phase of phases) {
    const group = runs.filter(run => run.arm === arm && run.phase === phase)
    const jaccards = []
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) jaccards.push(jaccard(group[i].diagnoses, group[j].diagnoses))
    summary[arm][phase] = {
      runs: group.map(run => ({ index: run.index, durationMs: run.durationMs, toolCalls: run.toolCalls, tools: run.tools, diagnosisCount: run.diagnosisCount, primaryDiagnosis: run.primaryDiagnosis, severe: run.severe, turnReason: run.turnReason })),
      durationMs: { median: median(group.map(run => run.durationMs)), mean: mean(group.map(run => run.durationMs)) },
      toolCalls: { median: median(group.map(run => run.toolCalls)), mean: mean(group.map(run => run.toolCalls)) },
      diagnosisCount: { median: median(group.map(run => run.diagnosisCount)), mean: mean(group.map(run => run.diagnosisCount)) },
      pairwiseJaccard: jaccards,
      primaryConsistency: new Set(group.map(run => run.primaryDiagnosis)).size === 1,
      structureConsistency: group.every(run => run.turnReason === 'completed'),
    }
  }
}
const cross = []
for (const a of runs.filter(run => run.arm === 'A' && run.phase === 'second')) {
  for (const b of runs.filter(run => run.arm === 'B' && run.phase === 'second')) {
    cross.push(jaccard(a.diagnoses, b.diagnoses))
  }
}
summary.crossArmSecond = { jaccard: cross, mean: mean(cross), median: median(cross) }
summary.allRuns = runs
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
console.log(JSON.stringify({
  arms: summary,
  crossArmSecond: summary.crossArmSecond,
}, null, 2))
