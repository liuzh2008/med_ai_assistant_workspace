import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CONVERSATION_ROUTE_MODEL,
  recognizeConversationIntent,
  routeProfileIsClinicalToolFree
} from '../conversation-intent.mjs'

test('conversationIntent_写入院记录_返回确认目标', () => {
  const intent = recognizeConversationIntent('写入院记录')
  assert.equal(intent.target, 'ADMISSION_RECORD')
  assert.equal(intent.displayMode, 'formatted')
})

test('conversationIntent_分析eGFR_返回inline目标', () => {
  const intent = recognizeConversationIntent('分析 eGFR')
  assert.equal(intent.target, 'EGFR')
  assert.equal(intent.displayMode, 'inline')
})

test('conversationIntent_写术前讨论_返回术前讨论目标', () => {
  const intent = recognizeConversationIntent('拟行冠脉造影术，写术前讨论')
  assert.equal(intent.target, 'PREOP_DISCUSSION')
  assert.equal(intent.displayMode, 'formatted')
})

test('conversationIntent_缺少或未知意图_返回null', () => {
  assert.equal(recognizeConversationIntent(''), null)
  assert.equal(recognizeConversationIntent('写今日病历'), null)
})

test('conversationIntent_路由profile_不加载临床工具且使用4B', () => {
  assert.equal(CONVERSATION_ROUTE_MODEL.model, 'qwen3.5-4b')
  assert.equal(CONVERSATION_ROUTE_MODEL.runtime, 'cpu')
  assert.equal(routeProfileIsClinicalToolFree(), true)
  assert.deepEqual(CONVERSATION_ROUTE_MODEL.allowedTools, [])
})
