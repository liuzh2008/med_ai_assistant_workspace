#!/usr/bin/env node
/**
 * 测量 DSH 实例“处理完一个任务 -> 关闭 -> 重启”的耗时。
 *
 * 流程：
 *   1. 用全新 DSH_HOME 启动编译版 DSH Web，记录首次启动耗时；
 *   2. 运行一个单 session 任务（read info.txt 并回答），等待 turn/end；
 *   3. 终止旧实例并测量关闭耗时；
 *   4. 用同一个 DSH_HOME 反复启动/就绪/关闭 N 次，记录：
 *        - spawn -> dsh web URL 打印（服务就绪）
 *        - spawn -> 认证 + session/list 成功（API 可用）
 *        - 每次关闭耗时
 *     同时确认已完成的任务 session 仍可列出、但 agentAvailable=false（旧 Agent 已随进程释放）。
 *
 * 前置条件：
 *   - 本机 NInfer 可用；环境变量 NINFER_GATEWAY_KEY 已设置；
 *   - DSH checkout 已构建（apps/cli/lib/bin.js 存在）；
 *   - 端口未被占用。
 *
 * 用法：
 *   $env:NINFER_GATEWAY_KEY = '<本地 key>'
 *   node scripts/dsh-verify/measure-restart-latency.mjs
 *
 * 可选环境变量：
 *   DSH_VERIFY_CHECKOUT   DSH checkout，默认本机开发 checkout
 *   DSH_RESTART_PORT      端口，默认 3097
 *   DSH_RESTART_TRIALS    重启测量次数，默认 5
 *   DSH_RESTART_HOME      指定已存在的 DSH_HOME（默认创建临时目录并在结束后删除）
 */

import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
const port = Number(process.env.DSH_RESTART_PORT ?? 3097)
const trials = Number(process.env.DSH_RESTART_TRIALS ?? 5)
const probeScript = fileURLToPath(new URL('./verify-single-session.mjs', import.meta.url))
const overlayPath = fileURLToPath(new URL('./local-ninfer-overlay.yml', import.meta.url))
const binPath = join(checkout, 'apps', 'cli', 'lib', 'bin.js')

if (!existsSync(binPath)) throw new Error(`DSH compiled entry not found: ${binPath}`)
if (!existsSync(overlayPath)) throw new Error(`overlay not found: ${overlayPath}`)
if (!process.env.NINFER_GATEWAY_KEY) throw new Error('NINFER_GATEWAY_KEY is not set')
if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`invalid port: ${port}`)
if (!Number.isInteger(trials) || trials < 1) throw new Error(`invalid trials: ${trials}`)

const ownHome = process.env.DSH_RESTART_HOME === undefined
const dshHome = process.env.DSH_RESTART_HOME ?? mkdtempSync(join(tmpdir(), 'dsh-restart-home-'))
const env = {
  ...process.env,
  DSH_HOME: dshHome,
  DSH_PERMISSION_MODE: 'danger-full-access',
  DSH_TELEMETRY_DISABLED: '1',
}
const dshArgs = [
  binPath,
  '--profile', 'web',
  '--patch', overlayPath,
  '--port', String(port),
  '--no-open',
  '--host', '127.0.0.1',
]

let activeChild

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const redact = (text) => String(text).replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]')
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits

function startDsh() {
  const track = { startPerf: performance.now(), child: undefined, url: undefined, urlReadyMs: undefined, output: '' }
  const child = spawn(process.execPath, dshArgs, {
    cwd: checkout,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  track.child = child
  activeChild = child
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* ignore */ }
      reject(new Error(`DSH ready timeout after 60s\n${redact(track.output).slice(-2000)}`))
    }, 60_000)
    const onData = (chunk) => {
      track.output += chunk.toString()
      if (track.output.length > 200_000) track.output = track.output.slice(-100_000)
      if (settled) return
      const match = /dsh web: (http:\/\/\S+)/.exec(track.output)
      if (match === null) return
      settled = true
      clearTimeout(timer)
      track.url = match[1]
      track.urlReadyMs = performance.now() - track.startPerf
      resolve(track)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.once('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`DSH exited before ready (code=${code}, signal=${signal})\n${redact(track.output).slice(-2000)}`))
    })
  })
}

