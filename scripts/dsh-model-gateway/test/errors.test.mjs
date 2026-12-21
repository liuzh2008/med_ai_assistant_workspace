import test from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError, toOpenAiError } from '../errors.mjs';

test('GatewayError 映射为 OpenAI 兼容错误体并保留 Retry-After', () => {
  const mapped = toOpenAiError(new GatewayError(429, 'queue_full', '队列已满', {
    type: 'rate_limit_error',
    retryAfter: 1,
  }));
  assert.equal(mapped.status, 429);
  assert.equal(mapped.body.error.code, 'queue_full');
  assert.equal(mapped.body.error.type, 'rate_limit_error');
  assert.equal(mapped.retryAfter, 1);
});

test('未知错误隐藏内部细节并返回 500', () => {
  const mapped = toOpenAiError(new Error('secret internal detail'));
  assert.equal(mapped.status, 500);
  assert.equal(mapped.body.error.code, 'internal_error');
  assert.doesNotMatch(JSON.stringify(mapped.body), /secret/);
});
