# DSH + SAG-Wiki 无头桥接服务

给 MedAI 后台“全局 AI 生成方式 = 使用 wiki+DSH 方式”提供执行的测试环境桥接：
Java 主控先由 `PromptCompositionService` 组装业务 Prompt（模板、检索模式、历史、证据包引用/内容、输出契约），
本服务的 **PromptAdapter** 再注入 DSH 特有的工具边界、SAG 检索预算与技能要求。
本服务为每次请求创建隔离的 `DSH_HOME`，运行测试环境 DSH headless，解析会话日志校验 SAG 工具约束后，
只返回最终正文与内部审计元数据。

## 本轮范围（2026-12-21）

- 支持模板：**23 个 DSH 目标**——`诊断分析`、`诊疗计划表` + 21 个病历/摘要模板。
- 排除 `病史语音识别校正`（另行处理，不进入 Java/Node 目标目录）。
- 5 个直连模板与 7 个分析变体继续走默认模型。
- I1 目标需最小任务上下文（≤8000 字符）；I0 不传任务上下文。
- 请求中的患者资料由**证据包**注入完整结果值；DSH 通过 SAG 患者 MCP 做核对/缺口检索，
  按任务指定的 A/B/C 检索预算执行。
- 不支持的模板/任务类型直接失败，不静默回退旧模型。

## 分层边界

| 层 | 位置 | 职责 |
|---|---|---|
| 业务 PromptComposition | Java 主控 `service.ai.prompt` | 模板、证据包引用、检索模式、业务历史、输出契约；不持有模型参数/session/审计附录 |
| DSH PromptAdapter | 本目录 `prompt-adapter.mjs` + `prompt-policies.mjs` | DSH 工具边界、技能加载、检索预算、最终 user prompt 封装；不生成临床结论或审计报告 |
| DSH 运行时 | 隔离 DSH headless | 加载 SAG MCP / skill 并执行 |

## 检索模式

| 模式 | 患者 search | 知识库 search | folders | 说明 |
|---|---|---|---|---|
| A 严格 | 1 | 1（诊断→习惯；诊疗→指南/质控） | 禁止 | 默认不选 |
| B 效率 | 0 或 1 | 1 | 禁止 | **默认** |
| C 低限制 | 1–6 | 1–3 | 允许患者 folders（最多 3 次） | 复杂病例 |

诊断分析始终禁止指南库；诊疗计划始终禁止习惯库；病历只使用患者库。
B 模式允许 0 次患者检索的前提是 **证据包 items 非空**；未提供证据包或证据包为空时，
提示词与审计都要求患者 search 至少 1 次。只有 C 模式允许患者 folders；
habits/guidelines 的 folders 始终禁止。`session-audit.mjs` 同时校验下限与上限。

## 接口

`POST /generate`

Header：`Authorization: Bearer <BRIDGE_TOKEN>`

请求：

```json
{
  "patientId": "…",
  "templateName": "诊断分析",
  "templateContent": "生产 Prompt 模板正文",
  "templateVersion": "v1",
  "taskKind": "diagnosis|treatment|record",
  "docSlug": "admission-record|…|null",
  "taskContext": "I1目标的最小任务上下文；I0为null",
  "retrievalMode": "A|B|C（默认 B）",
  "outputContract": "diagnosis-four-section-v1|template-output",
  "history": ["业务历史摘要（最多8条/8000字符）"],
  "evidencePack": {
    "packId": "EP-…",
    "hash": "sha256",
    "asOf": "2026-03-02T00:00:00Z",
    "dataScope": "diagnosis-baseline",
    "coverage": [{"docType": "检验报告", "itemCount": 1}],
    "currentDiagnoses": ["高血压病"],
    "items": [{
      "docId": "LABRESULTS:lab-1",
      "sourceTable": "LABRESULTS",
      "sourceId": "lab-1",
      "docType": "检验报告",
      "content": "肌酐 100 μmol/L",
      "eventTime": "2026-03-01T10:00:00Z",
      "availableAt": "2026-03-01T11:00:00Z",
      "contentHash": "…"
    }]
  }
}
```

