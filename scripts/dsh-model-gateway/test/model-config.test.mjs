import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  ConfigError,
  estimateInputTokens,
  estimateTextTokens,
  findNode,
  findPoolByModel,
  getDefaultTimeout,
  loadConfigFile,
  normalizeConfig,
} from '../model-config.mjs';
import { GATEWAY_ROOT, makeConfig, makeNode, makePool } from './helpers.mjs';

test('正式配置：Qwen4 诊断参数为 65536 / 131072，参数归模型配置', () => {
  const config = loadConfigFile(path.join(GATEWAY_ROOT, 'config', 'model-gateway.config.json'));
  const pool = findPoolByModel(config, 'qwen4-35b-a3b');
  assert.ok(pool);
  assert.equal(pool.maxTokens, 65536);
  assert.equal(pool.contextWindow, 131072);
  assert.equal(pool.maxTokensPolicy, 'enforce');
  assert.equal(config.nodes.length, 2);
  assert.equal(config.nodes.find((node) => node.id === 'ninfer-standby-example').enabled, false);
  assert.equal(config.server.port, 3290);
  assert.equal(config.server.maxBodyBytes, 4194304);
  assert.equal(config.defaults.maxQueuedBytes, 33554432);
  assert.equal(config.defaults.maxQueuedRequests, 200);
});

test('normalize 填充默认值与各优先级配额', () => {
  const config = makeConfig({
    oldField: true,
    server: {},
    priorities: undefined,
    pools: [makePool()],
    nodes: [makeNode()],
  });
  assert.equal(config.server.host, '127.0.0.1');
  assert.equal(config.defaults.maxAttempts, 2);
  assert.equal(config.defaults.maxQueuedRequests, 1000);
  assert.equal(config.defaults.maxQueuedBytes, 64 * 1024 * 1024);
  assert.equal(config.defaultPriority, 'normal');
  assert.deepEqual(Object.keys(config.priorities).sort(), ['high', 'low', 'normal']);
  assert.deepEqual(config.pools[0].quotas.high, { maxConcurrent: null, maxQueued: 20 });
  assert.equal(config.nodes[0].model, 'qwen4-35b-a3b');
  assert.equal(config.nodes[0].contextWindow, 131072);
  assert.equal(config.nodes[0].enabled, true);
  assert.equal('oldField' in config, false);
  assert.equal('_defaults' in config.nodes[0], false);
});

test('maxTokensPolicy 默认 enforce，可切到 default', () => {
  const defaultPolicy = makeConfig({ pools: [makePool({ maxTokensPolicy: undefined })] });
  assert.equal(defaultPolicy.pools[0].maxTokensPolicy, 'enforce');
  const permissive = makeConfig({ pools: [makePool({ maxTokensPolicy: 'default' })] });
  assert.equal(permissive.pools[0].maxTokensPolicy, 'default');
});

test('拒绝 contextWindow 小于 maxTokens', () => {
  assert.throws(
    () => makeConfig({ pools: [makePool({ contextWindow: 32768, maxTokens: 65536 })] }),
    (error) => error instanceof ConfigError && /contextWindow/.test(error.message),
  );
});

test('拒绝重复的模型池、节点与模型声明', () => {
  assert.throws(
    () => makeConfig({ pools: [makePool(), makePool()] }),
    (error) => error instanceof ConfigError && /模型池 id 重复/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ nodes: [makeNode(), makeNode()] }),
    (error) => error instanceof ConfigError && /节点 id 重复/.test(error.message),
  );
  assert.throws(
    () => makeConfig({
      pools: [makePool(), makePool({ id: 'pool2' })],
      nodes: [makeNode(), makeNode({ id: 'b', pool: 'pool2' })],
    }),
    (error) => error instanceof ConfigError && /同一模型/.test(error.message),
  );
});

test('拒绝非法节点配置', () => {
  const cases = [
    [{ nodes: [makeNode({ baseURL: 'ftp://127.0.0.1/v1' })] }, /http\/https/],
    [{ nodes: [makeNode({ baseURL: 'not a url' })] }, /合法 URL/],
    [{ nodes: [makeNode({ baseURL: 'http://127.0.0.1:5080/v1?debug=1' })] }, /查询串/],
    [{ nodes: [makeNode({ baseURL: 'http://127.0.0.1:5080/v1#frag' })] }, /查询串/],
    [{ nodes: [makeNode({ pool: 'missing' })] }, /不存在的模型池/],
    [{ nodes: [makeNode({ weight: 0 })] }, /weight/],
    [{ nodes: [makeNode({ weight: 'x' })] }, /weight/],
    [{ nodes: [makeNode({ maxConcurrency: 0 })] }, /maxConcurrency/],
    [{ nodes: [makeNode({ healthPath: 'models' })] }, /healthPath/],
    [{ nodes: [makeNode({ upstreamPath: 'chat' })] }, /upstreamPath/],
    [{ nodes: [makeNode({ apiKeyEnv: 1 })] }, /apiKeyEnv/],
    [{ nodes: [makeNode({ enabled: 'yes' })] }, /enabled/],
    [{ nodes: [makeNode({ id: '  ' })] }, /id/],
    [{ nodes: [makeNode({ model: ' ' })] }, /model/],
    [{ nodes: [makeNode({ model: 'other-model' })] }, /模型池/],
  ];
  for (const [overrides, pattern] of cases) {
    assert.throws(
      () => makeConfig(overrides),
      (error) => error instanceof ConfigError && pattern.test(error.message),
    );
  }
});

