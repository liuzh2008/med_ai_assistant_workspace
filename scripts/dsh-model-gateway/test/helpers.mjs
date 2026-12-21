import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../model-config.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
export const GATEWAY_ROOT = path.resolve(TEST_DIR, '..');

export function makeNode(overrides = {}) {
  return {
    id: 'a',
    pool: 'dsh',
    baseURL: 'http://127.0.0.1:1/v1',
    maxConcurrency: 1,
    weight: 1,
    ...overrides,
  };
}

export function makePool(overrides = {}) {
  return {
    id: 'dsh',
    model: 'qwen4-35b-a3b',
    contextWindow: 131072,
    maxTokens: 65536,
    maxTokensPolicy: 'enforce',
    quotas: {
      high: { maxConcurrent: null, maxQueued: 20 },
      normal: { maxConcurrent: null, maxQueued: 20 },
      low: { maxConcurrent: null, maxQueued: 20 },
    },
    ...overrides,
  };
}

export function baseRawConfig(overrides = {}) {
  return {
    server: { host: '127.0.0.1', port: 0, ...(overrides.server || {}) },
    defaults: {
      queueTimeoutMs: 200,
      headersTimeoutMs: 1500,
      responseTimeoutMs: 1500,
      streamIdleTimeoutMs: 1500,
      healthCheckIntervalMs: 600000,
      healthCheckTimeoutMs: 500,
      unhealthyThreshold: 1,
      healthyThreshold: 1,
      maxAttempts: 2,
      maxQueueLength: 20,
      ...(overrides.defaults || {}),
    },
    defaultPriority: overrides.defaultPriority,
    priorities: overrides.priorities || {
      high: { level: 0 },
      normal: { level: 1 },
      low: { level: 2 },
    },
    pools: overrides.pools || [makePool()],
    nodes: overrides.nodes || [makeNode()],
  };
}

export function makeConfig(overrides = {}) {
  return normalizeConfig(baseRawConfig(overrides));
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
