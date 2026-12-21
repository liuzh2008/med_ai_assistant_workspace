#!/usr/bin/env node
/**
 * 在已预热的热备 DSH 上加载 A 的真实诊断 session，并测量：
 *   - session 目录复制耗时；
 *   - B 发现 session 的耗时；
 *   - session/follow 历史快照耗时；
 *   - selectModel 触发 Agent 恢复耗时；
 *   - 恢复前后 agentAvailable / 事件数。
 *
 * B 与 A 使用独立 DSH_HOME；本脚本只复制 session 目录，不复制 workspace/附件。
 * 环境变量：
 *   DSH_VERIFY_URL_B             热备 B 的带 token URL
 *   DSH_LOAD_A_HOME              活跃 A 的 DSH_HOME
 *   DSH_LOAD_B_HOME              热备 B 的 DSH_HOME
 *   DSH_LOAD_SESSION_ID          A 的 session id
 *   DSH_LOAD_PROVIDER            默认 local-ninfer
 *   DSH_LOAD_MODEL               默认 qwen4-35b-a3b
 *   DSH_LOAD_OUTPUT              输出 JSON 路径
 */

import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const launchUrl = process.env.DSH_VERIFY_URL_B
const homeA = process.env.DSH_LOAD_A_HOME
const homeB = process.env.DSH_LOAD_B_HOME
const sessionId = process.env.DSH_LOAD_SESSION_ID
const provider = process.env.DSH_LOAD_PROVIDER ?? 'local-ninfer'
const model = process.env.DSH_LOAD_MODEL ?? 'qwen4-35b-a3b'
const outputPath = process.env.DSH_LOAD_OUTPUT
if (!launchUrl || !homeA || !homeB || !sessionId) throw new Error('Missing DSH_VERIFY_URL_B / DSH_LOAD_A_HOME / DSH_LOAD_B_HOME / DSH_LOAD_SESSION_ID')
const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
const require = createRequire(join(checkout, 'apps', 'web', 'package.json'))
const WebSocket = require('ws')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits

function findSessionDir(root, id) {
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const full = join(dir, entry.name)
      if (entry.name === id) return full
      stack.push(full)
    }
  }
  return undefined
}

async function authenticate() {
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
      rpcId: `standby-diagnosis-${randomUUID()}`,
      method,
      payload: { args },
    }),
  })
  const raw = await response.text()
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}: ${raw.slice(300)}`)
  const body = JSON.parse(raw)
  if (!body.result?.ok) throw new Error(`${method} failed: ${JSON.stringify(body.result?.error ?? body)}`)
  return body.result.value
}

function followSnapshot(api) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(api.wsUrl, { headers: { cookie: api.cookie } })
    const streamId = `standby-diagnosis-follow-${sessionId}-${randomUUID()}`
    const connectStart = performance.now()
    let followStart
    let connectMs
    let settled = false
    const timer = setTimeout(() => finish(new Error('follow snapshot timeout')), 30_000)
    const finish = (error, value) => {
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
      if (frame.type === 'error') return finish(new Error(`follow error: ${JSON.stringify(frame.error)}`))
      if (frame.type === 'end') return finish(new Error('follow closed before snapshot'))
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
    socket.once('close', () => { if (!settled) finish(new Error('follow socket closed before snapshot')) })
  })
}

async function waitForSessionListed(api, timeoutMs = 10_000) {
  const started = performance.now()
  let calls = 0
  let lastCount = 0
  while (performance.now() - started < timeoutMs) {
    const value = await rpc(api, 'session/list', { _request: {} })
    calls += 1
    lastCount = value.items.length
    const found = value.items.find(item => item.sessionId === sessionId)
    if (found !== undefined) return { ms: performance.now() - started, calls, item: found, sessionCount: value.items.length }
    await sleep(100)
  }
  throw new Error(`session not listed within ${timeoutMs}ms (last count=${lastCount})`)
}

async function main() {
  const sourceDir = findSessionDir(join(homeA, 'sessions'), sessionId)
  if (!sourceDir) throw new Error('source session directory not found')
  const api = await authenticate()
  const before = await rpc(api, 'session/list', { _request: {} })
  const rel = relative(join(homeA, 'sessions'), sourceDir)
  const destDir = join(homeB, 'sessions', rel)
  mkdirSync(dirname(destDir), { recursive: true })
  const copyStart = performance.now()
  cpSync(sourceDir, destDir, { recursive: true })
  const copyMs = performance.now() - copyStart
  const sourceEvents = (() => {
    const file = join(sourceDir, 'session.v4.jsonl.zstd')
    return { eventLogBytes: existsSync(file) ? statSync(file).size : null }
  })()

  const detection = await waitForSessionListed(api)
  const beforeResume = detection.item
  const beforeFollow = await followSnapshot(api)
  const resumeStart = performance.now()
  let resume
  let resumeError
  try {
    const selected = await rpc(api, 'session/selectModel', { request: { sessionId, provider, model } })
    resume = { ok: true, ms: performance.now() - resumeStart, selected: selected.selected }
  } catch (error) {
    resume = { ok: false, ms: performance.now() - resumeStart }
    resumeError = String(error)
  }
  const afterList = await rpc(api, 'session/list', { _request: {} })
  const afterItem = afterList.items.find(item => item.sessionId === sessionId)
  const afterFollow = await followSnapshot(api)
  const after = {
    agentAvailable: afterItem?.agentAvailable ?? null,
    sessionCount: afterList.items.length,
    followEventRecords: afterFollow.eventRecords,
    eventTypeCounts: afterFollow.eventTypeCounts,
  }
  const value = {
    sessionId,
    provider,
    model,
    source: { home: homeA, sessionDir: sourceDir, ...sourceEvents },
    destination: { home: homeB, sessionDir: destDir },
    standby: {
      sessionCountBeforeCopy: before.items.length,
      copyMs: round(copyMs),
      listDetectionMs: round(detection.ms),
      listDetectionCalls: detection.calls,
      listSessionCountAfterCopy: detection.sessionCount,
      agentAvailableBeforeResume: beforeResume?.agentAvailable ?? null,
      followConnectMs: round(beforeFollow.connectMs),
      followSnapshotMs: round(beforeFollow.snapshotMs),
      followEventRecords: beforeFollow.eventRecords,
      followEventTypeCounts: beforeFollow.eventTypeCounts,
      directResumeMs: round(resume.ms),
      directResumeOk: resume.ok,
      directResumeError: resumeError,
      agentAvailableAfterResume: after.agentAvailable,
      sessionCountAfterResume: after.sessionCount,
      followEventRecordsAfterResume: after.followEventRecords,
      followEventTypeCountsAfterResume: after.eventTypeCounts,
      totalCopyToListFollowResumeMs: round(copyMs + detection.ms + beforeFollow.connectMs + beforeFollow.snapshotMs + resume.ms),
    },
  }
  if (outputPath) writeFileSync(outputPath, JSON.stringify(value, null, 2), 'utf8')
  console.log(JSON.stringify(value, null, 2))
  if (!resume.ok) process.exitCode = 2
}

main().catch((error) => {
  console.error(error?.stack ?? error)
  process.exitCode = 1
})
