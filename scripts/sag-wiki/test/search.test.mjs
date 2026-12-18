import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadConfig } from '../config.mjs'
import { buildSearchRequest, searchSag } from '../search.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT_DIR = path.resolve(HERE, '..')
const FAKE_KEY = `sag_${'c'.repeat(64)}`

const createdDirs = []

function makeConfig() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'SAG Wiki Search '))
  createdDirs.push(root)
  return { root, config: loadConfig({ SAG_WIKI_ROOT: root }) }
}

after(() => {
  for (const dir of createdDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
    } catch {
      /* 清理失败不影响断言结果 */
    }
  }
})

test('search_body_modeIsAlwaysFast', () => {
  const body = buildSearchRequest({ query: '  心力衰竭  ', mode: 'deep', limit: 3 })
  assert.equal(body.query, '心力衰竭')
  assert.equal(body.mode, 'fast')
  assert.equal(body.limit, 3)
  assert.equal('paths' in body, false)
})

test('search_pathsAreCompleteDirectories', () => {
  const { config } = makeConfig()
  const patientDir = path.join(config.instances.patient.kb, 'P001', 'V1')
  const body = buildSearchRequest({ query: '诊断', paths: [patientDir], limit: 5 })

  assert.deepEqual(body.paths, [patientDir])
  assert.ok(path.isAbsolute(body.paths[0]), 'paths 必须是索引根内完整目录，而不是检索后再过滤')
  assert.equal(body.mode, 'fast')
})

test('search_pathsMustBeArray', () => {
  assert.throws(() => buildSearchRequest({ query: 'x', paths: 'P001' }), /paths 必须是完整目录路径数组/)
})

test('search_queryBlank_throws', () => {
  assert.throws(() => buildSearchRequest({ query: '   ' }), /query 不能为空/)
})

test('search_missingKeyEnv_noNetworkRequest', async () => {
  const { config } = makeConfig()
  let fetchCalls = 0
  const fetchImpl = async () => {
    fetchCalls += 1
    return { ok: true, text: async () => '{}' }
  }

  await assert.rejects(
    () => searchSag(config, 'patient', { query: '心力衰竭' }, { env: {}, fetchImpl }),
    /SAG_PATIENT_KEY/,
  )
  assert.equal(fetchCalls, 0, '缺失 Key 环境变量时不得发起网络请求')
})

test('search_sendsFastBodyWithBearer', async () => {
  const { config } = makeConfig()
  let captured
  const fetchImpl = async (url, init) => {
    captured = { url, init }
    return {
      ok: true,
      text: async () => JSON.stringify({ results: [{ content: '命中' }] }),
    }
  }

  const data = await searchSag(
    config,
    'guidelines',
    { query: '高血压', limit: 4, paths: [path.join(config.instances.guidelines.kb, '心内科')] },
    { env: { SAG_GUIDELINES_KEY: FAKE_KEY }, fetchImpl },
  )

  assert.equal(captured.url, 'http://127.0.0.1:24685/v1/search')
  assert.equal(captured.init.method, 'POST')
  assert.equal(captured.init.headers.Authorization, `Bearer ${FAKE_KEY}`)
  const body = JSON.parse(captured.init.body)
  assert.equal(body.mode, 'fast')
  assert.equal(body.query, '高血压')
  assert.equal(body.limit, 4)
  assert.deepEqual(body.paths, [path.join(config.instances.guidelines.kb, '心内科')])
  assert.equal(data.results[0].content, '命中')
})

test('search_httpError_doesNotLeakKey', async () => {
  const { config } = makeConfig()
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' })

  await assert.rejects(
    () => searchSag(config, 'patient', { query: 'x' }, { env: { SAG_PATIENT_KEY: FAKE_KEY }, fetchImpl }),
    (error) => {
      assert.match(error.message, /SAG 401/)
      assert.ok(!error.message.includes(FAKE_KEY))
      return true
    },
  )
})

test('search_noLegacyMedkbPath', () => {
  const src = fs.readFileSync(path.join(SCRIPT_DIR, 'search.mjs'), 'utf8')
  assert.ok(!/D:[/\\]medkb/i.test(src))
})
