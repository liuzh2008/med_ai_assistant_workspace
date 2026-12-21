# DSH 常驻进程内新建 session 能力验证

- 日期：2026-12-21
- 结论：**支持。** 在同一个已启动的 DSH Web 常驻进程内，可以连续及并发新建多个 session；创建过程不重启进程，也不派生新的进程。
- 补充（2026-12-21）：同一实例内并发运行两个 session 时，各自的工具调用、耗时、工具结果和最终回答可分别通过 `session/follow` 与 `session/page` 获取；见 §九。
- 被测版本：DSH `0.2.1-rc.2`（本机开发 checkout：`C:\Users\Administrator\Documents\Qoder\2026-08-13\chat-1\deepseek-harness-dev`）
- 关联：[《DSH诊断与问答平台正式开发方案-20261221》](<DSH诊断与问答平台正式开发方案-20261221.md>) §5.2、§十五第 2 项

## 一、测试目标

验证一个已经启动的 DSH Web 实例能否作为常驻进程使用：

1. 在进程不重启的情况下多次新建 session；
2. 连续和并发创建都可用；
3. 新建的 session 能被宿主识别（列表可见）并持久化到 `DSH_HOME`；
4. 创建期间宿主进程 PID 与子进程数保持不变。

首轮验证「新建 session 与落盘」，未调用模型、未发送 prompt；§九补充验证了多 session 并发执行、工具调用、耗时与结果分离。

## 二、测试环境

| 项 | 值 |
|---|---|
| 实例 | 独立 `DSH_HOME` 临时目录（测试后已删除） |
| 监听 | `127.0.0.1:3097`（仅本机） |
| 启动命令 | `pnpm dsh web --port 3097 --no-open --host 127.0.0.1` |
| profile | 由内置 `web` 模板自动初始化，仅 `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`；未加载生产第三方插件与生产凭据 |
| Node | `v24.11.1` |
| 测试工作区 | 临时目录（与生产工作区隔离，测试后已删除） |
| 宿主进程 | PID `68528`，启动时间 `2026-12-21 11:37:21` |

启动后实例打印带 bootstrap token 的地址；用该 token 换一次 Cookie 后即可调用 `/api/*`。测试全程未操作本机 3081/3083 实例。

## 三、调用方式

### 3.1 新建 session

`session/create` 的请求体采用 Web 传输层的 JSON 封装，参数嵌套在 `payload.args.request` 下：

```json
{
  "type": "client-request",
  "rpcId": "probe-1-session/create",
  "method": "session/create",
  "payload": {
    "args": {
      "request": {
        "cwd": "<隔离工作区绝对路径>"
      }
    }
  }
}
```

响应中 `result.ok` 为 `true`，`result.value.sessionId` 即新 session 标识。

### 3.2 查询 session 列表

```json
{
  "type": "client-request",
  "rpcId": "probe-session-list",
  "method": "session/list",
  "payload": {
    "args": {
      "_request": {}
    }
  }
}
```

注意：当前版本 `session/list` 的形参名是 `_request`，传 `request` 会返回 `gateway/arguments-invalid`（`missing "_request"; unexpected "request"`）。

## 四、测试步骤与结果

测试序列：

1. 调用 `session/list` 记录基线：0 条；
2. 顺序调用 3 次 `session/create`；
3. 用 `Promise.all` 并发调用 2 次 `session/create`；
4. 再次调用 `session/list` 核对。

结果：

| 检查项 | 结果 |
|---|---|
| 基线 session 数 | 0 |
| 顺序创建 | 3 个，全部成功 |
| 并发创建 | 2 个，全部成功 |
| 创建后 `session/list` 数 | 5 |
| 5 个 ID 是否唯一 | 是 |
| 5 个 session 是否都在列表中 | 是 |
| 宿主 PID 是否变化 | 不变，始终为 `68528` |
| 宿主启动时间是否变化 | 不变，始终为 `11:37:21` |
| 宿主子进程 | 0 个 |
| 落盘文件 | 5 个 `session.v4.jsonl.zstd`，大小 352–356 字节 |

创建的 session 标识：

```text
session-fb3a4d29-79ef-49b1-9f1a-2d710a864ea9
session-5d0663f7-0e2c-4bd6-93dd-6f018fea693b
session-0b7a9374-07c9-4377-bc51-7703aa5243f8
session-95e52dd8-70e4-4b3b-9cde-3a6b04f87f51
session-52b9264e-3180-4473-a6e1-2566537f8ff2
```

落盘结构：

```text
$DSH_HOME/sessions/<工作区编码目录>/<sessionId>/session.v4.jsonl.zstd
```

空白 session 也会立即生成目录和文件；后续任务若持续新建 session，需要关注会话文件累积。

## 五、源码依据

