import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadConfig } from '../config.mjs'
import { runSag, redactSagOutput } from '../sag-cli.mjs'
import {
  buildAddArgs,
  buildSharedConfig,
  buildStartArgs,
  initializeInstance,
  parseApiKey,
} from '../setup.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT_DIR = path.resolve(HERE, '..')
const FAKE_KEY = `sag_${'a'.repeat(64)}`

const createdDirs = []

function tempRoot(prefix = 'sag-wiki-setup-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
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

test('setup_buildsArgvWithoutShell', () => {
  const root = tempRoot('SAG Wiki Setup ')
  const cli = path.join(root, 'SAG CLI 目录', 'sag.cjs')
  const store = path.join(root, 'instances', 'patient', 'store')
  const kb = path.join(root, 'instances', 'patient', 'kb')
  let captured

  const runner = (command, argv, options) => {
    captured = { command, argv, options }
    return { status: 0, stdout: 'ok', stderr: '' }
  }

  runSag(store, ['add', kb], { cli, runner, env: { ...process.env, SAG_CLI: cli } })

  assert.equal(captured.command, process.execPath)
  assert.equal(captured.argv[0], cli)
  assert.deepEqual(captured.argv.slice(1), ['add', kb])
  assert.deepEqual(captured.options.env.SAG_DATA_DIR, store)
  assert.equal(captured.options.shell, false)
})

test('setup_startAndAddArgs_areArrays', () => {
  const root = tempRoot()
  const config = loadConfig({ SAG_WIKI_ROOT: root })
  const instance = config.instances.guidelines

  assert.deepEqual(buildStartArgs(instance), [
    'api', 'start', '--host', '127.0.0.1', '--port', '24685',
  ])
  assert.deepEqual(buildAddArgs(instance), ['add', instance.kb])
  assert.ok(Array.isArray(buildStartArgs(instance)))
})

test('setup_missingKeyEnv_throwsWithoutCallingSag', () => {
  const config = loadConfig({ SAG_WIKI_ROOT: tempRoot() })
  let calls = 0

  assert.throws(
    () => initializeInstance({
      config,
      name: 'patient',
      env: {},
      runSag: () => {
        calls += 1
        return ''
      },
    }),
    /SAG_PATIENT_KEY/,
  )
  assert.equal(calls, 0, '缺少 Key 环境变量时不应调用 SAG（也不应触发网络）')
})

test('setup_sharedConfigContainsNoKey', () => {
  const root = tempRoot('SAG Wiki Config ')
  const config = loadConfig({ SAG_WIKI_ROOT: root })
  const calls = []

  const fakeRunSag = (store, args) => {
    calls.push({ store, args })
    if (args[0] === 'api' && args[1] === 'key') return `API Key：${FAKE_KEY}\n`
    return 'ok\n'
  }

  const result = initializeInstance({
    config,
    name: 'patient',
    env: { SAG_WIKI_ROOT: root },
    runSag: fakeRunSag,
    allowLocalBootstrap: true,
  })

  assert.equal(result.createdKey, FAKE_KEY)
  assert.equal(result.keySource, 'created')
  const written = fs.readFileSync(result.configPath, 'utf8')
  assert.ok(!/sag_[0-9a-f]/i.test(written), '共享配置不得写入 Key')
  assert.equal(JSON.parse(written).keyEnv, 'SAG_PATIENT_KEY')
  assert.equal(JSON.parse(written).dataDir, config.instances.patient.store)

  assert.deepEqual(calls.map((item) => item.args), [
    ['api', 'key', 'create', '--name', 'patient-medkb'],
    ['api', 'start', '--host', '127.0.0.1', '--port', '24683'],
    ['add', config.instances.patient.kb],
  ])
  assert.ok(calls.every((item) => item.store === config.instances.patient.store))
})

test('setup_addFailureIsNonFatalAndReported', () => {
  const root = tempRoot()
  const config = loadConfig({ SAG_WIKI_ROOT: root })
  const fakeRunSag = (store, args) => {
    if (args[0] === 'add') throw new Error('already added')
    return 'ok'
  }

  const result = initializeInstance({
    config,
    name: 'habits',
    env: { SAG_WIKI_ROOT: root, SAG_HABITS_KEY: FAKE_KEY },
    runSag: fakeRunSag,
  })

  assert.equal(result.addSkipped, true)
  assert.match(result.addOutput, /already added/)
})

test('runSag_keyInErrorOutput_isRedacted', () => {
  const root = tempRoot()
  assert.throws(
    () => runSag(path.join(root, 'store'), ['api', 'key', 'list'], {
      cli: path.join(root, 'sag.exe'),
      runner: () => ({ status: 1, stdout: `failed with ${FAKE_KEY}`, stderr: '' }),
    }),
    (error) => {
      assert.ok(!error.message.includes(FAKE_KEY), '错误信息不得包含真实 Key')
      assert.ok(error.message.includes('sag_***'))
      return true
    },
  )
})

test('setup_parseApiKey_rejectsMissingPattern', () => {
  assert.equal(parseApiKey(`API Key：${FAKE_KEY}`), FAKE_KEY)
  assert.throws(() => parseApiKey('no key here'), /未能.*解析 API Key/)
})

test('setup_sharedConfigFields_noSecret', () => {
  const config = loadConfig({ SAG_WIKI_ROOT: tempRoot() })
  const shared = buildSharedConfig(config.instances.habits, new Date('2026-12-18T00:00:00Z'))
  assert.equal(shared.name, 'habits')
  assert.equal(shared.keyEnv, 'SAG_HABITS_KEY')
  assert.ok(!JSON.stringify(shared).includes('sag_'))
})

test('setup_noLegacyMedkbPath', () => {
  for (const file of ['sag-cli.mjs', 'setup.mjs', 'config.mjs']) {
    const src = fs.readFileSync(path.join(SCRIPT_DIR, file), 'utf8')
    assert.ok(!/D:[/\\]medkb/i.test(src), `${file} 不应包含旧的本机验证绝对路径`)
  }
  assert.equal(redactSagOutput(`x ${FAKE_KEY} y`), 'x sag_*** y')
})
