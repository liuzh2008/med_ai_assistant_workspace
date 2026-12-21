#!/usr/bin/env node
/**
 * 测量“热备 DSH 实例加载已有 session”的耗时。
 *
 * 场景：
 *   A：活跃 DSH（端口 3097，独立 DSH_HOME_A）
 *   B：已启动、已认证的空闲热备（端口 3099，独立 DSH_HOME_B）
 *   A 完成一个 read 任务后保持运行；把 A 的 session 日志复制到 B 的 DSH_HOME；
 *   在 B 上测量：
 *     1. 复制 session 目录耗时；
 *     2. 热备运行中通过 session/list 发现新 session 的耗时；
 *     3. session/follow 读取历史快照的耗时；
 *     4. 通过 session/selectModel（同模型）触发 Agent 恢复的耗时；
 *     5. 另一份 session 冷恢复时，不先调用 list/follow，直接触发 Agent 恢复的耗时。
 *
 * 说明：
 *   - Web API 没有显式的 session/load 或 session/resume 方法；Prompt 会隐式触发
 *     Agent 恢复。selectModel 是一个不启动模型推理、但会调用 resolveAgent 的操作，
 *     因此用来隔离“加载 session”的时间。
 *   - 本测试使用本地 NInfer overlay，不包含生产 SAG/MCP/技能加载；也不含模型推理时间。
 *   - B 使用独立 DSH_HOME；本测试通过复制 session 日志模拟历史转移。
 *
 * 用法：
 *   $env:NINFER_GATEWAY_KEY = '<本地 key>'
 *   node scripts/dsh-verify/measure-standby-session-load.mjs
 *
 * 可选环境变量：DSH_VERIFY_CHECKOUT、DSH_LOAD_ACTIVE_PORT、DSH_LOAD_STANDBY_PORT。
 */

import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
const activePort = Number(process.env.DSH_LOAD_ACTIVE_PORT ?? 3097)
const standbyPort = Number(process.env.DSH_LOAD_STANDBY_PORT ?? 3099)
const probeScript = fileURLToPath(new URL('./verify-single-session.mjs', import.meta.url))
const overlayPath = fileURLToPath(new URL('./local-ninfer-overlay.yml', import.meta.url))
const binPath = join(checkout, 'apps', 'cli', 'lib', 'bin.js')
const provider = 'local-ninfer'
const model = 'qwen4-35b-a3b'

if (!existsSync(binPath)) throw new Error(`DSH compiled entry not found: ${binPath}`)
if (!existsSync(overlayPath)) throw new Error(`overlay not found: ${overlayPath}`)
if (!process.env.NINFER_GATEWAY_KEY) throw new Error('NINFER_GATEWAY_KEY is not set')
if (activePort === standbyPort) throw new Error('active and standby ports must differ')
for (const value of [activePort, standbyPort]) {
  if (!Number.isInteger(value) || value <= 0 || value > 65535) throw new Error(`invalid port: ${value}`)
}

const require = createRequire(join(checkout, 'apps', 'web', 'package.json'))
const WebSocket = require('ws')
const root = mkdtempSync(join(tmpdir(), 'dsh-standby-load-'))
const homeA = join(root, 'home-a')
const homeB = join(root, 'home-b')
mkdirSync(homeA, { recursive: true })
mkdirSync(homeB, { recursive: true })
const recreatedWorkspaces = []
const children = new Set()

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits
const redact = (text) => String(text).replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]')

function startDsh(port, home, label) {
  const env = {
    ...process.env,
    DSH_HOME: home,
    DSH_PERMISSION_MODE: 'danger-full-access',
    DSH_TELEMETRY_DISABLED: '1',
  }
  const args = [
    binPath,
    '--profile', 'web',
    '--patch', overlayPath,
    '--port', String(port),
    '--no-open',
    '--host', '127.0.0.1',
  ]
  const track = {
    label,
    port,
    home,
    startPerf: performance.now(),
    child: undefined,
    url: undefined,
    urlReadyMs: undefined,
    output: '',
  }
  const child = spawn(process.execPath, args, {
    cwd: checkout,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  track.child = child
  children.add(child)
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* ignore */ }
      reject(new Error(`${label} ready timeout\n${redact(track.output).slice(-2000)}`))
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
      children.delete(child)
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`${label} exited before ready (code=${code}, signal=${signal})\n${redact(track.output).slice(-2000)}`))
    })
  })
}