创建入口在宿主进程内，不经过子进程：

- 远程方法：`deepseek-harness-dev\packages\api\session-controller\src\index.ts` 的 `@Remote('create')`（约 300–303 行）；
- 创建逻辑：`...\session-controller\src\commands.ts` 的 `SessionCommandController.create`（约 111 行）；
- 会话与 Agent 创建：`...\session-controller\src\agent.ts` 的 `createSession`（约 278 行），最终调用宿主的 `agents.create`。

调用语义：不传 `sessionId` 时由宿主生成新 session；传 `sessionId` 可能复用可复用的空白会话。需要「每任务强制新 session」时，应省略 `sessionId`。

## 六、对开发方案的影响

- 方案 §5.2「实例进程可常驻 + 每任务新建 session」在 Web 宿主上可行，无需退回「每任务启动一次 DSH 进程」的降级方案。
- 建议 Node worker 每个任务调用 `session/create` 时不传 `sessionId`，并传入该任务隔离的工作目录。
- 每次调用会生成一份持久化会话文件，实例长期复用时必须配套清理/归档策略；方案 §5.3 的清理要求不能省略。
- 同一实例内多个 session 会真正并发执行（§九实测两个 turn 时间窗重叠），DSH 不会自动按实例串行；方案要求的「一个实例同一时刻只处理一个会话」必须由 Node worker 调度层强制保证。
- 任务级观测不要依赖 `session/list`（它只返回元数据）；Node worker 应按 `sessionId` 使用 `session/follow` 收集事件、用 `session/page` 回补历史，记录 `tool/call`、`tool/result` 的 `callId` 和事件 `time`，按需计算耗时。

## 七、结论边界与待验证项

本文件已覆盖 DSH Web 常驻进程的并发 session 创建、落盘、并发执行与事件/结果分离。以下项目仍未验证，正式方案落地前需补充：

1. **session 关闭/清理**：源码有 `workspace/archiveSession`（归档）和 `session/cancel`（取消），但归档/取消是否释放 Agent/运行时资源、是否清理磁盘文件，需另测；`session-controller` 未提供 `session/delete` 一类删除方法。
2. **会话上下文隔离（已部分验证）**：§九确认两个并发 session 各自读取不同 cwd 的 `info.txt`，工具调用、工具结果和最终回答未串；但只测了 `read` 工具，未覆盖系统提示/历史消息在所有工具、写操作、shell 或外部状态下的隔离。
3. **单实例串行约束**：§九实测同一实例内两个 session 的 turn 时间窗重叠，DSH 不会按实例自动串行；方案要求的「一个实例同一时刻只处理一个会话」必须由 worker 强制约束。
4. **SDK 路径**：`dsh --profile sdk` 的协议中没有显式 `session/create`；`session/prompt` 传入未知 `sessionId` 时会惰性创建 session+Agent（见 `packages/sdk/protocol/src/types.ts`、`packages/sdk/server/src/server.ts`），本次未实测。
5. **长稳与内存**：未做大量 session 创建、长时运行、内存增长和并发压力测试。
6. **完整任务链（已部分验证）**：§九验证了创建→prompt→工具调用→最终回答→turn/end 整链；流式 assistant chunk、取消、失败重试、异常恢复仍未验证。
7. **工具副作用隔离**：本测试的两个 session 使用不同 cwd 且只调用只读 `read`；若共享 cwd、写文件、启动 shell/MCP 或使用同一外部服务，副作用仍可能互相影响，需要 worker 为任务分配隔离工作目录并控制工具/并发。

## 八、复现要点

```powershell
$env:DSH_HOME = '<独立临时目录>'
pnpm dsh web --port 3097 --no-open --host 127.0.0.1
```

启动后：

1. 用启动输出里的地址访问，拿到 `Set-Cookie`；
2. 携带该 Cookie 调用 `POST /api/session/create`（请求体见 3.1）；
3. 调用 `POST /api/session/list`（请求体见 3.2）核对数量；
4. 检查 `$DSH_HOME/sessions` 下的 `session.v4.jsonl.zstd`；
5. 测试结束后停止实例并删除临时 `DSH_HOME`。

## 九、补充验证：多 session 并发工具调用、用时、结果分开获取（2026-12-21）

测试代码：`scripts/dsh-verify/verify-concurrent-sessions.mjs`
本机模型 overlay：`scripts/dsh-verify/local-ninfer-overlay.yml`

### 9.1 方法

