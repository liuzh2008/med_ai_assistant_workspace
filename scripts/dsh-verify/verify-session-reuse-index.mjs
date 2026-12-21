// Verify the local SAG patient index reflects the current session-reuse whitelist.
// Phase is passed through SESSION_REUSE_PHASE=first|second.
import fs from 'node:fs'
import path from 'node:path'

const dev = 'D:/medai-dev'
const phase = process.env.SESSION_REUSE_PHASE
if (!['first', 'second'].includes(phase)) throw new Error('SESSION_REUSE_PHASE must be first or second')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readEnv = (file) => Object.fromEntries(
  fs.readFileSync(file, 'utf8').split(/\r?\n/u)
    .map(line => /^([^=#]+)=(.*)$/u.exec(line))
    .filter(Boolean)
    .map(match => [match[1].trim(), match[2].trim()]),
)
const diag = readEnv(path.join(dev, 'config/diagnosis-test.env'))
const keys = readEnv(path.join(dev, 'config/sag-keys.env'))
const patientId = diag.DIAG_TEST_PATIENT_ID
const key = keys.SAG_PATIENT_KEY
if (!patientId || !key) throw new Error('Missing patient ID or SAG patient key')
const root = path.resolve(dev, 'sag-wiki/instances/patient/kb', patientId)
const rootNorm = root.replace(/\\/g, '/').replace(/^\/\/\?\/?/u, '').toLowerCase()
const base = 'http://127.0.0.1:24783/v1/search'
const queries = [
  '主诉 现病史 体格检查',
  '长期医嘱 临时医嘱',
  '肌酐 肾功能',
  '胆囊 腹腔积液',
  '西地兰 主任查房 查房记录',
]
const allowed = phase === 'first'
  ? ['/history-entry/', '/order/']
  : ['/history-entry/', '/order/', '/lab-report/', '/exam-report/']
const removedTokens = ['西地兰', '主任查房', '查房记录']

function rel(p) {
  const n = String(p || '').replace(/\\/g, '/').replace(/^\/\/\?\/?/u, '')
  return n.toLowerCase().startsWith(rootNorm) ? n.slice(rootNorm.length) : n
}

async function search(q) {
  const response = await fetch(base, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: q, mode: 'fast', limit: 10, paths: [root] }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status} ${text.slice(0, 200)}`)
  const json = JSON.parse(text)
  return (json.results || []).map(result => ({
    rel: rel(result.path),
    heading: result.heading,
    len: (result.content || '').length,
    removedHit: removedTokens.some(token => String(result.content || '').includes(token)),
  }))
}

let ok = false
let last = {}
for (let attempt = 1; attempt <= 60; attempt++) {
  let results = {}
  try {
    for (const q of queries) results[q] = await search(q)
  } catch (error) {
    console.log(`INDEX_${phase}_ERROR attempt=${attempt} ${error.message}`)
    await sleep(2000)
    continue
  }
  last = results
  const flat = Object.values(results).flat()
  const pathsFor = index => results[queries[index]].map(item => item.rel)
  const noRemoved = flat.every(item => !item.removedHit)
  const historyHit = pathsFor(0).some(p => p.includes('/history-entry/'))
  const orderHit = pathsFor(1).some(p => p.includes('/order/'))
  const labHit = pathsFor(2).some(p => p.includes('/lab-report/'))
  const examHit = pathsFor(3).some(p => p.includes('/exam-report/'))
  const allAllowed = flat.every(item => allowed.some(prefix => item.rel.includes(prefix)))
  const phaseOk = phase === 'first'
    ? noRemoved && historyHit && orderHit && !labHit && !examHit && allAllowed
    : noRemoved && historyHit && orderHit && labHit && examHit && allAllowed
  if (phaseOk) {
    ok = true
    console.log(`INDEX_${phase}_OK attempt=${attempt}`)
    for (const q of queries) {
      console.log(`QUERY ${q} count=${results[q].length}`)
      for (const item of results[q]) console.log('  ' + JSON.stringify(item))
    }
    break
  }
  if (attempt === 1 || attempt % 10 === 0) {
    console.log(`INDEX_${phase}_WAIT attempt=${attempt} noRemoved=${noRemoved} history=${historyHit} order=${orderHit} lab=${labHit} exam=${examHit} allAllowed=${allAllowed} counts=${queries.map(q => results[q].length).join('/')}`)
  }
  await sleep(2000)
}
if (!ok) {
  console.log(`INDEX_${phase}_NOT_READY`)
  console.log('LAST=' + JSON.stringify(last))
  process.exitCode = 3
}
