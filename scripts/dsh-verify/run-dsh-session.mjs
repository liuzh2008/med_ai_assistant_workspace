#!/usr/bin/env node
/**
 * 在已启动的 DSH Web 常驻实例上执行一次 session 任务或 session 管理动作。
 *
 * 环境变量：
 *   DSH_VERIFY_URL            带 bootstrap token 的启动地址
 *   DSH_VERIFY_ACTION         prompt（默认）| create | follow | prompt | cancel | archive | unarchive
 *   DSH_VERIFY_PROMPT_FILE    prompt 动作的提示词文件
 *   DSH_VERIFY_SESSION_ID     已有 session（prompt/follow/cancel/archive/unarchive）
 *   DSH_VERIFY_CWD            create 时的工作目录
 *   DSH_VERIFY_LABEL          输出标签
 *   DSH_VERIFY_OUTPUT         输出 JSON 路径
 *   DSH_VERIFY_TIMEOUT_MS     等待 turn/end 的超时，默认 15 分钟
 */

import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { join } from 'node:path'

const launchUrl = process.env.DSH_VERIFY_URL
if (!launchUrl) throw new Error('缺少 DSH_VERIFY_URL')
const action = process.env.DSH_VERIFY_ACTION ?? 'prompt'
const label = process.env.DSH_VERIFY_LABEL ?? ''
const sessionIdFromEnv = process.env.DSH_VERIFY_SESSION_ID || undefined
const promptFile = process.env.DSH_VERIFY_PROMPT_FILE
const cwd = process.env.DSH_VERIFY_CWD
const outputPath = process.env.DSH_VERIFY_OUTPUT
const timeoutMs = Number(process.env.DSH_VERIFY_TIMEOUT_MS ?? 900_000)
const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
const require = createRequire(join(checkout, 'apps', 'web', 'package.json'))
const WebSocket = require('ws')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block) => {
    if (typeof block === 'string') return block
    if (block?.type === 'text' && typeof block.text === 'string') return block.text
    return ''
  }).join('')
}

async function authenticate() {
  const authResponse = await fetch(launchUrl, { redirect: 'manual' })
  const values = typeof authResponse.headers.getSetCookie === 'function'
    ? authResponse.headers.getSetCookie()
    : [authResponse.headers.get('set-cookie')]
  const cookie = values.filter(Boolean).map(v => String(v).split(';', 1)[0]).join('; ')
  await authResponse.arrayBuffer().catch(() => undefined)
  if (!cookie) throw new Error(`bootstrap token 交换失败：HTTP ${authResponse.status}`)
  const origin = new URL(launchUrl).origin
  return { origin, cookie, wsUrl: `${origin.replace(/^http/u, 'ws')}/api/remote.mux` }
}