function stopDsh(track) {
  const { child } = track
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ ms: 0, alreadyExited: true })
  }
  return new Promise((resolve, reject) => {
    const stopStart = performance.now()
    const timer = setTimeout(() => {
      reject(new Error(`DSH stop timeout after 10s (pid=${child.pid})`))
    }, 10_000)
    child.once('exit', () => {
      clearTimeout(timer)
      activeChild = undefined
      resolve({ ms: performance.now() - stopStart, alreadyExited: false })
    })
    const sent = child.kill()
    if (!sent) {
      clearTimeout(timer)
      reject(new Error(`could not signal DSH pid=${child.pid}`))
    }
  })
}

function canListen() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true))
    })
  })
}

async function waitForPortFree() {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (await canListen()) return
    await sleep(100)
  }
  throw new Error(`port ${port} did not become free`)
}

async function authenticate(url) {
  const response = await fetch(url, { redirect: 'manual' })
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')]
  const cookie = values.filter(Boolean).map(value => String(value).split(';', 1)[0]).join('; ')
  await response.arrayBuffer().catch(() => undefined)
  if (response.status !== 303 || !cookie) throw new Error(`token exchange failed: HTTP ${response.status}`)
  return { origin: new URL(url).origin, cookie }
}

async function rpc(origin, cookie, method, args) {
  const response = await fetch(`${origin}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      type: 'client-request',
      rpcId: `restart-bench-${randomUUID()}`,
      method,
      payload: { args },
    }),
  })
  const raw = await response.text()
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}: ${raw.slice(0, 300)}`)
  let body
  try { body = JSON.parse(raw) } catch { throw new Error(`${method}: non-JSON response`) }
  if (!body.result?.ok) throw new Error(`${method} failed: ${JSON.stringify(body.result?.error ?? body)}`)
  return body.result.value
}

async function apiReady(track) {
  const authStart = performance.now()
  const { origin, cookie } = await authenticate(track.url)
  const authMs = performance.now() - authStart
  const listStart = performance.now()
  const list = await rpc(origin, cookie, 'session/list', { _request: {} })
  const listMs = performance.now() - listStart
  return {
    origin,
    cookie,
    authMs,
    listMs,
    apiReadyMs: performance.now() - track.startPerf,
    items: list.items,
  }
}

function runProbe(url) {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const child = spawn(process.execPath, [probeScript], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DSH_VERIFY_URL: url,
        DSH_VERIFY_LABEL: 'TASK',
        DSH_VERIFY_CHECKOUT: checkout,
        DSH_VERIFY_TIMEOUT_MS: '240000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      reject(new Error(`single-session probe timeout after 240s\n${redact(err).slice(-2000)}`))
    }, 240_000)
    child.stdout.on('data', chunk => { out += chunk.toString() })
    child.stderr.on('data', chunk => { err += chunk.toString() })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`single-session probe exited ${code}\nstdout:\n${redact(out).slice(-2000)}\nstderr:\n${redact(err).slice(-2000)}`))
        return
      }
      let report
      try { report = JSON.parse(out.trim()) } catch (error) {
        reject(new Error(`single-session probe JSON parse failed: ${String(error)}\n${redact(out).slice(-1000)}`))
        return
      }
      if (report.pass !== true) {
        reject(new Error(`single-session probe reported failure: ${JSON.stringify(report).slice(0, 1000)}`))
        return
      }
      resolve({ ...report, wallMs: performance.now() - started })
    })
  })
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const count = sorted.length
  const mean = sorted.reduce((sum, value) => sum + value, 0) / count
  const median = count % 2 === 1
    ? sorted[(count - 1) / 2]
    : (sorted[count / 2 - 1] + sorted[count / 2]) / 2
  return {
    count,
    min: round(sorted[0]),
    median: round(median),
    mean: round(mean),
    max: round(sorted[count - 1]),
    values: sorted.map(value => round(value)),
  }
}

