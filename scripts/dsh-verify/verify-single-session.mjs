#!/usr/bin/env node
/**
 * DSH 单 session 探针：创建一个 session，要求模型调用 read 读取本 session cwd 下的 info.txt，
 * 通过 session/follow 等待 turn/end，并校验工具调用、工具结果和最终回答。
 *
 * 用于资源对比时并发启动两个进程：
 *   - 同一实例跑两份 => 一个实例 2 个 session；
 *   - 两个实例各跑一份 => 2 个实例各 1 个 session。
 *
 * 用法：
 *   $env:DSH_VERIFY_URL = 'http://127.0.0.1:3097/?token=...'
 *   $env:DSH_VERIFY_LABEL = 'A'   # 可选，仅影响日志与标记字符串
 *   node scripts/dsh-verify/verify-single-session.mjs
 *
 * 可选环境变量：DSH_VERIFY_TIMEOUT_MS、DSH_VERIFY_CHECKOUT（解析 ws 用）。
 */

import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const launchUrl = process.env.DSH_VERIFY_URL
if (!launchUrl) {
  console.error('缺少环境变量 DSH_VERIFY_URL')
  process.exit(2)
}
const label = process.env.DSH_VERIFY_LABEL ?? 'S'
const timeoutMs = Number(process.env.DSH_VERIFY_TIMEOUT_MS ?? 240_000)
const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
const require = createRequire(join(checkout, 'apps', 'web', 'package.json'))
const WebSocket = require('ws')

const marker = `PROBE-${label}-${randomUUID().replaceAll('-', '').slice(0, 12)}`
const promptText = '只做一件事：必须调用 read 工具读取当前目录下的 info.txt 文件，然后只回复该文件中的完整标记字符串。不要输出任何其他文字，不要调用其他工具。'

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (typeof block === 'string') return block
      if (block?.type === 'text' && typeof block.text === 'string') return block.text
      return ''
    })
    .join('')
}

async function main() {
  const authResponse = await fetch(launchUrl, { redirect: 'manual' })
  const values = typeof authResponse.headers.getSetCookie === 'function'
    ? authResponse.headers.getSetCookie()
    : [authResponse.headers.get('set-cookie')]
  const cookie = values
    .filter(Boolean)
    .map(value => String(value).split(';', 1)[0])
    .join('; ')
  await authResponse.arrayBuffer().catch(() => undefined)
  if (authResponse.status !== 303 || !cookie) {
    throw new Error(`bootstrap token 交换失败：HTTP ${authResponse.status}`)
  }
  const origin = new URL(launchUrl).origin
  const wsUrl = `${origin.replace(/^http/u, 'ws')}/api/remote.mux`

  const rpc = async (method, args) => {
    const response = await fetch(`${origin}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: `single-${randomUUID()}`,
        method,
        payload: { args },
      }),
    })
    const raw = await response.text()
    let body
    try { body = JSON.parse(raw) } catch {
      throw new Error(`${method}: HTTP ${response.status} 非 JSON 响应: ${raw.slice(0, 200)}`)
    }
    if (!response.ok) throw new Error(`${method}: HTTP ${response.status}: ${raw.slice(0, 500)}`)
    if (!body.result?.ok) throw new Error(`${method} 失败: ${JSON.stringify(body.result?.error ?? body)}`)
    return body.result.value
  }

  const workspace = mkdtempSync(join(tmpdir(), `dsh-single-${label}-`))
  mkdirSync(workspace, { recursive: true })
  writeFileSync(join(workspace, 'info.txt'), `${marker}\n`, 'utf8')

  let socket
  try {
    const created = await rpc('session/create', { request: { cwd: workspace } })
    const sessionId = created.sessionId

    socket = new WebSocket(wsUrl, { headers: { cookie } })
    const streamId = `follow-${sessionId}-${randomUUID()}`
    const events = []
    let snapshot
    let followError
    let followClosed = false
    const watchers = new Set()
    const notify = () => {
      for (const watcher of [...watchers]) watcher()
    }
    socket.on('message', (data) => {
      let frame
      try { frame = JSON.parse(data.toString()) } catch { return }
      if (frame?.streamId !== streamId) return
      if (frame.type === 'error') {
        followError = frame.error
        notify()
        return
      }
      if (frame.type === 'end') {
        followClosed = true
        notify()
        return
      }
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

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('follow WebSocket 连接超时')), 15_000)
      socket.once('open', () => { clearTimeout(timer); resolve() })
      socket.once('error', (error) => { clearTimeout(timer); reject(error) })
    })
    socket.send(JSON.stringify({
      type: 'open',
      streamId,
      endpoint: 'session/follow',
      payload: { args: { request: { address: { kind: 'session', sessionId } } } },
    }))

    // 等 snapshot；此后 events 中包含 snapshot 历史 + 后续实时事件。
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 15_000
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
    await rpc('session/prompt', {
      request: {
        requestId: randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: promptText }],
      },
    })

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

    await sleep(200)
    socket.close()

    const turnStart = events.find(event => event.type === 'turn/start')
    const calls = events.filter(event => event.type === 'tool/call')
    const results = events.filter(event => event.type === 'tool/result')
    const resultByCallId = new Map(results.map(event => [event.data?.message?.toolCallId, event]))
    const tools = calls.map((call) => {
      const result = resultByCallId.get(call.data?.callId)
      const resultText = textOfContent(result?.data?.message?.content)
      return {
        name: call.data?.name,
        callId: call.data?.callId,
        durationMs: result === undefined ? null : result.time - call.time,
        isError: result?.data?.message?.isError ?? null,
        ownMarkerInResult: resultText.includes(marker),
        preview: resultText.slice(0, 120),
      }
    })
    const assistant = events.filter(event => event.type === 'assistant/message').at(-1)
    const finalText = textOfContent(assistant?.data?.message?.content)
    const allText = events.map(event => JSON.stringify(event)).join('\n')
    const pass = tools.length > 0
      && results.length > 0
      && tools.every(tool => tool.ownMarkerInResult)
      && finalText.includes(marker)
      && turnEnd?.data?.reason?.kind === 'completed'

    console.log(JSON.stringify({
      label,
      pass,
      sessionId,
      marker,
      workspace,
      events: events.length,
      toolCalls: calls.length,
      toolResults: results.length,
      tools,
      turnStartTime: turnStart?.time,
      turnEndTime: turnEnd?.time,
      turnDurationMs: turnStart === undefined ? null : turnEnd.time - turnStart.time,
      turnEndReason: turnEnd?.data?.reason ?? null,
      finalAssistantText: finalText,
      followContainsOwnMarker: allText.includes(marker),
      inputText: promptText,
    }, null, 2))
    if (!pass) process.exitCode = 1
  } finally {
    try { socket?.close() } catch { /* ignore */ }
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

main().catch((error) => {
  console.error('单 session 探针失败:', error?.stack ?? error)
  process.exit(1)
})