- 在另一个隔离 `DSH_HOME` 的 DSH Web 实例（`0.2.1-rc.2`，端口 `3097`）上，通过 `--patch` 加载本机 NInfer 模型（`local-ninfer` / `qwen4-35b-a3b`，`http://127.0.0.1:5080/v1`）；overlay 同时设 `danger-full-access`，并关闭 `agent-instructions`、`session-title-llm`，避免无关内容干扰。
- 用 `Promise.all` 并发调用两次 `session/create`，两个 session 的 `cwd` 分别为临时目录 `a`、`b`；各自 `info.txt` 写入不同唯一标记。
- 分别为两个 session 打开独立的 `session/follow` WebSocket（`/api/remote.mux`，带登录 Cookie），然后 `Promise.all` 并发发送 `session/prompt`。提示要求只调用 `read` 读取当前目录 `info.txt`，并只回复文件中的标记。
- 等待两个 session 各自的 `turn/end`；随后用同一 `sessionId` 调用 `session/page`（`throughSeq` 取该 session 最后事件序号），比较 follow 与 page 的历史。
- 断言：两个 session 都有工具调用和工具结果；各自工具结果/最终回答只含自己的标记；follow 和 page 均不含对方的标记；page 与 follow 的工具调用数一致。

### 9.2 结果

| 会话 | sessionId | 工具调用 | 工具耗时 | turn 耗时 | 最终回答 |
|---|---|---|---|---|---|
| A | `session-9cefbb56-603b-4351-887b-7782683cd264` | `read`（`a/info.txt`） | 14 ms | 19,884 ms（step 14,650 + 5,107 ms） | `ALPHA-df2fcadc6d87` |
| B | `session-b2ef214d-a888-4353-888c-41d4e8807c8a` | `read`（`b/info.txt`） | 9 ms | 22,392 ms（step 17,470 + 4,829 ms） | `BRAVO-b3c2a3d1124b` |

- 两个 session 事件数均为 23；各 1 次 `tool/call` + 1 次 `tool/result`；`turn/end.reason.kind=completed`。
- 两个 turn 的时间窗有重叠（`concurrencyOverlap=true`），说明同一实例内的两个 session 确实并发执行，DSH 没有按实例串行化。
- 各自的 follow 流与 page 历史中，**只出现本 session 的标记**；A 不含 `BRAVO-...`，B 不含 `ALPHA-...`；page 与 follow 的 `tool/call`/`tool/result` 数量一致（1/1），`page.hasMore=false`。
- 每个事件带 `type`、`seq`、`time`（Unix epoch ms）、`data`；`tool/call` 带 `callId/name/arguments`，`tool/result` 的 `message.toolCallId` 与 `callId` 配对。示例中工具耗时为 `tool/result.time - tool/call.time`，turn 耗时为 `turn/end.time - turn/start.time`。
- `session/list` 返回的只是会话元数据（`sessionId`、`cwd`、`running` 等），不包含工具调用、工具结果或耗时；要拿到这些必须读取 follow/page 事件。

### 9.3 源码依据

- 事件信封：`packages/core/session/src/types.ts`（`SessionEvent`：`seq` 单调、`time` Unix epoch ms，约 494–501 行）；
- 工具事件：同文件 `tool/call`（约 362 行，`turn/step/callId/name/arguments`）与 `tool/result`（约 376–386 行，含 `message`，结果按 `message.toolCallId` 配对）；
- follow 只订阅目标 Session：`packages/api/session-controller/src/history.ts` 的 `ctx.on('session/event', ...)` 中 `if (session.id !== target) return`（约 146–150 行）；
- page/follow 以 `address.sessionId` 定位：`packages/api/session-controller/src/index.ts` 的 `page`/`follow`（约 518–539 行）及类型 `packages/api/session-controller/src/types.ts`（约 488–509 行、570–581 行）；
- `SessionSummary` 只有元数据：`packages/api/session-controller/src/types.ts` 约 178–191 行。

### 9.4 边界

- 只验证了 `read` 这一种工具、两个并发 session、不同 cwd；未覆盖写文件、shell、MCP、外部服务、同 cwd 下的副作用冲突。
- 未验证取消、失败/重试、流式 assistant chunk、长稳和内存。
- 耗时为事件时间戳差，包含排队、模型请求/工具调度等 wall-clock 时间，不等同于工具独占 CPU 或模型独占算力时间；并发时还会受共享算力影响。
- `session/follow` 是每条 session 一条订阅流；若换成 SDK stdio 协议，所有通知走同一条流，但通知带 `sessionId`，客户端仍需按 `sessionId` 分流（SDK 路径本次未实测）。
- 测试脚本适用于已启动、带可用模型和 `read` 工具的 DSH Web 实例；本地复现需先准备模型 overlay 与环境变量（见脚本头注释）。
- 资源开销对比（1 实例 2 会话 vs 2 实例各 1 会话）另见 [DSH单实例双会话与双实例单会话资源对比-20261221.md](<DSH单实例双会话与双实例单会话资源对比-20261221.md>)。