async function main() {
  const dshVersion = JSON.parse(readFileSync(join(checkout, 'apps', 'cli', 'package.json'), 'utf8')).version
  const cold = await startDsh()
  const coldApi = await apiReady(cold)
  console.error(`cold start ready: url=${round(cold.urlReadyMs)}ms api=${round(coldApi.apiReadyMs)}ms`)

  const task = await runProbe(cold.url)
  console.error(`task done: turn=${round(task.turnDurationMs)}ms probeWall=${round(task.wallMs)}ms`)

  const initialStop = await stopDsh(cold)
  await waitForPortFree()
  console.error(`old instance stopped: ${round(initialStop.ms)}ms`)

  const restarts = []
  for (let index = 0; index < trials; index += 1) {
    await waitForPortFree()
    const instance = await startDsh()
    const api = await apiReady(instance)
    const taskSession = api.items.find(item => item.sessionId === task.sessionId)
    const entry = {
      trial: index + 1,
      urlReadyMs: round(instance.urlReadyMs),
      apiReadyMs: round(api.apiReadyMs),
      authMs: round(api.authMs),
      listMs: round(api.listMs),
      stopMs: null,
      sessionCount: api.items.length,
      taskSessionListed: taskSession !== undefined,
      taskSessionAgentAvailable: taskSession?.agentAvailable ?? null,
      taskSessionRunning: taskSession?.running ?? null,
    }
    const stop = await stopDsh(instance)
    entry.stopMs = round(stop.ms)
    restarts.push(entry)
    console.error(`restart ${index + 1}: url=${entry.urlReadyMs}ms api=${entry.apiReadyMs}ms stop=${entry.stopMs}ms taskSessionAgentAvailable=${entry.taskSessionAgentAvailable}`)
  }
  await waitForPortFree()

  const urlReadyStats = summarize(restarts.map(item => item.urlReadyMs))
  const apiReadyStats = summarize(restarts.map(item => item.apiReadyMs))
  const stopStats = summarize(restarts.map(item => item.stopMs))

  if (ownHome) rmSync(dshHome, { recursive: true, force: true })

  console.log(JSON.stringify({
    environment: {
      dshVersion,
      nodeVersion: process.version,
      platform: process.platform,
      checkout,
      port,
      trials,
      sameDshHomeReused: true,
      dshHomeCreatedFresh: ownHome,
      overlayPath,
      model: 'local-ninfer/qwen4-35b-a3b',
      note: 'DSH host time only; local NInfer and probe-client process time are not included in restart timings',
    },
    coldStart: {
      urlReadyMs: round(cold.urlReadyMs),
      apiReadyMs: round(coldApi.apiReadyMs),
      authMs: round(coldApi.authMs),
      listMs: round(coldApi.listMs),
    },
    task: {
      pass: task.pass,
      sessionId: task.sessionId,
      turnDurationMs: task.turnDurationMs,
      probeWallMs: round(task.wallMs),
      toolCalls: task.toolCalls,
      toolResults: task.toolResults,
      events: task.events,
    },
    stopAfterTaskMs: round(initialStop.ms),
    totalStopThenReadyFirstMs: round(initialStop.ms + restarts[0]?.urlReadyMs),
    restarts,
    summary: {
      urlReadyMs: urlReadyStats,
      apiReadyMs: apiReadyStats,
      stopMs: stopStats,
    },
  }, null, 2))
}

try {
  await main()
} catch (error) {
  console.error('restart benchmark failed:', error?.stack ?? error)
  process.exitCode = 1
} finally {
  if (activeChild !== undefined) {
    try { activeChild.kill() } catch { /* ignore */ }
  }
  if (ownHome) {
    try { rmSync(dshHome, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}
