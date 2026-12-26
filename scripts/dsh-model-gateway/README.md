# DSH 独立模型网关

零第三方依赖的 Node HTTP/SSE 模型网关，实现 DSH 平台分册 04 的 T0/T1/T2：单上游转发与流式、并发槽位与排队、模型参数边界、多 NInfer 路由与健康/故障切换、优先级/配额与多模型池隔离。

- 模型参数（`maxTokens`、`contextWindow`、`baseURL`、API Key 环境变量）只属于本服务的配置文件：
  `config/model-gateway.config.json`
- 不读取、不修改 Prompt 模板与业务模板；不在日志中输出 Prompt 正文、患者数据或 API Key。
- 默认监听 `127.0.0.1:3290`；DSH 只配置网关地址。

## 启动

```powershell
# 若上游需要 Key（测试服 drop-in 或公网 NInfer）
$env:NINFER_GATEWAY_KEY = '<NInfer gateway key>'

node scripts/dsh-model-gateway/server.mjs
```

自定义配置路径：

```powershell
$env:MODEL_GATEWAY_CONFIG = 'D:\path\model-gateway.config.json'
node scripts/dsh-model-gateway/server.mjs
```

启动日志只打印池数量、节点数量与监听地址。健康检查从监听成功时开始。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz`、`/health` | 存活探针，始终 200；网关与节点健康、槽位/排队/优先级运行状态；仅当所有模型池都至少有一个健康节点时 `status=ok`，否则 `degraded` |
| GET | `/readyz` | 就绪探针：所有模型池都至少有一个健康节点返回 200，否则 503（响应体同 `/healthz`） |
| GET | `/v1/models` | 模型池列表，附带 `context_window`、`max_tokens` |
| POST | `/v1/chat/completions` | OpenAI-compatible；`stream: true` 走 SSE |

请求头：

- `x-dsh-priority: high|normal|low`（缺省 `normal`）。高优先级先于低优先级获得槽位，不抢占运行中的请求。
- `Authorization` 由网关按节点 `apiKeyEnv` 替换为上游 Key，不透明转发客户端 Key。

错误统一为：

```json
{ "error": { "message": "...", "type": "...", "code": "..." } }
```

主要错误码：`model_not_found`（404）、`unknown_priority`/`invalid_max_tokens`/`max_tokens_exceeds_model_limit`/`context_window_exceeded`（400）、`queue_full`/`queue_timeout`（429，带 `Retry-After`）、`no_available_node`/`upstream_api_key_missing`（503）、`upstream_failed`（502）、`upstream_timeout`（504）。

## 配置边界

- `pools[].maxTokens` / `contextWindow`：模型池参数；`contextWindow >= maxTokens` 才允许加载。
- `maxTokensPolicy`：
  - `enforce`（默认）：请求 `max_tokens` 被模型配置覆盖，旧 DSH profile 的 24576 不会再穿透到上游；请求值超过上限时返回 400。
  - `default`：缺省使用模型配置，允许请求用更小的 `max_tokens`。
- 上下文估算采用保守字符规则（CJK 1 字符≈1 token，其他 4 字符≈1 token），仅在进入队列前做边界保护；不是精确计费。
- `pools[]` 之间相互隔离：不同模型池各有独立排队、配额与权重状态，一个池占满不借用另一个池的节点（符合 DSH 模型池与其他模型池隔离）。
- `nodes[]`：
  - `pool` 绑定模型池；节点模型继承模型池的 `model`，如填写 `model` 必须与池一致（不同模型需配置独立模型池）。`contextWindow` 可按节点覆盖，用于异构节点能力匹配。
  - `maxConcurrency` 是单节点槽位上限；`weight` 参与平滑加权轮询（按模型池独立维护）。
  - `healthPath`（默认 `/models`）拼接在 `baseURL` 后；`enabled: false` 的节点不参与路由、不做健康探测。
  - `apiKeyEnv` 指向环境变量名；环境变量缺失时该节点请求会失败并被重试到其他节点。
- `defaults`：
  - `queueTimeoutMs` 排队超时；`headersTimeoutMs` 等待上游响应头超时。
  - `responseTimeoutMs` 非流式响应体超时；`streamIdleTimeoutMs` 流式空闲超时。
  - `healthCheckIntervalMs`/`healthCheckTimeoutMs`/`unhealthyThreshold`/`healthyThreshold` 健康判定；间隔与探测超时必须为正整数。
  - `maxAttempts` 单请求可重试次数（默认 2）。
  - `maxQueueLength` 未单独配置某优先级 `maxQueued` 时的默认值；`maxQueuedRequests`/`maxQueuedBytes` 是跨模型池的全局排队条数与请求体字节预算，任一超限返回 429 `queue_full`。
- `server.maxBodyBytes` 默认 4MiB；大请求在读取阶段即受限，避免排队期间持有过多请求体。

## 路由与重试语义

1. 按模型找到唯一模型池，拒绝未知模型。
2. 节点过滤顺序：模型池、模型（节点继承池模型）、上下文能力、健康状态、排除列表（重试过的节点）。
3. 成功/失败按阈值更新健康；健康变化会触发排队任务重新调度。
4. 失败重试只发生在尚未向客户端写出响应字节之前：连接错误、上游 5xx、超时、缺少 Key 可重试；已提交 SSE 或已转发 4xx 不重试。
5. 上游 4xx 原样透传；5xx 在尝试耗尽后归并为 502 `upstream_failed`；响应头超时归并为 504 `upstream_timeout`。
6. 客户端断开：排队中的任务从队列移除；运行中的上游请求被中止并释放槽位。

## DSH 接入示例

见 `scripts/dsh-verify/local-model-gateway-overlay.yml`。将 DSH profile 的 provider `baseURL` 指向网关后，DSH 只需知道一个地址：

```yaml
baseURL: http://127.0.0.1:3290/v1
models:
  - id: qwen4-35b-a3b
    contextWindow: 131072
    maxTokens: 65536
