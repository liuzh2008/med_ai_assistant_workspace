# SAG-Wiki MCP 接入 DSH 调用测试

- 日期：2026-12-18
- 范围：三个 SAG-Wiki 实例能否通过 **MCP（Streamable HTTP）** 被 DSH 调用；不涉及 NInfer、不涉及业务 Prompt 生成
- 性质：可行性实测 + 协议/配置核对；**未改动生产 web profile（3083 当前实例）**
- 边界：SAG 实例未重启、未改配置；测试用独立 `DSH_HOME` 的 headless 实例（不占端口）；未触碰 24681/24682/3081
- 关联：[SAG-Wiki 三实例检索速度基准测试](<SAG-Wiki三实例检索速度基准测试-20261218.md>)、[SAG-Wiki 多进程并行检索速度基准测试](<SAG-Wiki多进程并行检索速度基准测试-20261218.md>)

## 零、结论先行

1. **可以调用**。在隔离的 DSH headless 实例中，DSH 通过 `@deepseek-ai/dsh-mcp-client`（Streamable HTTP）同时接入三个 SAG 实例，成功发现工具并实际调用：
   - `mcp__sag-guidelines__search`（指南/共识/质控，`mode=fast`，2 条）→ completed
   - `mcp__sag-habits__search`（院内习惯，`mode=fast`，2 条）→ completed
   - `mcp__sag-patient__folders`（患者库根目录）→ completed
   - 首轮 run **exit 0、0 error**，端到端 8.2 s（主要是模型时间）；工具侧 SAG `elapsed_ms` 为 2 ms 级。
2. **SAG 每实例的 MCP 只暴露 2 个工具**：`search` 和 `folders`；`serverInfo` 为 `sag-wiki 0.3.11`，协议响应 `2025-06-18`，认证沿用该实例的 API Key（`Authorization: Bearer …`）。
3. **必须显式传 `mode: "fast"`**。SAG MCP 的 `search` 工具 schema 默认 `mode=deep`；三个实例均未配置决策模型，不传 mode 会返回 `decision_not_configured`。已实测 DSH 会把该错误显示为 `tool_result.status=error` 并把错误原样交给模型（不会伪装成功）。
4. **当前 3083 会话还没有这些工具**：本次只在隔离 headless 实例验证，生产 web profile 未加 MCP 条目，所以当前会话的工具列表里没有 `mcp__sag-*`。若要正式启用，需要按 §四 改 profile 并重载/重启。
5. **患者库数据最小化**：本轮 DSH 侧只调用患者库的 `folders`（列根目录），没有让患者片段进入云端模型上下文；患者库的 `search` 已在本地直连 MCP 探针验证（`mode=fast`、3 ms、2 条），DSH 与 MCP 协议层可用性一致。若要在 DSH 中检索患者内容，按既有测试口径使用脱敏数据即可，但建议按病例用 `paths` 限定范围。

## 一、被测对象

三个实例的 MCP 地址来自 `sag api status --json` 的 `mcp_local_url`，均为本机 127.0.0.1：

| 实例 | 端口 | MCP URL | serverName（本次配置） | 工具 |
|---|---:|---|---|---|
| 患者 SAG | 24683 | `http://127.0.0.1:24683/mcp` | `sag-patient` | `search` / `folders` |
| 院内习惯 SAG | 24684 | `http://127.0.0.1:24684/mcp` | `sag-habits` | `search` / `folders` |
| 指南/共识/质控 SAG | 24685 | `http://127.0.0.1:24685/mcp` | `sag-guidelines` | `search` / `folders` |

- SAG 版本：`0.3.11`（`serverInfo` 返回 `sag-wiki` / `0.3.11`）
- 鉴权：各实例自己的 API Key，`Authorization: Bearer <key>`（Key 不落报告）
- `tools/list` 返回的 `search` 入参：`query`（必填）、`mode`（`deep`/`fast`，默认 **`deep`**）、`paths`、`exclude`、`limit`（默认 10）
- `folders` 入参：`path`（可省略，省略时列根目录）