test('拒绝非法优先级配置', () => {
  assert.throws(
    () => makeConfig({ priorities: {} }),
    (error) => error instanceof ConfigError && /priorities/.test(error.message),
  );
  assert.throws(
    () => makeConfig({
      priorities: { high: { level: 0 }, normal: { level: 1 }, low: { level: 0 } },
    }),
    (error) => error instanceof ConfigError && /重复 level/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ priorities: { normal: { level: -1 } } }),
    (error) => error instanceof ConfigError && /level/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaultPriority: 'urgent' }),
    (error) => error instanceof ConfigError && /defaultPriority/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaultPriority: 'constructor' }),
    (error) => error instanceof ConfigError && /defaultPriority/.test(error.message),
  );
});

test('拒绝非法配额配置', () => {
  assert.throws(
    () => makeConfig({ pools: [makePool({ quotas: { urgent: { maxConcurrent: 1 } } })] }),
    (error) => error instanceof ConfigError && /未定义的优先级/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ pools: [makePool({ quotas: { normal: { maxConcurrent: -1 } } })] }),
    (error) => error instanceof ConfigError && /maxConcurrent/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ pools: [makePool({ quotas: { normal: { maxQueued: -1 } } })] }),
    (error) => error instanceof ConfigError && /maxQueued/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ pools: [makePool({ quotas: { constructor: { maxConcurrent: 1 } } })] }),
    (error) => error instanceof ConfigError && /未定义的优先级/.test(error.message),
  );
});

test('拒绝非法服务器配置与默认值', () => {
  assert.throws(
    () => makeConfig({ server: { port: 70000 } }),
    (error) => error instanceof ConfigError && /server\.port/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ server: { host: '' } }),
    (error) => error instanceof ConfigError && /server\.host/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaults: { headersTimeoutMs: -1 } }),
    (error) => error instanceof ConfigError && /headersTimeoutMs/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaults: { maxAttempts: 0 } }),
    (error) => error instanceof ConfigError && /maxAttempts/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaults: { healthCheckIntervalMs: 0 } }),
    (error) => error instanceof ConfigError && /healthCheckIntervalMs/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ defaults: { healthCheckTimeoutMs: 0 } }),
    (error) => error instanceof ConfigError && /healthCheckTimeoutMs/.test(error.message),
  );
});

test('拒绝空模型池或空节点', () => {
  assert.throws(
    () => makeConfig({ pools: [] }),
    (error) => error instanceof ConfigError && /pools/.test(error.message),
  );
  assert.throws(
    () => makeConfig({ nodes: [] }),
    (error) => error instanceof ConfigError && /nodes/.test(error.message),
  );
  assert.throws(
    () => normalizeConfig(null),
    (error) => error instanceof ConfigError,
  );
});

test('loadConfigFile 对缺失与非法 JSON 给出明确错误', async () => {
  assert.throws(
    () => loadConfigFile(path.join(GATEWAY_ROOT, 'config', 'missing.json')),
    (error) => error instanceof ConfigError && /无法读取/.test(error.message),
  );
  const fs = await import('node:fs');
  const os = await import('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mgw-config-'));
  const file = path.join(tmp, 'bad.json');
  fs.writeFileSync(file, '{not json', 'utf8');
  assert.throws(
    () => loadConfigFile(file),
    (error) => error instanceof ConfigError && /不是合法 JSON/.test(error.message),
  );
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('工具函数：查找模型池、节点与默认超时', () => {
  const config = makeConfig();
  assert.equal(findPoolByModel(config, 'unknown'), null);
  assert.equal(findPoolByModel(config, 'qwen4-35b-a3b').id, 'dsh');
  assert.equal(findNode(config, 'missing'), null);
  assert.equal(findNode(config, 'a').id, 'a');
  assert.equal(getDefaultTimeout(config, 'queueTimeoutMs'), 200);
  assert.throws(() => getDefaultTimeout(config, 'missing'), ConfigError);
});

test('上下文估算：CJK、ASCII、消息与工具', () => {
  assert.equal(estimateTextTokens(''), 0);
  assert.equal(estimateTextTokens('你好'), 2);
  assert.equal(estimateTextTokens('abcd'), 1);
  assert.equal(estimateTextTokens('你好abcd'), 3);
  const body = {
    messages: [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: [{ type: 'text', text: 'abcd' }] },
    ],
    tools: [{ type: 'function', function: { name: 'search', description: '查询' } }],
  };
  const tokens = estimateInputTokens(body);
  assert.ok(tokens > 0);
  assert.ok(Number.isInteger(tokens));
  assert.equal(estimateInputTokens({ messages: [] }), 0);
  assert.equal(estimateInputTokens({}), 0);
  assert.equal(estimateInputTokens({ messages: [{ content: 1, flag: true }] }) > 0, true);
});
