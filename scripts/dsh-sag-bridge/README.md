# DSH + SAG-Wiki 无头桥接服务

给 MedAI 后台“全局 AI 生成方式 = 使用wiki+DSH方式”提供执行的测试环境桥接：
主后端后台自动执行调度（`PromptExecutionController` 主链路；兼容旧 `PromptService` 链路）把生产 Prompt 模板名、模板正文和患者 ID 发给本服务；
本服务为每次请求创建隔离的 `DSH_HOME`，运行测试环境 DSH headless（SAG MCP +
`sag-wiki-retrieval` 技能），解析会话日志校验 SAG 工具约束后，只返回最终正文。

## 本轮范围

- 支持模板（T0 目标 24 个）：诊断分析、诊疗计划表 + 22 个病历/摘要模板（入院记录、出院证明书、术前小结、术前讨论记录、术前访视记录、现病史、病史语音识别校正、病程记录、请会诊记录、首次病程记录、上级医师查房记录、上级医师查房记录(总结)、转科记录、四级手术术前多学科讨论记录、多学科讨论记录、入院医患沟通记录、出院沟通记录、手术或操作沟通记录、会诊意见、入院记录总结、病情小结、入院记录总结(自动)）。
- 5 个直连模板（入院记录完善、手术记录完善、病历记录完善、语音识别内容完善、诊疗计划生成病程记录）和 7 个分析变体不在本轮；它们继续走默认运行，桥接不接收。
- 目标模板 I1 需最小任务上下文（`taskContext`，≤8000 字符）；I0 不传任务上下文。
- 只服务目标范围后台自动执行 Prompt（主自动执行调度、21 个 MCP 入口、旧 `PromptService` 目标判定）；通用 AI 对话不在本期。
- 不支持模板直接返回失败，不静默回退旧模型。
- 本次按用户确认先使用测试环境 DSH 当前模型（u1 的 `settings.yaml`，当前为
  `medai-llmproxy/deepseek-v4-flash`）；本地 Qwen3.8 切换另行处理。
- 请求中的患者资料不进入初始消息；DSH 通过 SAG 患者 MCP 自行检索，患者根目录
  由桥接服务根据患者 ID 与 `SAG_WIKI_ROOT` 解析。I1 仅传完成任务所需的最小上下文，
  不传完整 `objectiveContent`。

## 接口

`POST /generate`

Header：`Authorization: Bearer <BRIDGE_TOKEN>`

请求：

```json
{
  "patientId": "…",
  "templateName": "诊断分析",
  "templateContent": "生产 Prompt 模板正文",
  "taskKind": "diagnosis|treatment|record",
  "docSlug": "admission-record|discharge-certificate|preop-summary|preop-discussion|preop-visit|present-illness|history-voice-correction|progress-note|consultation-request|first-progress|ward-round|ward-round-summary|transfer-record|mdt-preop|mdt|admission-communication|discharge-communication|procedure-communication|consultation-opinion|admission-summary|condition-summary|admission-summary-auto|null",
  "taskContext": "I1目标的最小任务上下文；I0为null"
}
```

成功响应（HTTP 200）：

```json
{
  "success": true,
  "content": "DSH 最终正文",
  "route": "sag-wiki/dsh",
  "checks": { "skillLoaded": true, "noDisallowedTools": true },
  "toolCallCounts": { "mcp__sag-patient__search": 3 }
}
```

业务失败也以 HTTP 200 返回 `{"success":false,"error":"…"}`，便于主后端保留具体失败原因；
鉴权/参数错误返回 401/400/404。`GET /health` 免鉴权，只返回队列与支持模板。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `BRIDGE_TOKEN` | 无（必填） | Bearer token；与主后端 `dsh.sag.bridge.token` 一致 |
| `BRIDGE_HOST` | `127.0.0.1` | 测试服建议绑定 Docker 网关 `172.21.0.1` |
| `BRIDGE_PORT` | `8790` | 监听端口 |
| `BRIDGE_MAX_CONCURRENCY` | `2` | 同时运行的 DSH 无头任务数 |
| `BRIDGE_TIMEOUT_SECONDS` | `900` | 单次 DSH 执行超时 |
| `SAG_WIKI_ROOT` | `/srv/sag-wiki` | 测试服 SAG 数据根 |
| `SAG_PATIENT_KB_REL` | `instances/patient/kb` | 患者 KB 相对路径 |
| `DSH_SETTINGS_FILE` | `/srv/dsh-platform/users/u1/dsh-home/settings.yaml` | 复制到隔离 DSH_HOME 的模型配置 |
| `DSH_PROFILE_PATCH` | `/srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml` | 提供 SAG MCP 的 profile patch |
| `DSH_SKILL_SOURCE` | `/srv/dsh-platform/users/u1/workspace/.dsh/skills/sag-wiki-retrieval` | 每任务复制到工作区 |
| `DSH_LLM_PROXY_TOKENS` | `/srv/dsh-platform/gateway/.llmproxy-tokens` | u1 的 M3 token（不打印） |
| `DSH_LLM_PROXY_USER` | `u1` | 取 token 的用户前缀 |
| `SAG_KEYS_ENV` | `/etc/sag-wiki/keys.env` | 三个 SAG MCP key（注入子进程 env） |
| `DSH_BIN` | `dsh` | DSH CLI |
| `BRIDGE_RUN_ROOT` | `/home/liuzh2008/dsh-sag-bridge-runs` | 临时 DSH_HOME/工作区根；权限 700，结束删除 |

## 安全与清理

- 每次任务独立 `DSH_HOME` 与工作区，结束（含失败）删除，不保留 DSH 会话原文。
- 不记录请求体、患者 ID、模板正文、模型正文或 DSH stdout/stderr；只记录任务类型、请求 ID、耗时、结果。
- 会话审计在删除前运行：技能已加载、仅允许 skill + 指定 SAG 库、`mode=fast`、患者检索 paths 限定到本次患者根目录。
- `BRIDGE_TOKEN` 只放在测试服 `/etc/medai/dsh-sag-bridge.env`，不进入仓库；主后端通过只读配置读取同名 token。

## 测试

```bash
node --test scripts/dsh-sag-bridge/test/prompt-builder.test.mjs
```

测试服务器上额外的端到端探测（需要 DSH/SAG 在线、有合法患者 ID 与 token）由部署验收执行，不把患者 ID 写入仓库。

## 部署（测试服务器）

参考 [medai-dsh-sag-bridge.service](medai-dsh-sag-bridge.service) 与主仓库部署清单/实施记录；本服务属于 2026-12-19 测试环境验证，不自动进入生产。
