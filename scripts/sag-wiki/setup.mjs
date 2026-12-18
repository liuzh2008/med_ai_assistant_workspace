// 初始化三个隔离 SAG 实例：准备 Key（生产由环境变量注入）、启动 API、add KB、
// 写入非敏感配置（key 不落共享配置/不写日志）。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { loadConfig, INSTANCE_NAMES } from './config.mjs'
import { runSag as defaultRunSag } from './sag-cli.mjs'

const KEY_PATTERN = /API Key[：:]\s*(sag_[0-9a-f]+)/i

export function buildStartArgs(instance) {
  return ['api', 'start', '--host', instance.host, '--port', String(instance.port)]
}

export function buildAddArgs(instance) {
  return ['add', instance.kb]
}

export function parseApiKey(output) {
  const match = String(output ?? '').match(KEY_PATTERN)
  if (!match) throw new Error('未能从 sag api key create 输出解析 API Key')
  return match[1]
}

/** 只写端口/路径等非敏感字段；Key 由部署 secret/env 注入。 */
export function buildSharedConfig(instance, updatedAt = new Date()) {
  return {
    name: instance.name,
    host: instance.host,
    port: instance.port,
    dataDir: instance.store,
    kbRoot: instance.kb,
    keyEnv: instance.keyEnv,
    updatedAt: updatedAt.toISOString(),
  }
}

export function writeSharedConfig(config, instance, options = {}) {
  const { fsImpl = fs, updatedAt = new Date() } = options
  const target = instance.config || path.join(config.configDir || path.join(config.root, 'config'), `${instance.name}.json`)
  fsImpl.mkdirSync(path.dirname(target), { recursive: true })
  fsImpl.writeFileSync(target, `${JSON.stringify(buildSharedConfig(instance, updatedAt), null, 2)}\n`, 'utf8')
  return target
}

/**
 * 初始化一个实例。
 * 生产：env[SAG_<NAME>_KEY] 必填；本机验证传 allowLocalBootstrap 时才执行 key create。
 * 返回结果中的 createdKey 仅供调用方交给 secret 管理器，不写入日志/共享配置。
 */
export function initializeInstance(options) {
  const {
    config,
    name,
    env = process.env,
    runSag = defaultRunSag,
    allowLocalBootstrap = false,
    fsImpl = fs,
    now = new Date(),
  } = options
  const instance = config?.instances?.[name]
  if (!instance) throw new Error(`未知 SAG 实例：${name}`)

  let apiKey = typeof env?.[instance.keyEnv] === 'string' ? env[instance.keyEnv].trim() : ''
  let keySource = 'env'
  if (!apiKey) {
    if (!allowLocalBootstrap) {
      throw new Error(`缺少环境变量 ${instance.keyEnv}：生产 Key 必须由部署 secret/env 注入`)
    }
    const keyOutput = runSag(instance.store, ['api', 'key', 'create', '--name', `${name}-medkb`])
    apiKey = parseApiKey(keyOutput)
    keySource = 'created'
  }

  const startOutput = runSag(instance.store, buildStartArgs(instance))

  let addOutput = ''
  let addSkipped = false
  try {
    addOutput = runSag(instance.store, buildAddArgs(instance))
  } catch (error) {
    // 已加入过的 KB 重复 add 可能非零退出；由后续 list/check 核对，不在此处吞掉真实错误信息。
    addSkipped = true
    addOutput = String(error?.message ?? error).slice(0, 500)
  }

  const configPath = writeSharedConfig(config, instance, { fsImpl, updatedAt: now })

  return {
    name,
    configPath,
    startOutput,
    addOutput,
    addSkipped,
    keySource,
    createdKey: keySource === 'created' ? apiKey : undefined,
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(fileURLToPath(import.meta.url)).href
if (isMain) {
  try {
    const config = loadConfig()
    const allowLocalBootstrap = process.argv.includes('--bootstrap')
    for (const name of INSTANCE_NAMES) {
      const result = initializeInstance({ config, name, allowLocalBootstrap })
      console.log(
        `[sag-wiki] ${name}: key=${result.keySource}, start=ok, add=${result.addSkipped ? 'skipped' : 'ok'}, config=${result.configPath}`,
      )
    }
  } catch (error) {
    console.error(`[sag-wiki] 初始化失败：${error.message}`)
    process.exit(1)
  }
}
