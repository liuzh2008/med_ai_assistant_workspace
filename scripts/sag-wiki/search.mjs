// SAG HTTP 检索封装：mode 固定 fast（未配置决策模型时 deep 会返回 decision_not_configured），
// Key 只从部署 secret/env 读取；paths 必须是索引根内的完整目录。

import { loadConfig } from './config.mjs'

const MAX_ERROR_TEXT = 300

export function buildSearchRequest({ query, limit = 8, paths } = {}) {
  const q = typeof query === 'string' ? query.trim() : ''
  if (!q) throw new Error('检索 query 不能为空')
  const body = {
    query: q,
    mode: 'fast',
    limit: Number.isInteger(limit) && limit > 0 ? limit : 8,
  }
  if (paths !== undefined) {
    if (!Array.isArray(paths)) throw new Error('paths 必须是完整目录路径数组')
    if (paths.length > 0) body.paths = paths.map((item) => String(item))
  }
  return body
}

/**
 * 通过 SAG HTTP API 检索一个实例。
 * 缺失 Key 时直接抛错，不发起任何网络请求。
 */
export async function searchSag(config, name, options = {}, deps = {}) {
  const { env = process.env, fetchImpl = fetch } = deps
  const instance = config?.instances?.[name]
  if (!instance) throw new Error(`未知 SAG 实例：${name}`)

  const key = typeof env?.[instance.keyEnv] === 'string' ? env[instance.keyEnv].trim() : ''
  if (!key) throw new Error(`缺少环境变量 ${instance.keyEnv}，未发起 SAG 检索请求`)

  const body = buildSearchRequest(options)
  const url = `http://${instance.host}:${instance.port}/v1/search`
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`SAG ${response.status}: ${String(text).slice(0, MAX_ERROR_TEXT)}`)
  }
  return JSON.parse(text)
}

export function loadSearchConfig(env = process.env) {
  return loadConfig(env)
}
