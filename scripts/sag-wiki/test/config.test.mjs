import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  INSTANCE_NAMES,
  loadConfig,
  resolveInstancePaths,
  validateInstancePath,
} from '../config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT_DIR = path.resolve(HERE, '..')

function readSource(name) {
  return fs.readFileSync(path.join(SCRIPT_DIR, name), 'utf8')
}

test('loadConfig_missingRoot_throws', () => {
  assert.throws(() => loadConfig({}), /SAG_WIKI_ROOT/)
  assert.throws(() => loadConfig({ SAG_WIKI_ROOT: '   ' }), /SAG_WIKI_ROOT/)
})

test('loadConfig_resolvesThreeInstances', () => {
  const root = path.join(os.tmpdir(), 'sag-wiki-config-test')
  const cfg = loadConfig({ SAG_WIKI_ROOT: root })

  assert.deepEqual(Object.keys(cfg.instances).sort(), [...INSTANCE_NAMES].sort())
  for (const name of INSTANCE_NAMES) {
    const inst = cfg.instances[name]
    assert.equal(inst.store, path.join(root, 'instances', name, 'store'))
    assert.equal(inst.kb, path.join(root, 'instances', name, 'kb'))
    assert.equal(inst.config, path.join(root, 'config', `${name}.json`))
    assert.equal(inst.keyEnv, `SAG_${name.toUpperCase()}_KEY`)
    assert.equal(typeof inst.port, 'number')
  }
  assert.equal(cfg.staging, path.join(root, 'staging'))
  assert.equal(cfg.archive, path.join(root, 'archive'))
})

test('loadConfig_noLegacyMedkbPath', () => {
  const src = readSource('config.mjs')
  assert.ok(!/D:[/\\]medkb/i.test(src), 'config.mjs 不应包含旧的本机验证绝对路径')
  assert.throws(
    () => loadConfig({ SAG_WIKI_ROOT: ['D:', 'medkb', 'data'].join('/') }),
    /旧的本机验证目录/,
  )
})

test('validateInstancePath_usesSagWikiRoot', () => {
  const root = path.join(os.tmpdir(), 'sag-wiki-validate-test')
  const cfg = loadConfig({ SAG_WIKI_ROOT: root })

  assert.equal(validateInstancePath(cfg, 'patient', 'kb'), path.join(root, 'instances', 'patient', 'kb'))
  assert.equal(validateInstancePath(cfg, 'guidelines', 'store'), path.join(root, 'instances', 'guidelines', 'store'))
  assert.throws(() => validateInstancePath(cfg, 'unknown', 'kb'), /未知 SAG 实例/)
  assert.throws(() => validateInstancePath(cfg, 'patient', 'unknown'), /不存在路径字段/)
  const broken = { root, instances: { patient: { kb: path.join(os.tmpdir(), 'outside-root', 'kb') } } }
  assert.throws(() => validateInstancePath(broken, 'patient', 'kb'), /不在 SAG_WIKI_ROOT 下/)
})

test('config_rootWithSpaces_resolves', () => {
  const root = path.join(os.tmpdir(), 'SAG Wiki Root 含 空格')
  const cfg = loadConfig({ SAG_WIKI_ROOT: root })

  assert.equal(cfg.root, path.resolve(root))
  assert.equal(cfg.instances.patient.kb, path.join(path.resolve(root), 'instances', 'patient', 'kb'))
  assert.ok(cfg.instances.habits.store.includes('SAG Wiki Root 含 空格'))
})

test('resolveInstancePaths_unknownInstance_throws', () => {
  assert.throws(() => resolveInstancePaths('/tmp/root', 'student'), /未知 SAG 实例/)
})
