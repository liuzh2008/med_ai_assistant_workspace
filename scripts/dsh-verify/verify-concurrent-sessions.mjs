#!/usr/bin/env node
/**
 * DSH 并发 session 隔离验证脚本。
 *
 * 验证内容：
 *   1. 在同一 DSH Web 常驻进程内并发创建两个 session；
 *   2. 两个 session 的提示并发执行，各自调用 read 工具读取不同 cwd 下的 info.txt；
 *   3. 通过各自的 session/follow 流，能分别拿到自己的工具调用、事件时间戳、工具结果和最终回答；
 *   4. 通过 session/page + throughSeq，也能分别取回同一 session 的持久历史；
 *   5. A 会话的事件中不出现 B 的唯一标记，B 会话中不出现 A 的唯一标记。
 *
 * 用法（先启动好一个带可用模型和 read 工具的 DSH Web 实例）：
 *   $env:DSH_VERIFY_URL = 'http://127.0.0.1:3097/?token=...'
 *   node scripts/dsh-verify/verify-concurrent-sessions.mjs
 *
 * 本地隔离实例示例（在 DSH checkout 目录执行；DSH_HOME 必须是独立临时目录）：
 *   $env:DSH_HOME = '<独立临时目录>'
 *   $env:DSH_PERMISSION_MODE = 'danger-full-access'
 *   $env:NINFER_GATEWAY_KEY = '<本机 NInfer key>'
 *   pnpm dsh --profile web --patch "<本仓库>/scripts/dsh-verify/local-ninfer-overlay.yml" --port 3097 --no-open --host 127.0.0.1
 * 再把启动输出里的带 token 地址设为 DSH_VERIFY_URL。
 *
 * 可选环境变量：
 *   DSH_VERIFY_TIMEOUT_MS   单轮等待上限，默认 240000 ms
 *   DSH_VERIFY_CHECKOUT     DSH 开发 checkout，用于解析 ws 依赖；默认本机开发 checkout
 *
 * 说明：本脚本只读取测试临时目录里的 info.txt，不访问业务数据、不写患者数据。
 */

import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const launchUrl = process.env.DSH_VERIFY_URL
if (!launchUrl) {
  console.error('缺少环境变量 DSH_VERIFY_URL（DSH 启动时打印的带 bootstrap token 地址）')
  process.exit(2)
}

const timeoutMs = Number(process.env.DSH_VERIFY_TIMEOUT_MS ?? 240_000)
const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev'
// ws 在 DSH checkout 的 apps/web 依赖里（pnpm 隔离布局，根 package.json 取不到）。
const require = createRequire(join(checkout, 'apps', 'web', 'package.json'))
const WebSocket = require('ws')

const markerA = `ALPHA-${randomUUID().replaceAll('-', '').slice(0, 12)}`
const markerB = `BRAVO-${randomUUID().replaceAll('-', '').slice(0, 12)}`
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

function eventText(event) {
  return JSON.stringify(event)
}

function summarizeReason(event) {
  const reason = event?.data?.reason
  if (reason === undefined) return null
  return typeof reason === 'string' ? reason : reason
}

async function authenticate(url) {
  const response = await fetch(url, { redirect: 'manual' })
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')]
  const cookie = values
    .filter(Boolean)
    .map(value => String(value).split(';', 1)[0])
    .join('; ')
  await response.arrayBuffer().catch(() => undefined)
  if (response.status !== 303 || !cookie) {
    throw new Error(`bootstrap token 交换失败：HTTP ${response.status}`)
  }
  return { origin: new URL(url).origin, cookie }
}