```

该 overlay 是隔离验证参考，未应用到生产 profile。网关配置仍是模型参数的权威来源；Prompt 模板中不写 `maxTokens`。

## 测试与验证

```powershell
# 单元 + HTTP 契约测试（不连真实 GPU）
node --test scripts/dsh-model-gateway/test/*.test.mjs scripts/dsh-verify/model-gateway-contract.test.mjs

# 覆盖率观测（非 CI 门禁）
node --test --experimental-test-coverage scripts/dsh-model-gateway/test/*.test.mjs scripts/dsh-verify/model-gateway-contract.test.mjs

# 真实 NInfer 隔离验证（本机 127.0.0.1:5080，非 CI 门禁）
node scripts/dsh-verify/verify-model-gateway-ninfer.mjs
```

真实验证脚本通过透明记录代理连接本机 NInfer：它断言网关实际转发的 `max_tokens` 为 65536，并验证非流式完成与流式 `[DONE]`。真实 GPU 压测/长稳与超长输出长跑属于 T3，不在本次范围。

## 当前状态

- 代码与契约测试已落地；第二台 NInfer 节点在正式配置中为 `enabled: false` 示例，部署时填写真实地址并启用。
- 测试服服务已部署并默认指向 DeepSeek official API（`deepseek-v4-flash`）；DSH 目标 profile 通过 `http://127.0.0.1:3290/v1` 使用该网关。本机 Qwen3.5-4B 意图路由不经过此网关。NInfer/qwen4 已停止。
- 网关未实现客户端鉴权，默认只监听 `127.0.0.1`；如需跨机或对外暴露，必须增加网络 ACL/反向代理鉴权，并保持上游 Key 只在服务端环境变量中。
- `/healthz`、`/readyz` 不返回 API Key 或上游节点 `baseURL`；上游地址只在配置文件与进程内使用。
- 上游 API Key（当前 DeepSeek 为 `DEEPSEEK_API_KEY`，NInfer 为 `NINFER_GATEWAY_KEY`）仅从环境变量读取，禁止写入配置文件、日志或文档。