`evidencePack` 可为 null（兼容旧调用）。Adapter 拒绝任何 `availableAt/eventTime > asOf` 的条目。

成功响应（HTTP 200）：

```json
{
  "success": true,
  "content": "DSH 最终正文",
  "route": "sag-wiki/dsh",
  "checks": { "skillLoaded": true, "noDisallowedTools": true },
  "toolCallCounts": { "mcp__sag-patient__search": 3 },
  "audit": { "checks": {}, "sag": {}, "toolCallCounts": {}, "skillNames": [] }
}
```

业务失败也以 HTTP 200 返回 `{"success":false,"error":"…"}`；鉴权/参数错误返回 401/400/404。
`GET /health` 免鉴权，只返回队列与支持模板。

## 诊断输出契约

- 标准四段：诊断列表、数据冲突点、下一步建议、删除建议；
- 诊断正文不输出院内诊断习惯检索说明/审计附录；内部审计元数据（含桥接工具审计、审计附录如存在）独立保存；
- 缺少审计附录不报错；
- Java 侧质量护栏：可疑胆囊结石不得写成确定诊断、左肾未显示不得直接诊断缺如、输入诊断类别不得改写、
  输入诊断必须保留、eGFR 数值必须与证据一致。

## 模板迁移批次

`template-migration-batches.json` 把 23 个目标分为 B1 诊断/诊疗、B2 病历核心、B3 术前/会诊/沟通/多学科。
运行校验：

```bash
node scripts/dsh-sag-bridge/verify-template-migration.mjs
```

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `BRIDGE_TOKEN` | 无（必填） | Bearer token；与主后端 `dsh.sag.bridge.token` 一致 |
| `BRIDGE_HOST` | `127.0.0.1` | 测试服建议绑定 Docker 网关 `172.21.0.1` |
| `BRIDGE_PORT` | `8790` | 监听端口 |
| `BRIDGE_MAX_CONCURRENCY` | `2` | 同时运行的 DSH 无头任务数 |
| `BRIDGE_MAX_EVIDENCE_CHARS` | `120000` | 证据包注入 prompt 的内容字符上限；超限显式失败，不截断 |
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

## 独立证据服务（T3）

`scripts/dsh-evidence-service/` 是只读 SAG 患者 KB 的独立证据服务：
`POST /evidence/packs` 按患者/时点构建不可变证据包，`GET /evidence/packs/:id` 读取；
结果以内容哈希寻址、拒绝 asOf 之后资料。默认不改变桥接的本地构建路径，详见该目录 README。

## 安全与清理

- 每次任务独立 `DSH_HOME` 与工作区，结束（含失败）删除，不保留 DSH 会话原文。
- 不记录请求体、患者 ID、模板正文、模型正文或 DSH stdout/stderr；只记录任务类型、请求 ID、耗时、结果。
- 会话审计在删除前运行：技能已加载、仅允许 skill + 指定 SAG 库、`mode=fast`、
  患者检索 paths 限定到本次患者根目录、检索次数不超预算。
- `BRIDGE_TOKEN` 只放在测试服 `/etc/medai/dsh-sag-bridge.env`，不进入仓库；主后端通过只读配置读取同名 token。

## 测试

```bash
node --test scripts/dsh-sag-bridge/test/*.test.mjs
node scripts/dsh-sag-bridge/verify-template-migration.mjs
```

## 部署（测试服务器）

参考 [medai-dsh-sag-bridge.service](medai-dsh-sag-bridge.service) 与主仓库部署清单/实施记录；
本服务属于 2026-12-19 测试环境验证，**当前仓库改动尚未部署到远程 bridge**，需按部署清单执行并回读验证。
