import test from 'node:test';
import assert from 'node:assert/strict';

import { ResultStreamer, textOfContent } from '../result-streamer.mjs';

test('textOfContent 提取文本块且保持原文', () => {
  assert.equal(textOfContent('abc'), 'abc');
  assert.equal(textOfContent([
    { type: 'text', text: '第一段' },
    { type: 'image', url: 'x' },
    { type: 'text', text: '第二段' },
  ]), '第一段第二段');
  assert.equal(textOfContent(undefined), '');
});

test('收集最终正文与 turn/end，不改写正文', () => {
  const seen = [];
  const streamer = new ResultStreamer({ onEvent: (event) => seen.push(event.type) });
  streamer.add({ type: 'assistant/message', data: { message: { content: '中间稿' } } });
  streamer.add({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '最终正文' }] } } });
  streamer.add({ type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal(streamer.finalContent, '最终正文');
  assert.equal(streamer.turnEnd.data.reason.kind, 'completed');
  assert.deepEqual(seen, ['assistant/message', 'assistant/message', 'turn/end']);
});

test('interrupted assistant 消息不作为最终正文', () => {
  const streamer = new ResultStreamer();
  streamer.add({ type: 'assistant/message', data: { interrupted: true, message: { content: '被中断' } } });
  assert.equal(streamer.finalContent, null);
});

test('等待 turn/end：成功、超时、错误与关闭', async () => {
  const success = new ResultStreamer();
  const waiting = success.waitForTurnEnd({ timeoutMs: 1000 });
  success.add({ type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal((await waiting).type, 'turn/end');

  const timeout = new ResultStreamer();
  await assert.rejects(timeout.waitForTurnEnd({ timeoutMs: 20 }), (error) => error.code === 'DSH_TIMEOUT');

  const failed = new ResultStreamer();
  const waitFail = failed.waitForTurnEnd({ timeoutMs: 1000 });
  failed.addError(new Error('follow 断开'));
  await assert.rejects(waitFail, /follow 断开/);

  const closed = new ResultStreamer();
  const waitClosed = closed.waitForTurnEnd({ timeoutMs: 1000 });
  closed.close();
  await assert.rejects(waitClosed, /关闭/);
});

test('中止信号立即结束等待', async () => {
  const streamer = new ResultStreamer();
  const controller = new AbortController();
  const waiting = streamer.waitForTurnEnd({ timeoutMs: 1000, signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, /已取消/);
});
