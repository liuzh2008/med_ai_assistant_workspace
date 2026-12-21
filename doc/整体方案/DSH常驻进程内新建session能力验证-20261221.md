# DSH 常驻进程内新建 session 能力验证

- 日期：2026-12-21
- 结论：**支持。** 在同一个已启动的 DSH Web 常驻进程内，可以连续及并发新建多个 session；创建过程不重启进程，也不派生新的进程。
- 被测版本：DSH `0.2.1-rc.2`（本机开发 checkout：`C:\Users\Administrator\Documents\Qoder\2026-08-13\chat-1\deepseek-harness-dev`）
- 关联：[《DSH诊断与问答平台正式开发方案-20261221》](<DSH诊断与问答平台正式开发方案-20261221.md>) §5.2、§十五第 2 项

## 一、测试目标

验证一个已经启动的 DSH Web 实例能否作为常驻进程使用：

1. 在进程不重启的情况下多次新建 session；
2. 连续和并发创建都可用；
3. 新建的 session 能被宿主识别（列表可见）并持久化到 `DSH_HOME`；
4. 创建期间宿主进程 PID 与子进程数保持不变。

本次只验证「新建 session 与落盘」，未调用模型、未发送 prompt。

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

## 七、结论边界与待验证项

本次实测结论仅覆盖 **DSH Web 常驻进程的 session 创建、列表与落盘**。以下项目未验证，正式方案落地前需补充：

1. **session 关闭/清理**：源码有 `workspace/archiveSession`（归档）和 `session/cancel`（取消），但归档/取消是否释放 Agent/运行时资源、是否清理磁盘文件，需另测；`session-controller` 未提供 `session/delete` 一类删除方法。
2. **会话上下文隔离**：多个 session 在同一个宿主进程中，是否保证工具状态、系统提示、历史消息完全隔离，需发 prompt 后验证。
3. **单实例串行约束**：方案要求的「一个实例同一时刻只处理一个会话」是上层调度约束，DSH 本身未在本次测试中证明会拒绝并发任务；需由 worker 控制。
4. **SDK 路径**：`dsh --profile sdk` 的协议中没有显式 `session/create`；`session/prompt` 传入未知 `sessionId` 时会惰性创建 session+Agent（见 `packages/sdk/protocol/src/types.ts`、`packages/sdk/server/src/server.ts`），本次未实测。
5. **长稳与内存**：未做大量 session 创建、长时运行、内存增长和并发压力测试。
6. **完整任务链**：未验证创建后 prompt、流式输出、工具调用、取消和异常恢复。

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
