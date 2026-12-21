/**
 * DSH 模型网关配置加载、校验与上下文估算。
 *
 * 模型参数（maxTokens、contextWindow、provider/baseURL、API Key 环境变量）全部
 * 属于本文件加载的模型配置；Prompt 模板与业务模板不承载这些参数。
 */

import fs from 'node:fs';

export class ConfigError extends Error {}

export const DEFAULT_LIMITS = Object.freeze({
  queueTimeoutMs: 60000,
  headersTimeoutMs: 30000,
  responseTimeoutMs: 600000,
  streamIdleTimeoutMs: 900000,
  healthCheckIntervalMs: 10000,
  healthCheckTimeoutMs: 3000,
  unhealthyThreshold: 1,
  healthyThreshold: 1,
  maxAttempts: 2,
  maxQueueLength: 1000,
  maxQueuedRequests: 1000,
  maxQueuedBytes: 64 * 1024 * 1024,
});

export const DEFAULT_SERVER = Object.freeze({
  host: '127.0.0.1',
  port: 3290,
  maxBodyBytes: 4 * 1024 * 1024,
});

export const DEFAULT_PRIORITIES = Object.freeze({
  high: Object.freeze({ level: 0 }),
  normal: Object.freeze({ level: 1 }),
  low: Object.freeze({ level: 2 }),
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requirePositiveInteger(value, label) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new ConfigError(`${label} 必须是正整数`);
  }
  return value;
}

function requireNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new ConfigError(`${label} 必须是非负整数`);
  }
  return value;
}

function normalizeDefaults(raw) {
  const input = raw === undefined ? {} : raw;
  if (!isObject(input)) throw new ConfigError('defaults 必须是对象');
  const defaults = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (input[key] === undefined) continue;
    if ([
      'unhealthyThreshold',
      'healthyThreshold',
      'maxAttempts',
      'healthCheckIntervalMs',
      'healthCheckTimeoutMs',
    ].includes(key)) {
      defaults[key] = requirePositiveInteger(input[key], `defaults.${key}`);
    } else {
      defaults[key] = requireNonNegativeInteger(input[key], `defaults.${key}`);
    }
  }
  return defaults;
}

function normalizeServer(raw) {
  const input = raw === undefined ? {} : raw;
  if (!isObject(input)) throw new ConfigError('server 必须是对象');
  const server = { ...DEFAULT_SERVER };
  if (input.host !== undefined) {
    if (typeof input.host !== 'string' || !input.host.trim()) {
      throw new ConfigError('server.host 必须是非空字符串');
    }
    server.host = input.host.trim();
  }
  if (input.port !== undefined) {
    if (!Number.isInteger(input.port) || input.port < 0 || input.port > 65535) {
      throw new ConfigError('server.port 必须是 0-65535 的整数');
    }
    server.port = input.port;
  }
  if (input.maxBodyBytes !== undefined) {
    server.maxBodyBytes = requirePositiveInteger(input.maxBodyBytes, 'server.maxBodyBytes');
  }
  return server;
}

function normalizePriorities(raw) {
  const input = raw === undefined ? DEFAULT_PRIORITIES : raw;
  if (!isObject(input)) throw new ConfigError('priorities 必须是对象');
  const entries = Object.entries(input);
  if (entries.length === 0) throw new ConfigError('priorities 不能为空');
  const result = Object.create(null);
  const levels = new Set();
  for (const [name, value] of entries) {
    if (!name.trim()) throw new ConfigError('priority 名称不能为空');
    if (!isObject(value)) throw new ConfigError(`priorities.${name} 必须是对象`);
    const level = value.level;
    if (!Number.isInteger(level) || level < 0) {
      throw new ConfigError(`priorities.${name}.level 必须是非负整数`);
    }
    if (levels.has(level)) {
      throw new ConfigError(`priorities 中存在重复 level ${level}`);
    }
    levels.add(level);
    result[name] = { level };
  }
  return result;
}