async function main() {
  const { origin, cookie, wsUrl } = await authenticate()
  const rpc = async (method, args) => {
    const response = await fetch(`${origin}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId: `${label || 'run'}-${randomUUID()}`, method, payload: { args } }),
    })
    const raw = await response.text()
    let body
    try { body = JSON.parse(raw) } catch { throw new Error(`${method}: HTTP ${response.status} 非 JSON: ${raw.slice(0, 300)}`) }
    if (!response.ok) throw new Error(`${method}: HTTP ${response.status}: ${raw.slice(0, 500)}`)
    if (!body.result?.ok) throw new Error(`${method} 失败: ${JSON.stringify(body.result?.error ?? body)}`)
    return body.result.value
  }

  let sessionId = sessionIdFromEnv
  if (action === 'create') {
    if (!cwd) throw new Error('create 需要 DSH_VERIFY_CWD')
    const created = await rpc('session/create', { request: { cwd } })
    sessionId = created.sessionId
    const value = { label, action, sessionId, cwd, createdAt: new Date().toISOString() }
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(value, null, 2), 'utf8')
    console.log(JSON.stringify(value, null, 2))
    return
  }

  if (!sessionId) throw new Error(`${action} 需要 DSH_VERIFY_SESSION_ID`)

  if (action === 'cancel') {
    const value = await rpc('session/cancel', { request: { sessionId } })
    const result = { label, action, sessionId, result: value }
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), 'utf8')
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (action === 'archive') {
    const value = await rpc('workspace/archiveSession', { request: { sessionId, stopActivity: true } })
    const result = { label, action, sessionId, result: value }
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), 'utf8')
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (action === 'unarchive') {
    const value = await rpc('workspace/unarchiveSession', { request: { sessionId } })
    const result = { label, action, sessionId, result: value }
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), 'utf8')
    console.log(JSON.stringify(result, null, 2))
    return
  }

  if (action !== 'prompt' && action !== 'follow') {
    throw new Error(`未知 action: ${action}`)
  }

  const prompt = action === 'prompt' ? fs.readFileSync(promptFile, 'utf8') : null
  const startedAt = Date.now()
  const socket = new WebSocket(wsUrl, { headers: { cookie } })
  const streamId = `follow-${sessionId}-${randomUUID()}`
  const events = []
  let snapshot
  let followError
  let followClosed = false
  const watchers = new Set()
  const notify = () => { for (const watcher of [...watchers]) watcher() }
  socket.on('message', (data) => {
    let frame
    try { frame = JSON.parse(data.toString()) } catch { return }
    if (frame?.streamId !== streamId) return
    if (frame.type === 'error') { followError = frame.error; notify(); return }
    if (frame.type === 'end') { followClosed = true; notify(); return }
    if (frame.type !== 'item' || frame.value === undefined) return
    const value = frame.value
    if (value?.type === 'snapshot') {
      snapshot = value
      for (const record of value.records ?? []) {
        const event = record?.type === 'event' ? record.event : undefined
        if (event !== undefined) events.push(event)
      }
      notify()
      return
    }
    if (value?.type === 'event' && value.event !== undefined) {
      events.push(value.event)
      notify()
    }
  })
  socket.on('close', () => { followClosed = true; notify() })
  socket.on('error', (error) => { followError = error; notify() })

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('follow WebSocket 连接超时')), 30_000)
      socket.once('open', () => { clearTimeout(timer); resolve() })
      socket.once('error', (error) => { clearTimeout(timer); reject(error) })
    })
    socket.send(JSON.stringify({
      type: 'open',
      streamId,
      endpoint: 'session/follow',
      payload: { args: { request: { address: { kind: 'session', sessionId } } } },
    }))
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 30_000
      const check = () => {
        if (snapshot !== undefined) return finish()
        if (followError !== undefined) return finish(new Error(`follow 打开失败: ${JSON.stringify(followError)}`))
        if (followClosed) return finish(new Error('follow 在 snapshot 前关闭'))
        if (Date.now() > deadline) return finish(new Error('follow snapshot 超时'))
      }
      const timer = setInterval(check, 50)
      const finish = (error) => {
        clearInterval(timer)
        watchers.delete(check)
        if (error) reject(error)
        else resolve()
      }
      watchers.add(check)
      check()
    })

    const baseline = events.length
    if (action === 'prompt') {
      await rpc('session/prompt', {
        request: {
          requestId: randomUUID(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: prompt }],
        },
      })
    }

    const turnEnd = await new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs
      const check = () => {
        const found = events.slice(baseline).find(event => event.type === 'turn/end')
        if (found !== undefined) return finish(undefined, found)
        if (followError !== undefined) return finish(new Error(`follow 错误: ${JSON.stringify(followError)}`))
        if (followClosed) return finish(new Error('follow 在 turn/end 前关闭'))
        if (Date.now() > deadline) return finish(new Error(`等待 turn/end 超时（${timeoutMs} ms）`))
      }
      const timer = setInterval(check, 100)
      const finish = (error, event) => {
        clearInterval(timer)
        watchers.delete(check)
        if (error) reject(error)
        else resolve(event)
      }
      watchers.add(check)
      check()
    })

    await sleep(300)
    socket.close()
    const turnEvents = events.slice(baseline)
    const turnStart = turnEvents.find(event => event.type === 'turn/start')
    const calls = turnEvents.filter(event => event.type === 'tool/call')
    const results = turnEvents.filter(event => event.type === 'tool/result')
    const resultByCallId = new Map(results.map(event => [event.data?.message?.toolCallId, event]))
    const tools = calls.map((call) => {
      const result = resultByCallId.get(call.data?.callId)
      return {
        name: call.data?.name,
        callId: call.data?.callId,
        durationMs: result === undefined ? null : result.time - call.time,
        isError: result?.data?.message?.isError ?? null,
      }
    })
    const assistantMessages = turnEvents.filter(event => event.type === 'assistant/message')
    const finalText = assistantMessages.length ? textOfContent(assistantMessages.at(-1)?.data?.message?.content) : ''
    const value = {
      label,
      action,
      sessionId,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      baselineEventCount: baseline,
      turnEventCount: turnEvents.length,
      toolCalls: calls.length,
      toolResults: results.length,
      tools,
      turnStartTime: turnStart?.time,
      turnEndTime: turnEnd?.time,
      turnDurationMs: turnStart === undefined ? null : turnEnd.time - turnStart.time,
      turnEndReason: turnEnd?.data?.reason ?? null,
      finalText,
    }
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(value, null, 2), 'utf8')
    console.log(JSON.stringify({ ...value, finalText: value.finalText.slice(0, 200) }, null, 2))
  } finally {
    try { socket.close() } catch { /* ignore */ }
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error)
  process.exit(1)
})