async function main() {
  const { origin, cookie } = await authenticate(launchUrl)
  const wsUrl = `${origin.replace(/^http/u, 'ws')}/api/remote.mux`

  async function rpc(method, args) {
    const response = await fetch(`${origin}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: `verify-${randomUUID()}`,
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
    if (!body.result?.ok) {
      throw new Error(`${method} 失败: ${JSON.stringify(body.result?.error ?? body)}`)
    }
    return body.result.value
  }

  const root = mkdtempSync(join(tmpdir(), 'dsh-session-concurrency-'))
  const cwdA = join(root, 'a')
  const cwdB = join(root, 'b')
  const sockets = []
  let failed = false
  try {
    mkdirSync(cwdA, { recursive: true })
    mkdirSync(cwdB, { recursive: true })
    writeFileSync(join(cwdA, 'info.txt'), `${markerA}\n`, 'utf8')
    writeFileSync(join(cwdB, 'info.txt'), `${markerB}\n`, 'utf8')

    const listBefore = await rpc('session/list', { _request: {} })
    const [createdA, createdB] = await Promise.all([
      rpc('session/create', { request: { cwd: cwdA } }),
      rpc('session/create', { request: { cwd: cwdB } }),
    ])
    if (createdA.sessionId === createdB.sessionId) throw new Error('并发创建返回了相同的 sessionId')

    /** 打开一条只订阅目标 session 的 follow 流。 */
    const openFollow = async (sessionId) => {
      const streamId = `follow-${sessionId}-${randomUUID()}`
      const socket = new WebSocket(wsUrl, { headers: { cookie } })
      sockets.push(socket)
      const state = {
        sessionId,
        streamId,
        socket,
        events: [],
        snapshot: undefined,
        cursor: undefined,
        error: undefined,
        closed: false,
        watchers: new Set(),
      }
      const notify = () => {
        for (const watcher of [...state.watchers]) watcher()
      }
      socket.on('message', (data) => {
        let frame
        try { frame = JSON.parse(data.toString()) } catch { return }
        if (frame?.streamId !== streamId) return
        if (frame.type === 'error') {
          state.error = frame.error
          notify()
          return
        }
        if (frame.type === 'end') {
          state.closed = true
          notify()
          return
        }
        if (frame.type !== 'item' || frame.value === undefined) return
        const value = frame.value
        if (value?.type === 'snapshot') {
          state.snapshot = value
          state.cursor = value.cursor
          for (const record of value.records ?? []) {
            // 不带 assistantStream 时，跟随流里的历史项都是 event 记录。
            const event = record?.type === 'event' ? record.event : undefined
            if (event !== undefined) state.events.push(event)
          }
          notify()
          return
        }
        if (value?.type === 'event' && value.event !== undefined) {
          state.events.push(value.event)
          notify()
        }
      })
      socket.on('close', () => { state.closed = true; notify() })
      socket.on('error', (error) => { state.error = error; notify() })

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
      await new Promise((resolve, reject) => {
        const deadline = Date.now() + 15_000
        const check = () => {
          if (state.snapshot !== undefined) return finish()
          if (state.error !== undefined) return finish(new Error(`follow 打开失败: ${JSON.stringify(state.error)}`))
          if (state.closed) return finish(new Error('follow 在 snapshot 前关闭'))
          if (Date.now() > deadline) return finish(new Error('follow snapshot 超时'))
        }
        const timer = setInterval(check, 50)
        const finish = (error) => {
          clearInterval(timer)
          state.watchers.delete(check)
          if (error) reject(error)
          else resolve()
        }
        state.watchers.add(check)
        check()
      })
      return state
    }

    /** 在已有事件之后等待某类事件，返回该事件。 */
    const waitForEvent = (state, baseline, predicate, label) => new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs
      const check = () => {
        const found = state.events.slice(baseline).find(predicate)
        if (found !== undefined) return finish(undefined, found)
        if (state.error !== undefined) return finish(new Error(`${label} follow 错误: ${JSON.stringify(state.error)}`))
        if (state.closed) return finish(new Error(`${label} follow 在事件到达前关闭`))
        if (Date.now() > deadline) return finish(new Error(`${label} 等待超时（${timeoutMs} ms）`))
      }
      const timer = setInterval(check, 100)
      const finish = (error, event) => {
        clearInterval(timer)
        state.watchers.delete(check)
        if (error) reject(error)
        else resolve(event)
      }
      state.watchers.add(check)
      check()
    })

    const followA = await openFollow(createdA.sessionId)
    const followB = await openFollow(createdB.sessionId)
    const baselineA = followA.events.length
    const baselineB = followB.events.length

    const promptRequest = (sessionId) => rpc('session/prompt', {
      request: {
        requestId: randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: promptText }],
      },
    })
    const promptStartedAt = Date.now()
    await Promise.all([
      promptRequest(createdA.sessionId),
      promptRequest(createdB.sessionId),
    ])

    const [endA, endB] = await Promise.all([
      waitForEvent(followA, baselineA, event => event.type === 'turn/end', 'session A'),
      waitForEvent(followB, baselineB, event => event.type === 'turn/end', 'session B'),
    ])

    // 让跟随流把 turn/end 之前的最后事件也送完，再关闭连接。
    await sleep(300)
    for (const socket of sockets) socket.close()

    const analyze = async (state, sessionId, expectedMarker, otherMarker, turnEnd) => {
      const events = state.events
      const turnStart = events.find(event => event.type === 'turn/start')
      const toolCalls = events.filter(event => event.type === 'tool/call')
      const toolResults = events.filter(event => event.type === 'tool/result')
      const resultByCallId = new Map(toolResults.map(event => [event.data?.message?.toolCallId, event]))
      const tools = toolCalls.map((call) => {
        const result = resultByCallId.get(call.data?.callId)
        const resultText = textOfContent(result?.data?.message?.content)
        return {
          name: call.data?.name,
          callId: call.data?.callId,
          callTime: call.time,
          resultTime: result?.time,
          durationMs: result === undefined ? null : result.time - call.time,
          isError: result?.data?.message?.isError ?? null,
          resultContainsOwnMarker: resultText.includes(expectedMarker),
          resultContainsOtherMarker: resultText.includes(otherMarker),
          resultPreview: resultText.slice(0, 160),
        }
      })
      const assistantEvents = events.filter(event => event.type === 'assistant/message')
      const finalAssistant = assistantEvents.at(-1)
      const finalText = textOfContent(finalAssistant?.data?.message?.content)
      const turnDurationMs = turnStart !== undefined && turnEnd !== undefined ? turnEnd.time - turnStart.time : null
      const stepPairs = []
      const stepStarts = new Map()
      for (const event of events) {
        if (event.type === 'step/start') stepStarts.set(`${event.data.turn}:${event.data.step}`, event)
        if (event.type === 'step/end') {
          const start = stepStarts.get(`${event.data.turn}:${event.data.step}`)
          if (start !== undefined) stepPairs.push({
            turn: event.data.turn,
            step: event.data.step,
            durationMs: event.time - start.time,
          })
        }
      }
      const allEventText = events.map(eventText).join('\n')
      const lastSeq = Math.max(...events.map(event => event.seq))
      const page = await rpc('session/page', {
        request: {
          address: { kind: 'session', sessionId },
          throughSeq: lastSeq,
          maxMessages: 200,
        },
      })
      const pageEvents = page.records
        .filter(record => record.type === 'event')
        .map(record => record.event)
      const pageText = pageEvents.map(eventText).join('\n')
      const pageToolCalls = pageEvents.filter(event => event.type === 'tool/call').length
      const pageToolResults = pageEvents.filter(event => event.type === 'tool/result').length

      return {
        sessionId,
        cwd: state.sessionId === createdA.sessionId ? cwdA : cwdB,
        expectedMarker,
        followEventCount: events.length,
        eventTypes: events.map(event => event.type),
        turnStartTime: turnStart?.time,
        turnEndTime: turnEnd?.time,
        turnDurationMs,
        turnEndReason: summarizeReason(turnEnd),
        steps: stepPairs,
        toolCalls: tools.length,
        toolResults: toolResults.length,
        tools,
        finalAssistantText: finalText,
        finalAssistantContainsOwnMarker: finalText.includes(expectedMarker),
        followContainsOwnMarker: allEventText.includes(expectedMarker),
        followContainsOtherMarker: allEventText.includes(otherMarker),
        pageEventCount: pageEvents.length,
        pageToolCalls,
        pageToolResults,
        pageContainsOwnMarker: pageText.includes(expectedMarker),
        pageContainsOtherMarker: pageText.includes(otherMarker),
        pageHasMore: page.hasMore,
      }
    }

    const a = await analyze(followA, createdA.sessionId, markerA, markerB, endA)
    const b = await analyze(followB, createdB.sessionId, markerB, markerA, endB)
    const listAfter = await rpc('session/list', { _request: {} })
    const listAfterById = new Map(listAfter.items.map(item => [item.sessionId, item]))

    const overlapA = a.turnStartTime !== undefined && a.turnEndTime !== undefined
    const overlapB = b.turnStartTime !== undefined && b.turnEndTime !== undefined
    const concurrencyOverlap = overlapA && overlapB
      && Math.max(a.turnStartTime, b.turnStartTime) < Math.min(a.turnEndTime, b.turnEndTime)

    const assertions = {
      concurrentCreateDistinct: createdA.sessionId !== createdB.sessionId,
      listBeforeCount: listBefore.items.length,
      listAfterCount: listAfter.items.length,
      bothSessionsListed: listAfterById.has(createdA.sessionId) && listAfterById.has(createdB.sessionId),
      aHasToolCall: a.toolCalls >= 1,
      bHasToolCall: b.toolCalls >= 1,
      aHasToolResult: a.toolResults >= 1,
      bHasToolResult: b.toolResults >= 1,
      aToolResultsContainOwnMarker: a.tools.every(tool => tool.resultContainsOwnMarker) && a.tools.length > 0,
      bToolResultsContainOwnMarker: b.tools.every(tool => tool.resultContainsOwnMarker) && b.tools.length > 0,
      aToolResultsContainOtherMarker: a.tools.some(tool => tool.resultContainsOtherMarker),
      bToolResultsContainOtherMarker: b.tools.some(tool => tool.resultContainsOtherMarker),
      aFinalContainsOwnMarker: a.finalAssistantContainsOwnMarker,
      bFinalContainsOwnMarker: b.finalAssistantContainsOwnMarker,
      aFollowContainsOwnMarker: a.followContainsOwnMarker,
      bFollowContainsOwnMarker: b.followContainsOwnMarker,
      aFollowContainsOtherMarker: a.followContainsOtherMarker,
      bFollowContainsOtherMarker: b.followContainsOtherMarker,
      aPageContainsOwnMarker: a.pageContainsOwnMarker,
      bPageContainsOwnMarker: b.pageContainsOwnMarker,
      aPageContainsOtherMarker: a.pageContainsOtherMarker,
      bPageContainsOtherMarker: b.pageContainsOtherMarker,
      aPageToolCallsMatchFollow: a.pageToolCalls === a.toolCalls,
      bPageToolCallsMatchFollow: b.pageToolCalls === b.toolCalls,
      aPageToolResultsMatchFollow: a.pageToolResults === a.toolResults,
      bPageToolResultsMatchFollow: b.pageToolResults === b.toolResults,
      bothTurnsEnded: endA !== undefined && endB !== undefined,
      concurrencyOverlap,
    }
    const negativeKeys = new Set([
      'aToolResultsContainOtherMarker',
      'bToolResultsContainOtherMarker',
      'aFollowContainsOtherMarker',
      'bFollowContainsOtherMarker',
      'aPageContainsOtherMarker',
      'bPageContainsOtherMarker',
    ])
    const failures = Object.entries(assertions).filter(([key, value]) => {
      if (typeof value !== 'boolean') return false
      return negativeKeys.has(key) ? value : !value
    }).map(([key]) => key)

    const summary = {
      pass: failures.length === 0,
      failures,
      promptStartedAt,
      path: 'session/follow + session/page',
      concurrencyOverlap,
      assertions,
      sessions: { a, b },
    }
    console.log(JSON.stringify(summary, null, 2))
    if (failures.length !== 0) {
      failed = true
      console.error(`FAIL: ${failures.join(', ')}`)
    } else {
      console.log('PASS: 两个 session 的并发创建、工具调用、时间、结果、follow 流与 page 历史均已分开返回。')
    }
  } catch (error) {
    failed = true
    console.error('测试执行失败:', error?.stack ?? error)
  } finally {
    for (const socket of sockets) {
      try { socket.close() } catch { /* ignore */ }
    }
    try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
  }
  process.exit(failed ? 1 : 0)
}

main().catch((error) => {
  console.error('脚本异常:', error?.stack ?? error)
  process.exit(1)
})