function normalizePool(raw, index, { priorities, defaults }) {
  if (!isObject(raw)) throw new ConfigError(`pools[${index}] 必须是对象`);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) throw new ConfigError(`pools[${index}].id 不能为空`);
  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (!model) throw new ConfigError(`pools[${index}].model 不能为空`);
  const contextWindow = requirePositiveInteger(raw.contextWindow, `pools[${index}].contextWindow`);
  const maxTokens = requirePositiveInteger(raw.maxTokens, `pools[${index}].maxTokens`);
  if (contextWindow < maxTokens) {
    throw new ConfigError(`pools[${index}] 的 contextWindow 不能小于 maxTokens`);
  }
  const maxTokensPolicy = raw.maxTokensPolicy === undefined ? 'enforce' : raw.maxTokensPolicy;
  if (!['enforce', 'default'].includes(maxTokensPolicy)) {
    throw new ConfigError(`pools[${index}].maxTokensPolicy 只能是 enforce 或 default`);
  }
  const quotasInput = raw.quotas === undefined ? {} : raw.quotas;
  if (!isObject(quotasInput)) throw new ConfigError(`pools[${index}].quotas 必须是对象`);
  for (const name of Object.keys(quotasInput)) {
    if (!Object.hasOwn(priorities, name)) {
      throw new ConfigError(`pools[${index}].quotas 引用了未定义的优先级 ${name}`);
    }
  }
  const quotas = Object.create(null);
  for (const name of Object.keys(priorities)) {
    const quotaInput = Object.hasOwn(quotasInput, name) ? quotasInput[name] : {};
    if (!isObject(quotaInput)) throw new ConfigError(`pools[${index}].quotas.${name} 必须是对象`);
    const maxConcurrent = (quotaInput.maxConcurrent === undefined || quotaInput.maxConcurrent === null)
      ? null
      : requireNonNegativeInteger(quotaInput.maxConcurrent, `pools[${index}].quotas.${name}.maxConcurrent`);
    const maxQueued = quotaInput.maxQueued === undefined
      ? defaults.maxQueueLength
      : requireNonNegativeInteger(quotaInput.maxQueued, `pools[${index}].quotas.${name}.maxQueued`);
    quotas[name] = { maxConcurrent, maxQueued };
  }
  return { id, model, contextWindow, maxTokens, maxTokensPolicy, quotas };
}

function normalizeNode(raw, index, { pools }) {
  if (!isObject(raw)) throw new ConfigError(`nodes[${index}] 必须是对象`);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) throw new ConfigError(`nodes[${index}].id 不能为空`);
  const poolId = typeof raw.pool === 'string' ? raw.pool.trim() : '';
  if (!poolId) throw new ConfigError(`nodes[${index}].pool 不能为空`);
  const pool = pools.find((item) => item.id === poolId);
  if (!pool) throw new ConfigError(`nodes[${index}] 引用了不存在的模型池 ${poolId}`);
  if (typeof raw.baseURL !== 'string' || !raw.baseURL.trim()) {
    throw new ConfigError(`nodes[${index}].baseURL 不能为空`);
  }
  let baseURL;
  try {
    baseURL = new URL(raw.baseURL.trim());
  } catch {
    throw new ConfigError(`nodes[${index}].baseURL 不是合法 URL`);
  }
  if (!['http:', 'https:'].includes(baseURL.protocol)) {
    throw new ConfigError(`nodes[${index}].baseURL 只支持 http/https`);
  }
  if (baseURL.search || baseURL.hash) {
    throw new ConfigError(`nodes[${index}].baseURL 不能包含查询串或片段`);
  }
  const maxConcurrency = raw.maxConcurrency === undefined
    ? 1
    : requirePositiveInteger(raw.maxConcurrency, `nodes[${index}].maxConcurrency`);
  const weight = raw.weight === undefined ? 1 : raw.weight;
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
    throw new ConfigError(`nodes[${index}].weight 必须是正数`);
  }
  const contextWindow = raw.contextWindow === undefined
    ? pool.contextWindow
    : requirePositiveInteger(raw.contextWindow, `nodes[${index}].contextWindow`);
  if (raw.model !== undefined) {
    if (typeof raw.model !== 'string' || !raw.model.trim()) {
      throw new ConfigError(`nodes[${index}].model 不能为空`);
    }
    if (raw.model.trim() !== pool.model) {
      throw new ConfigError(
        `nodes[${index}].model 必须与模型池 ${pool.id} 的模型一致；不同模型请配置独立模型池`,
      );
    }
  }
  const model = pool.model;
  const healthPath = raw.healthPath === undefined ? '/models' : raw.healthPath;
  const upstreamPath = raw.upstreamPath === undefined ? '/chat/completions' : raw.upstreamPath;
  if (typeof healthPath !== 'string' || !healthPath.startsWith('/')) {
    throw new ConfigError(`nodes[${index}].healthPath 必须以 / 开头`);
  }
  if (typeof upstreamPath !== 'string' || !upstreamPath.startsWith('/')) {
    throw new ConfigError(`nodes[${index}].upstreamPath 必须以 / 开头`);
  }
  if (raw.apiKeyEnv !== undefined && raw.apiKeyEnv !== null && typeof raw.apiKeyEnv !== 'string') {
    throw new ConfigError(`nodes[${index}].apiKeyEnv 必须是字符串`);
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    throw new ConfigError(`nodes[${index}].enabled 必须是布尔值`);
  }
  return {
    id,
    poolId,
    baseURL: raw.baseURL.trim().replace(/\/+$/, ''),
    model: model.trim(),
    contextWindow,
    apiKeyEnv: raw.apiKeyEnv || null,
    healthPath,
    upstreamPath,
    maxConcurrency,
    weight,
    enabled: raw.enabled !== false,
  };
}