function stopDsh(track) {
  const { child } = track
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve({ ms: 0, alreadyExited: true })
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const timer = setTimeout(() => reject(new Error(`stop timeout for ${track.label}`)), 10_000)
    child.once('exit', () => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ ms: performance.now() - started, alreadyExited: false })
    })
    if (!child.kill()) {
      clearTimeout(timer)
      reject(new Error(`could not stop ${track.label}`))
    }
  })
}

async function authenticate(launchUrl) {
  const response = await fetch(launchUrl, { redirect: 'manual' })
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')]
  const cookie = values.filter(Boolean).map(value => String(value).split(';', 1)[0]).join('; ')
  await response.arrayBuffer().catch(() => undefined)
  if (response.status !== 303 || !cookie) throw new Error(`token exchange failed: HTTP ${response.status}`)
  const origin = new URL(launchUrl).origin
  return { origin, cookie, wsUrl: `${origin.replace(/^http/u, 'ws')}/api/remote.mux` }
}

async function rpc(api, method, args) {
  const response = await fetch(`${api.origin}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: api.cookie },
    body: JSON.stringify({
      type: 'client-request',
      rpcId: `standby-load-${randomUUID()}`,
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
  const api = await authenticate(track.url)
  const authMs = performance.now() - authStart
  const listStart = performance.now()
  const value = await rpc(api, 'session/list', { _request: {} })
  const listMs = performance.now() - listStart
  return {
    ...api,
    authMs,
    listMs,
    apiReadyMs: performance.now() - track.startPerf,
    items: value.items,
  }
}

function runProbe(url, label) {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const child = spawn(process.execPath, [probeScript], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DSH_VERIFY_URL: url,
        DSH_VERIFY_LABEL: label,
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
      reject(new Error(`probe timeout\n${redact(err).slice(-2000)}`))
    }, 240_000)
    child.stdout.on('data', chunk => { out += chunk.toString() })
    child.stderr.on('data', chunk => { err += chunk.toString() })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`probe exited ${code}\nstdout:\n${redact(out).slice(-2000)}\nstderr:\n${redact(err).slice(-2000)}`))
        return
      }
      let report
      try { report = JSON.parse(out.trim()) } catch (error) {
        reject(new Error(`probe JSON parse failed: ${String(error)}\n${redact(out).slice(-1000)}`))
        return
      }
      if (report.pass !== true) {
        reject(new Error(`probe reported failure: ${JSON.stringify(report).slice(0, 1200)}`))
        return
      }
      resolve({ ...report, probeWallMs: performance.now() - started })
    })
  })
}

function findSessionDir(sessionsRoot, sessionId) {
  const stack = [sessionsRoot]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const full = join(dir, entry.name)
      if (entry.name === sessionId) return full
      stack.push(full)
    }
  }
  return undefined
}

function copySessionDir(sessionDir, homeA, homeB) {
  const sessionsA = join(homeA, 'sessions')
  const sessionsB = join(homeB, 'sessions')
  const rel = relative(sessionsA, sessionDir)
  const dest = join(sessionsB, rel)
  mkdirSync(dirname(dest), { recursive: true })
  const started = performance.now()
  cpSync(sessionDir, dest, { recursive: true })
  const ms = performance.now() - started
  const file = join(dest, 'session.v4.jsonl.zstd')
  return { ms, dest, eventLogPath: file, eventLogBytes: existsSync(file) ? statSync(file).size : null }
}

async function waitForSessionListed(api, sessionId, timeoutMs = 5000) {
  const started = performance.now()
  let calls = 0
  let lastCount = 0
  while (performance.now() - started < timeoutMs) {
    const value = await rpc(api, 'session/list', { _request: {} })
    calls += 1
    lastCount = value.items.length
    const found = value.items.find(item => item.sessionId === sessionId)
    if (found !== undefined) {
      return { ms: performance.now() - started, calls, item: found, sessionCount: value.items.length }
    }
    await sleep(100)
  }
  throw new Error(`session ${sessionId} not listed by standby within ${timeoutMs}ms (last sessionCount=${lastCount})`)
}

async function resumeAgent(api, sessionId) {
  const started = performance.now()
  try {
    const value = await rpc(api, 'session/selectModel', {
      request: {
        sessionId,
        provider,
        model,
      },
    })
    return { ok: true, ms: performance.now() - started, selected: value.selected }
  } catch (error) {
    return { ok: false, ms: performance.now() - started, error: String(error) }
  }
}

function followSnapshot(api, sessionId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(api.wsUrl, { headers: { cookie: api.cookie } })
    const streamId = `standby-follow-${sessionId}-${randomUUID()}`
    const connectStart = performance.now()
    let followStart
    let connectMs
    let settled = false
    const timer = setTimeout(() => finish(new Error('follow snapshot timeout')), 20_000)
    function finish(error, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.close() } catch { /* ignore */ }
      if (error) reject(error)
      else resolve(value)
    }
    socket.once('open', () => {
      connectMs = performance.now() - connectStart
      followStart = performance.now()
      socket.send(JSON.stringify({
        type: 'open',
        streamId,
        endpoint: 'session/follow',
        payload: { args: { request: { address: { kind: 'session', sessionId } } } },
      }))
    })
    socket.on('message', (data) => {
      let frame
      try { frame = JSON.parse(data.toString()) } catch { return }
      if (frame?.streamId !== streamId) return
      if (frame.type === 'error') {
        finish(new Error(`follow error: ${JSON.stringify(frame.error)}`))
        return
      }
      if (frame.type === 'end') {
        finish(new Error('follow closed before snapshot'))
        return
      }
      if (frame.type !== 'item' || frame.value?.type !== 'snapshot') return
      const records = Array.isArray(frame.value.records) ? frame.value.records : []
      const eventTypes = records
        .filter(record => record?.type === 'event' && record.event !== undefined)
        .map(record => record.event.type)
      const typeCounts = {}
      for (const type of eventTypes) typeCounts[type] = (typeCounts[type] ?? 0) + 1
      finish(undefined, {
        connectMs,
        snapshotMs: performance.now() - followStart,
        records: records.length,
        eventRecords: eventTypes.length,
        eventTypeCounts: typeCounts,
        tailEventTypes: eventTypes.slice(-6),
      })
    })
    socket.once('error', error => finish(error))
    socket.once('close', () => {
      if (!settled) finish(new Error('follow socket closed before snapshot'))
    })
  })
}

async function main() {
  const active = await startDsh(activePort, homeA, 'A(active)')
  const activeApi = await apiReady(active)
  console.error(`active ready: url=${round(active.urlReadyMs)}ms api=${round(activeApi.apiReadyMs)}ms`)

  const standby = await startDsh(standbyPort, homeB, 'B(standby)')
  const standbyApi = await apiReady(standby)
  const standbyBaseline = {
    urlReadyMs: round(standby.urlReadyMs),
    apiReadyMs: round(standbyApi.apiReadyMs),
    authMs: round(standbyApi.authMs),
    listMs: round(standbyApi.listMs),
    initialSessionCount: standbyApi.items.length,
  }
  console.error(`standby prewarmed: url=${round(standby.urlReadyMs)}ms api=${round(standbyApi.apiReadyMs)}ms sessions=${standbyApi.items.length}`)

  const task1 = await runProbe(active.url, 'S1')
  const task2 = await runProbe(active.url, 'S2')
  for (const task of [task1, task2]) {
    mkdirSync(task.workspace, { recursive: true })
    writeFileSync(join(task.workspace, 'info.txt'), `${task.marker}\n`, 'utf8')
    recreatedWorkspaces.push(task.workspace)
  }
  console.error(`active tasks completed: S1=${task1.events} events, S2=${task2.events} events`)

  const dir1 = findSessionDir(join(homeA, 'sessions'), task1.sessionId)
  const dir2 = findSessionDir(join(homeA, 'sessions'), task2.sessionId)
  if (dir1 === undefined || dir2 === undefined) throw new Error('could not locate session directories under active DSH_HOME')
  await sleep(500)
  const source1 = await followSnapshot(activeApi, task1.sessionId)
  const source2 = await followSnapshot(activeApi, task2.sessionId)

  // S1：模拟 UI/worker 的常规加载路径（发现 -> 读历史 -> 恢复 Agent）。
  const copy1 = copySessionDir(dir1, homeA, homeB)
  const detection1 = await waitForSessionListed(standbyApi, task1.sessionId)
  const follow1 = await followSnapshot(standbyApi, task1.sessionId)
  const beforeResume = await rpc(standbyApi, 'session/list', { _request: {} })
  const beforeResumeItem = beforeResume.items.find(item => item.sessionId === task1.sessionId)
  const resume1 = await resumeAgent(standbyApi, task1.sessionId)
  const afterResumeList1 = await rpc(standbyApi, 'session/list', { _request: {} })
  const afterResume1 = afterResumeList1.items.find(item => item.sessionId === task1.sessionId)
  const resume1Second = await resumeAgent(standbyApi, task1.sessionId)
  const followAfterResume1 = await followSnapshot(standbyApi, task1.sessionId)

  // S2：复制后不先调用 list/follow，直接触发 Agent 恢复，观察是否必须事先刷新发现。
  const copy2 = copySessionDir(dir2, homeA, homeB)
  const resume2 = await resumeAgent(standbyApi, task2.sessionId)
  let resume2Retry
  if (!resume2.ok) {
    await waitForSessionListed(standbyApi, task2.sessionId)
    resume2Retry = await resumeAgent(standbyApi, task2.sessionId)
  }
  const afterResumeList2 = await rpc(standbyApi, 'session/list', { _request: {} })
  const afterResume2 = afterResumeList2.items.find(item => item.sessionId === task2.sessionId)
  const follow2 = await followSnapshot(standbyApi, task2.sessionId)

  console.log(JSON.stringify({
    environment: {
      dshVersion: JSON.parse(readFileSync(join(checkout, 'apps', 'cli', 'package.json'), 'utf8')).version,
      nodeVersion: process.version,
      platform: process.platform,
      activePort,
      standbyPort,
      checkout,
      activeHome: 'temp',
      standbyHome: 'temp',
      note: 'standby was prewarmed with its own DSH_HOME; session logs were copied from active after tasks; active stayed running during load; model inference not part of load timing',
    },
    active: {
      urlReadyMs: round(active.urlReadyMs),
      apiReadyMs: round(activeApi.apiReadyMs),
    },
    standby: standbyBaseline,
    tasks: {
      s1: { pass: task1.pass, sessionId: task1.sessionId, events: task1.events, marker: task1.marker, turnDurationMs: task1.turnDurationMs, probeWallMs: round(task1.probeWallMs) },
      s2: { pass: task2.pass, sessionId: task2.sessionId, events: task2.events, marker: task2.marker, turnDurationMs: task2.turnDurationMs, probeWallMs: round(task2.probeWallMs) },
    },
    s1: {
      copyMs: round(copy1.ms),
      eventLogBytes: copy1.eventLogBytes,
      listDetectionMs: round(detection1.ms),
      listDetectionCalls: detection1.calls,
      listSessionCount: detection1.sessionCount,
      beforeResumeAgentAvailable: beforeResumeItem?.agentAvailable ?? null,
      followWsConnectMs: round(follow1.connectMs),
      followSnapshotMs: round(follow1.snapshotMs),
      followRecords: follow1.records,
      followEventRecords: follow1.eventRecords,
      followEventTypeCounts: follow1.eventTypeCounts,
      sourceEventRecordsBeforeCopy: source1.eventRecords,
      sourceTailEventTypesBeforeCopy: source1.tailEventTypes,
      directResumeMs: round(resume1.ms),
      directResumeOk: resume1.ok,
      directResumeError: resume1.ok ? undefined : resume1.error,
      afterResumeAgentAvailable: afterResume1?.agentAvailable ?? null,
      secondResumeMs: round(resume1Second.ms),
      secondResumeOk: resume1Second.ok,
      followEventRecordsAfterResume: followAfterResume1.eventRecords,
      followEventTypeCountsAfterResume: followAfterResume1.eventTypeCounts,
      tailEventTypesAfterResume: followAfterResume1.tailEventTypes,
      totalCopyToResumeMs: round(copy1.ms + detection1.ms + follow1.connectMs + follow1.snapshotMs + resume1.ms),
    },
    s2: {
      copyMs: round(copy2.ms),
      eventLogBytes: copy2.eventLogBytes,
      directResumeMs: round(resume2.ms),
      directResumeOk: resume2.ok,
      directResumeError: resume2.ok ? undefined : resume2.error,
      retryAfterListMs: resume2Retry === undefined ? undefined : round(resume2Retry.ms),
      retryAfterListOk: resume2Retry?.ok,
      afterResumeAgentAvailable: afterResume2?.agentAvailable ?? null,
      sourceEventRecordsBeforeCopy: source2.eventRecords,
      followRecordsAfterResume: follow2.records,
      followEventRecordsAfterResume: follow2.eventRecords,
      followEventTypeCountsAfterResume: follow2.eventTypeCounts,
      tailEventTypesAfterResume: follow2.tailEventTypes,
      followSnapshotMsAfterResume: round(follow2.snapshotMs),
    },
  }, null, 2))
}

try {
  await main()
} catch (error) {
  console.error('standby session load benchmark failed:', error?.stack ?? error)
  process.exitCode = 1
} finally {
  for (const child of children) {
    try { child.kill() } catch { /* ignore */ }
  }
  await sleep(200)
  for (const workspace of recreatedWorkspaces) {
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* ignore */ }
  }
  try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
}
