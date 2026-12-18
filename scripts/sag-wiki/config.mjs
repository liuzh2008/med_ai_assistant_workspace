// SAG-Wiki 数据根与三实例配置解析（仅从部署注入的环境变量读取路径）
// 约定：所有 store/KB/config/staging/archive 都位于 SAG_WIKI_ROOT 下，
// 不在脚本里硬编码任何本机验证路径。

import path from 'node:path'

export const INSTANCE_NAMES = Object.freeze(['patient', 'guidelines', 'habits'])

const INSTANCE_DEFAULTS = Object.freeze({
  patient: { portEnv: 'SAG_PATIENT_PORT', port: 24683, keyEnv: 'SAG_PATIENT_KEY' },
  guidelines: { portEnv: 'SAG_GUIDELINES_PORT', port: 24685, keyEnv: 'SAG_GUIDELINES_KEY' },
  habits: { portEnv: 'SAG_HABITS_PORT', port: 24684, keyEnv: 'SAG_HABITS_KEY' },
})

function parsePort(raw, envName, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${envName} 端口非法：${raw}（应为 1-65535 的整数）`)
  }
  return port
}

/**
 * 解析单个实例在 SAG_WIKI_ROOT 下的固定布局。
 * 纯函数，不做存在性检查（配置读取阶段不依赖磁盘状态）。
 */
export function resolveInstancePaths(root, name) {
  const defaults = INSTANCE_DEFAULTS[name]
  if (!defaults) throw new Error(`未知 SAG 实例：${name}`)
  const base = path.join(root, 'instances', name)
  return {
    name,
    store: path.join(base, 'store'),
    kb: path.join(base, 'kb'),
    config: path.join(root, 'config', `${name}.json`),
  }
}

/**
 * 校验实例路径仍在 SAG_WIKI_ROOT 之下，返回解析后的绝对路径。
 * 用于防止配置被误写到旧的本机验证目录或数据根之外。
 */
export function validateInstancePath(config, name, area = 'kb') {
  const instance = config?.instances?.[name]
  if (!instance) throw new Error(`未知 SAG 实例：${name}`)
  const target = instance[area]
  if (!target) throw new Error(`实例 ${name} 不存在路径字段：${area}`)
  const rootAbs = path.resolve(config.root)
  const targetAbs = path.resolve(target)
  if (targetAbs !== rootAbs && !targetAbs.startsWith(rootAbs + path.sep)) {
    throw new Error(`实例 ${name} 的 ${area} 路径不在 SAG_WIKI_ROOT 下：${targetAbs}`)
  }
  return targetAbs
}

/**
 * 从环境变量加载数据根与三实例配置。
 * SAG_WIKI_ROOT 必填；缺失时快速失败并给出可定位的错误。
 */
export function loadConfig(env = process.env) {
  const rawRoot = typeof env?.SAG_WIKI_ROOT === 'string' ? env.SAG_WIKI_ROOT.trim() : ''
  if (!rawRoot) {
    throw new Error(
      'SAG_WIKI_ROOT 未设置：必须由主服务器部署注入 SAG 数据根（例如 <部署根>/data/sag-wiki），不支持脚本内默认值',
    )
  }
  if (rawRoot.includes('\0')) throw new Error('SAG_WIKI_ROOT 含非法字符')
  const root = path.resolve(rawRoot)
  // 旧的本机验证目录不允许继续作为生产数据根（内部只做路径段判断，不内嵌绝对路径）。
  const normalized = root.replace(/\\/g, '/').toLowerCase()
  if (normalized.includes('/medkb/data')) {
    throw new Error('SAG_WIKI_ROOT 不能指向旧的本机验证目录，请由部署注入正式数据根')
  }

  const host = (typeof env.SAG_HOST === 'string' && env.SAG_HOST.trim()) || '127.0.0.1'
  const instances = {}
  for (const name of INSTANCE_NAMES) {
    const defaults = INSTANCE_DEFAULTS[name]
    instances[name] = {
      ...resolveInstancePaths(root, name),
      host,
      port: parsePort(env[defaults.portEnv], defaults.portEnv, defaults.port),
      keyEnv: defaults.keyEnv,
    }
  }

  return {
    root,
    instances,
    staging: path.join(root, 'staging'),
    archive: path.join(root, 'archive'),
    configDir: path.join(root, 'config'),
  }
}