/**
 * 校验并补全原始配置对象，返回可序列化的规范化配置。
 */
export function normalizeConfig(raw) {
  if (!isObject(raw)) throw new ConfigError('配置必须是 JSON 对象');
  const server = normalizeServer(raw.server);
  const defaults = normalizeDefaults(raw.defaults);
  const priorities = normalizePriorities(raw.priorities);
  const defaultPriority = raw.defaultPriority === undefined ? 'normal' : raw.defaultPriority;
  if (typeof defaultPriority !== 'string' || !Object.hasOwn(priorities, defaultPriority)) {
    throw new ConfigError('defaultPriority 必须是已定义的优先级');
  }
  if (!Array.isArray(raw.pools) || raw.pools.length === 0) {
    throw new ConfigError('pools 必须是非空数组');
  }
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    throw new ConfigError('nodes 必须是非空数组');
  }
  const pools = [];
  const poolIds = new Set();
  raw.pools.forEach((pool, index) => {
    const normalized = normalizePool(pool, index, { priorities, defaults });
    if (poolIds.has(normalized.id)) throw new ConfigError(`模型池 id 重复：${normalized.id}`);
    poolIds.add(normalized.id);
    pools.push(normalized);
  });
  const nodes = [];
  const nodeIds = new Set();
  raw.nodes.forEach((node, index) => {
    const normalized = normalizeNode(node, index, { pools });
    if (nodeIds.has(normalized.id)) throw new ConfigError(`节点 id 重复：${normalized.id}`);
    nodeIds.add(normalized.id);
    nodes.push(normalized);
  });
  const models = new Map();
  for (const pool of pools) {
    if (models.has(pool.model)) throw new ConfigError(`多个模型池声明了同一模型：${pool.model}`);
    models.set(pool.model, pool.id);
  }
  return { server, defaults, defaultPriority, priorities, pools, nodes };
}

export function loadConfigFile(filePath, { env = process.env } = {}) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new ConfigError(`无法读取配置文件 ${filePath}：${error.message}`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ConfigError(`配置文件不是合法 JSON：${filePath}`);
  }
  const config = normalizeConfig(raw);
  // 预留 env 参数：API Key 在请求时解析，不在加载时打印或写入配置。
  void env;
  return config;
}

export function findPoolByModel(config, model) {
  return config.pools.find((pool) => pool.model === model) || null;
}

export function findNode(config, nodeId) {
  return config.nodes.find((node) => node.id === nodeId) || null;
}

export function getDefaultTimeout(config, name) {
  const value = config.defaults[name];
  if (!Number.isFinite(value)) throw new ConfigError(`未知默认配置：${name}`);
  return value;
}

const CJK_PATTERN = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u;

/**
 * 粗略估算文本 token：CJK 字符按 1 token，其他字符按 4 字符 1 token。
 * 只用于上下文边界保护，不作为精确计费依据。
 */
export function estimateTextTokens(text) {
  if (typeof text !== 'string' || !text) return 0;
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (CJK_PATTERN.test(char)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.ceil(other / 4);
}

function countValueTokens(value) {
  if (typeof value === 'string') return estimateTextTokens(value);
  if (Array.isArray(value)) {
    return value.reduce((total, item) => total + countValueTokens(item), 0);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((total, item) => total + countValueTokens(item), 0);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return estimateTextTokens(String(value));
  }
  return 0;
}

export function estimateInputTokens(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  let total = messages.length * 4;
  total += countValueTokens(messages);
  if (body.tools !== undefined) total += countValueTokens(body.tools);
  if (body.tool_choice !== undefined) total += countValueTokens(body.tool_choice);
  return total;
}