### 1.1 本地 MCP 直连探针（不经过 DSH）

直接对 `/mcp` 发 JSON-RPC：

| 步骤 | 结果 |
|---|---|
| `initialize` | 200；`protocolVersion: 2025-06-18`；`capabilities.tools`；`serverInfo.name=sag-wiki` |
| `notifications/initialized` | 202 |
| `tools/list` | 2 个工具：`search`、`folders` |
| `tools/call` search（指南，`mode=fast`，limit=2） | `isError=false`，`elapsed_ms=4`，2 条结果 |
| `tools/call` search（指南，**不传 mode**） | `isError=true`，`{"code":"decision_not_configured","message":"请先配置决策模型"}` |
| `tools/call` search（患者，`mode=fast`，limit=2） | `isError=false`，`elapsed_ms=3`，2 条结果（正文不落报告） |
| `tools/call` folders（患者） | 返回根目录 1 个（`kb`） |

> 结论：SAG 侧 MCP 协议、认证、工具发现与调用均正常；“默认 deep 不可用”是当前最需要注意的坑。

## 二、DSH 侧配置（隔离实例）

- DSH checkout：`C:\Users\Administrator\Documents\Qoder\2026-08-13\chat-1\deepseek-harness-dev`（版本 `0.2.1-rc.2`）
- 隔离实例：`DSH_HOME=D:\medkb\data\dsh-home-sag-mcp-test`，profile `headless`，**未占端口、未改生产 profile**
- 配置文件（overlay，非生产）：`D:\medkb\data\dsh-home-sag-mcp-test\sag-mcp.cordis.yml`
- 模型：DSH headless 默认模型，密钥通过子进程环境变量 `DEEPSEEK_API_KEY` 注入（不落盘、不打印）
- SAG 的三个 Key 通过环境变量 `SAG_PATIENT_KEY` / `SAG_HABITS_KEY` / `SAG_GUIDELINES_KEY` 注入，YAML 中用 `!!js` 引用

实际使用的 MCP 配置（与文档示例同结构）：

```yaml
- insert:
    - id: mcp-sag-guidelines
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: sag-guidelines
        transport: streamable-http
        url: http://127.0.0.1:24685/mcp
        headers:
          Authorization: !!js '`Bearer ${process.env.SAG_GUIDELINES_KEY}`'
        toolCallTimeoutMs: 60000
```

- 另外两个条目 `mcp-sag-patient`、`mcp-sag-habits` 结构相同，分别指向 24683 / 24684。
- DSH 暴露给模型的工具名形如 `mcp__<serverName>__<tool>`：`mcp__sag-guidelines__search`、`mcp__sag-habits__search`、`mcp__sag-patient__folders` 等。
- `--dump-config` 已确认三个条目被正确组合进 profile 树（含 `serverName`、`transport`、URL）。

## 三、DSH 实测结果

### 3.1 成功调用

- 运行：`node run-headless-mcp-test.mjs`（隔离 `DSH_HOME`，prompt 见 `prompt.txt`）
- 结果：**exit 0，8.185 s，stderr 为空**，session `session-1255d128-65b8-4751-b5fc-74974da2fd1d`

事件流中的关键调用：

| DSH 工具 | 输入 | 工具结果 |
|---|---|---|
| `mcp__sag-guidelines__search` | `query="心力衰竭 利尿 监测"`, `mode="fast"`, `limit=2` | `status=completed`，SAG `elapsed_ms=2`，2 条 |
| `mcp__sag-habits__search` | `query="高血压 分级 危险分层"`, `mode="fast"`, `limit=2` | `status=completed`，SAG `elapsed_ms=2`，2 条 |
| `mcp__sag-patient__folders` | `{}` | `status=completed`，1 个根目录 |

DSH 最终回答（原文）：

```text
guidelines: 2 / 心力衰竭 · 专家共识 · EC-HF-11 · 电解质监测与补充 / 指标明细
habits: 2 / 高血压分级及危险分层规范
patient folders: \\?\D:\medkb\data\patient-sag\kb
```

