// SAG CLI 调用封装：不使用 shell 拼字符串，路径与参数始终以 argv 数组传递。
// Windows 下 SAG_CLI 可指向 @zleap-ai/sag/bin/sag.cjs，由 node 直接执行；Linux 指向 sag。

import { spawnSync } from 'node:child_process'

const SAG_KEY_PATTERN = /sag_[0-9a-f]+/gi

export function resolveSagCli(env = process.env) {
  const cli = typeof env?.SAG_CLI === 'string' ? env.SAG_CLI.trim() : ''
  if (!cli) {
    throw new Error('SAG_CLI 未配置：请指向 SAG CLI 可执行文件（Windows 指向 sag.cjs，Linux 指向 sag）')
  }
  return cli
}

/** 构造 spawn 调用参数；.cjs/.js 由 node 执行，其余作为可执行文件。 */
export function buildSagCommand(cliPath, args, execPath = process.execPath) {
  if (!cliPath) throw new Error('SAG CLI 路径为空')
  if (!Array.isArray(args)) throw new Error('SAG 参数必须是数组')
  const lower = String(cliPath).toLowerCase()
  const normalizedArgs = args.map((item) => String(item))
  if (lower.endsWith('.cjs') || lower.endsWith('.js')) {
    return { command: execPath, args: [String(cliPath), ...normalizedArgs] }
  }
  return { command: String(cliPath), args: normalizedArgs }
}

/** 将可能出现在输出中的 SAG Key 脱敏，避免错误信息泄露密钥。 */
export function redactSagOutput(text) {
  return String(text ?? '').replace(SAG_KEY_PATTERN, 'sag_***')
}

/**
 * 调用 SAG CLI。
 * @param {string} store SAG_DATA_DIR（实例 store 目录）
 * @param {string[]} args CLI 参数数组
 * @param {{ env?: object, runner?: Function, cli?: string, timeout?: number }} [options]
 */
export function runSag(store, args, options = {}) {
  const { env = process.env, runner = spawnSync, timeout = 600_000 } = options
  if (!store || !String(store).trim()) throw new Error('SAG store 未提供：SAG_DATA_DIR 必须指向实例 store 目录')
  const cli = options.cli?.trim() || resolveSagCli(env)
  const { command, args: argv } = buildSagCommand(cli, args)

  const result = runner(command, argv, {
    env: { ...env, SAG_DATA_DIR: store },
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout,
  })

  if (result?.error) throw new Error(`sag ${args.join(' ')} 调用失败：${redactSagOutput(result.error.message)}`)
  const out = `${result?.stdout ?? ''}${result?.stderr ?? ''}`
  if (result?.status !== 0) {
    throw new Error(`sag ${args.join(' ')} 失败 (exit ${result?.status})：${redactSagOutput(out).slice(-800)}`)
  }
  return out
}