- 三个 MCP server 在同一个 DSH 实例内共存，工具名按 serverName 隔离，没有冲突。
- 首轮两个 step 的 `usage.totalTokens` 分别为 8,224 / 9,105（含 cacheRead，非累计），说明 MCP 工具 schema 确实进入了上下文，但规模可控。

### 3.2 负面验证：不传 mode（默认 deep）

- 运行：`--prompt prompt-default-deep.txt --out out-deep-default`，session `session-796fd14d-7bdc-470d-9b13-be009a6394e4`
- 事件：

```text
tool_call: mcp__sag-guidelines__search {"query":"心力衰竭 利尿 监测","limit":2}
tool_result: status=error  Error: {"code":"decision_not_configured","message":"请先配置决策模型"}
```

- 说明：DSH 的 MCP 客户端**如实暴露上游错误**；这不是 DSH 故障，而是 SAG 的 `deep` 模式未配置决策模型。使用方需要在提示词/技能规范中固定 `mode: "fast"`，或者给 SAG 配置决策模型后再使用 `deep`。

## 四、结论与生产启用建议

### 4.1 结论

- **DSH 调用 SAG-Wiki MCP 可行**，协议层（Streamable HTTP、Bearer 认证、工具发现、工具调用）已跑通；DSH 侧使用官方 `@deepseek-ai/dsh-mcp-client`，无需额外插件。
- 与现有 CLI 检索脚本相比：MCP 省掉了每次 `pwsh → node search.mjs` 的 150 ms 级进程启动开销，且模型可直接看到工具 schema；代价是工具定义常驻上下文（token），并要处理“默认 deep 不可用”的约束。
- 本次只验证能力，**没有把 MCP 接入当前生产 web profile**；当前 3083 会话仍无 `mcp__sag-*` 工具。

### 4.2 若要在 Web profile 正式启用（待用户确认，本次未执行）

1. 备份：`C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`。
2. 在该 patch 中追加三个 `@deepseek-ai/dsh-mcp-client` 条目（与 §二 相同），`serverName` 建议与本报告一致。
3. 给 DSH 服务进程注入 `SAG_PATIENT_KEY` / `SAG_HABITS_KEY` / `SAG_GUIDELINES_KEY` 三个环境变量（不要把 Key 直接写进 YAML）。
4. 重载/重启 3083；在新会话确认工具列表出现 `mcp__sag-*`，再按 §三 的 prompt 做一次回归。
5. 在项目 AGENTS.md / skill / prompt 中写明：`mcp__sag-*__search` **必须传 `mode: "fast"`**；患者检索用 `query` + `paths`（按病例目录）限定范围。
6. 注意：`search` 的 `paths` 需传服务器侧绝对路径（如 `D:\medkb\data\patient-sag\kb\C1`），且要在该 Key 的允许目录内。

### 4.3 安全/合规

- 报告与日志未包含 API Key；Key 只通过进程环境变量传递。
- 患者库本轮只用 `folders`，未把患者片段送入云端模型；需要真实患者检索时，沿用已脱敏数据，并按病例用 `paths` 控制范围。
- 当前测试实例（`D:\medkb\data\dsh-home-sag-mcp-test`）可保留作为复现环境，也可在确认后删除；生产 profile 未被修改。

## 五、复现入口

- 隔离 DSH_HOME：`D:\medkb\data\dsh-home-sag-mcp-test`
- MCP overlay：`D:\medkb\data\dsh-home-sag-mcp-test\sag-mcp.cordis.yml`
- 测试脚本：`D:\medkb\data\dsh-home-sag-mcp-test\run-headless-mcp-test.mjs`
- 成功用例：`prompt.txt` → `out-headless.jsonl`、`out-headless.meta.json`（session `session-1255d128-65b8-4751-b5fc-74974da2fd1d`）
- 负面用例：`prompt-default-deep.txt` → `out-deep-default.jsonl`（session `session-796fd14d-7bdc-470d-9b13-be009a6394e4`）
- 会话落盘：`D:\medkb\data\dsh-home-sag-mcp-test\sessions\...`
- 生产 profile（未改动）：`C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`
