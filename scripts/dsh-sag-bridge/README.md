# DSH + SAG-Wiki 无头桥接服务

给 MedAI 后台“全局 AI 生成方式 = 使用 wiki+DSH 方式”提供执行的测试环境桥接：
Java 主控先由 `PromptCompositionService` 组装业务 Prompt（模板、检索模式、历史、证据包引用/内容、输出契约），
本服务的 **PromptAdapter** 再注入 DSH 特有的工具边界、SAG 检索预算与技能要求。
本服务为每次请求创建隔离的 `DSH_HOME`，运行测试环境 DSH headless，解析会话日志校验 SAG 工具约束后，
只返回最终正文与内部审计元数据。分册 03 另提供 Web worker 路径（`BRIDGE_EXECUTION_MODE=web`）：
在常驻 DSH Web 实例上每任务新建 session 执行，两个路径由开关互斥，见下文。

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
`GET /health` 免鉴权，只返回队列、支持模板与 `executionMode`/`cliEnabled`。

## Web worker 路径（分册 03 T0）

`BRIDGE_EXECUTION_MODE` 二选一，禁止旧 CLI 与新 worker 同时消费：

| 值 | 行为 |
|---|---|
| `cli`（缺省） | `/generate` 可用；`worker.mjs` 拒绝启动 |
| `web` | `/generate` 返回 409（CLI 停用）；`worker.mjs` 启动并领取 Java 任务 |

worker 运行链路：`Java /api/dsh-worker/tasks/claim`（只在空闲 active 槽位领取）
→ `/{taskId}/input`（模板正文/证据包/检索模式）
→ 常驻 DSH Web `session/create`（不传 sessionId）→ `session/follow` → `session/prompt`
→ 等待 `turn/end` → `session/page` 优先做审计（失败回退 follow）→
`/{taskId}/complete` 或 `/{taskId}/fail`；超时/中止调用 `session/cancel`。
每个活跃实例任一时刻最多 1 个业务 session；standby 不领取任务。

Java 侧新增 `POST /api/dsh-worker/tasks/{taskId}/input`（worker 只读取自己持有租约的任务），
且完成回传由 Java 侧再次执行诊断质量护栏与审计分离后才写入 `PROMPTRESULT`。
worker 领取时可带 `supportedTaskKinds`，分册 03 worker 默认只领取 `diagnosis/treatment/record`。

### worker 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `BRIDGE_EXECUTION_MODE` | `cli` | `web` 才启动 worker 并停用 `/generate` |
| `BRIDGE_INSTANCES` | 无（web 必填） | JSON 数组：`id/role(active\|standby)/pairId/url/home`；每对恰 1 active + 1 standby，A/B 不共享 home |
| `BRIDGE_JAVA_BASE_URL` | 无（web 必填） | Java 主控地址（如 `http://127.0.0.1:8081`） |
| `DSH_WORKER_API_KEY` | 无（web 必填） | 与主后端 `dsh.worker.api-key` 一致；请求头 `X-DSH-Worker-Key` |
| `BRIDGE_WORKER_ID` | `dsh-worker-<hostname>` | worker 唯一标识 |
| `BRIDGE_WORKER_LEASE_SECONDS` | `120` | 领取租约秒数；worker 自动心跳 |
| `BRIDGE_WORKER_HEARTBEAT_MS` | 租约 1/3 | 心跳间隔；续租失败中止当前 session 且不重复写终态 |
| `BRIDGE_WORKER_TIMEOUT_SECONDS` | `900` | 单任务等待 `turn/end` 上限（超时调用 cancel） |
| `BRIDGE_WORKER_POLL_MS` | `1000` | 空闲轮询间隔 |
| `BRIDGE_WORKER_TASK_KINDS` | `diagnosis,treatment,record` | 领取任务类型过滤，避免抢占分册 05 的 QA |
| `BRIDGE_RUN_ROOT` | 临时目录 | 每任务临时工作区根；任务结束删除工作区 |
| `SAG_WIKI_ROOT` / `SAG_PATIENT_KB_REL` | 见上 | 患者资料根，用于只读检索范围 |

示例：

```json
[
  {"id":"a1","role":"active","pairId":"p1","url":"http://127.0.0.1:3121/?token=…","home":"/srv/dsh-platform/users/u1/dsh-home"},
  {"id":"b1","role":"standby","pairId":"p1","url":"http://127.0.0.1:3122/?token=…","home":"/srv/dsh-platform/users/u2/dsh-home"}
]
```

> 示例中的 `url` 是带 bootstrap token 的地址，只写进环境文件，不进入仓库/日志。
> 真实部署时 Java 侧需同步切换 `ai.direct-task.executor-mode=NODE_WORKER`。

### SessionHandoff 原语

`session-handoff.mjs` 供分册 06 切换编排调用：`handoffSession()` 在 A 静默后把指定/最近
session 目录复制到 B 的独立 `DSH_HOME`，B 通过 `list/follow/selectModel` 恢复，返回
`authoritative: 'target'`；源不存在、未静默、复制/发现/读取/恢复失败均返回 `ok:false` 失败标记。
本模块不做 N+N 切换策略、不共享 A/B home；DSH 没有 `session/delete`，因此不调用未验证的归档/删除 API。

### 热备切换（分册 06）

切换编排只调用 03 的 `SessionHandoff` 原语，不重复实现复制/恢复：

| 模块 | 职责 |
|---|---|
| `hot-standby-switch.mjs` | 计划/故障切换编排：drain → 等待 turn/静默 → handoff → 原子换角 → 停旧 A → 可选补新 C；失败回退与告警 |
| `health-monitor.mjs` | 周期健康检查（`session/list`，不创建业务 session）、连续失败/成功阈值、自动故障切换重试 |
| `capacity-guard.mjs` | worker 内存、磁盘剩余、可选实例内存的容量守卫 |
| `history-access.mjs` | 跨 A/B 两个 home 的 session 历史合并与权威副本标记（只读元数据） |
| `dsh-process-manager.mjs` | DSH Web 进程启动/停止/实例内存采样（角色管理与进程启动分离） |

| 能力 | 说明 |
|---|---|
| 计划切换 | 先检查 B 健康；drain A（不再领取新任务）→ 等待当前 turn 完成 → A 静默后调用 `handoffSession` → B 恢复并成为权威副本 → 原子换角 → 停止 A（由 `processes` 适配器）→ 补新空热备 C |
| 故障切换 | 不等待 A 的在途任务；**只有确认 A 进程已停止时才复制旧 session**，进程仍在运行或状态未知时不复制，B 以新 session 接管，旧 session 保留；B 健康检查失败时保留 A active、不停止 A |
| 角色路由 | worker 只向 active、未 drain 且所在 pair 未在切换的实例领取；换角完成并提交状态后才开放新 active 的领取 |
| 启动参数 | `DshProcessManager` 只改变端口与独立 `DSH_HOME`，profile/patch 与其它实例一致 |

启用切换（worker 环境变量）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `BRIDGE_SWITCH_ENABLED` | 关 | `1` 时装配切换控制器、健康监控、容量守卫；需同时配置下面两项 |
| `DSH_HANDOFF_PROVIDER` / `DSH_HANDOFF_MODEL` | 无 | B 恢复旧 session 时 `session/selectModel` 使用；启用切换时必填 |
| `BRIDGE_SWITCH_TASK_THRESHOLD` | `0` | 连续完成任务数达到阈值触发计划切换；`0` 关闭（T3） |
| `BRIDGE_SWITCH_REFILL_RETRY_MS` | `30000` | 补新 C 失败后由 worker loop 周期重试的基准间隔（指数退避） |
| `BRIDGE_SWITCH_QUIET_MS` | `300` | A 静默窗口；handoff 发现仍在写则等待重试 |
| `BRIDGE_SWITCH_QUIET_TIMEOUT_MS` | `15000` | 等待 A 静默的上限，超时回退新 session |
| `BRIDGE_SWITCH_DRAIN_TIMEOUT_MS` | `60000` | 等待 A 当前 turn 完成的上限，超时保留 A active |
| `BRIDGE_HEALTH_INTERVAL_MS` / `BRIDGE_HEALTH_TIMEOUT_MS` | `10000` / `3000` | 健康探测间隔与单次超时 |
| `BRIDGE_HEALTH_FAILURE_THRESHOLD` / `BRIDGE_HEALTH_SUCCESS_THRESHOLD` | `2` / `1` | 连续失败判 unhealthy、连续成功判恢复 |
| `BRIDGE_FAILOVER_ATTEMPTS` / `BRIDGE_FAILOVER_RETRY_DELAY_MS` | `3` / `500` | 健康触发的故障切换重试次数与退避 |
| `BRIDGE_CAPACITY_INTERVAL_MS` / `BRIDGE_CAPACITY_PRESSURE_COOLDOWN_MS` | `30000` / `60000` | 容量采样间隔与压力回调冷却 |
| `BRIDGE_CAPACITY_WORKER_MEMORY_BYTES` / `BRIDGE_CAPACITY_DISK_FREE_BYTES` | `2 GiB` / `2 GiB` | worker 内存与磁盘剩余阈值；`0` 关闭该项 |
| `BRIDGE_CAPACITY_INSTANCE_MEMORY_BYTES` | 关 | 按实例内存阈值；需注入实例内存采样才生效 |

> **进程生命周期边界**：worker 环境装配只负责切换编排与健康/容量监控，不拥有 DSH 进程生命周期。
> 停止旧 A、补新 C 由部署编排注入的 `processes`/`createStandby` 完成；测试服 systemd 路径通过
> `BRIDGE_LIFECYCLE=systemd` 注入 `systemd-lifecycle.mjs`（开发/隔离验证可用 `dsh-process-manager.mjs`）。
> 未注入进程控制时，旧 A 换角后保留为 standby（不再领取任务），不会出现两个 active；
> 故障切换/计划切换的完整停旧与补位由 `scripts/dsh-verify/verify-hot-standby-switch.mjs` 演示。
> 生产启用前仍需完成真实 systemd 启停/切换验收与权限模型确认。

测试：

```bash
node --test scripts/dsh-sag-bridge/test/*.test.mjs
node scripts/dsh-verify/verify-hot-standby-switch.mjs
DSH_HOT_STANDBY_INTEGRATION=1 node --test scripts/dsh-sag-bridge/test/hot-standby-dsh.integration.test.mjs
```

> 真实集成需要本机 DSH 编译入口（默认 0.2.1-rc.2），使用临时 `DSH_HOME`/端口，不碰 3081/3083；
> PowerShell 下设置环境变量用 `$env:DSH_HOT_STANDBY_INTEGRATION='1'`。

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

- CLI 路径：每次任务独立 `DSH_HOME` 与工作区，结束后（含失败）删除，不保留 DSH 会话原文。
- Web worker 路径：每任务新建 session 并使用独立临时工作区，任务结束删除工作区；session 日志保留在
  实例 `DSH_HOME` 供审计/回放（DSH 无 `session/delete`，本实现不调用未验证的归档/删除 API）。
- 不记录请求体、患者 ID、模板正文、模型正文或 DSH stdout/stderr；只记录任务类型、请求 ID、耗时、结果。
- worker 不访问业务数据库；领取、输入、心跳、完成、失败、取消全部经 Java 接口。
- 会话审计在删除前运行：技能已加载、仅允许 skill + 指定 SAG 库、`mode=fast`、
  患者检索 paths 限定到本次患者根目录、检索次数不超预算。
- `BRIDGE_TOKEN` 只放在测试服 `/etc/medai/dsh-sag-bridge.env`，不进入仓库；主后端通过只读配置读取同名 token。

## 测试

```bash
node --test scripts/dsh-sag-bridge/test/*.test.mjs
node scripts/dsh-sag-bridge/verify-template-migration.mjs

# 真实 DSH Web 集成（需本机 NInfer + NINFER_GATEWAY_KEY；隔离临时 home/端口，不碰 3083）
node scripts/dsh-verify/verify-web-session-runtime.mjs
```

## 部署（测试服务器）

参考 [medai-dsh-sag-bridge.service](medai-dsh-sag-bridge.service) 与主仓库部署清单/实施记录；
本服务属于 2026-12-19 测试环境验证，**当前仓库改动尚未部署到远程 bridge**，需按部署清单执行并回读验证。

## P0-1 systemd 实例生命周期（06）

`BRIDGE_LIFECYCLE=systemd` 时，worker 通过 `systemd-lifecycle.mjs` 管理
`medai-dsh-web@<id>.service` 模板单元；初始实例从 `BRIDGE_SYSTEMD_INSTANCES` JSON
或已有状态文件加载，切换时由适配器停止旧 active、补新 standby。模式与实例角色只写
`lifecycle-state.json`，bootstrap token 只写 runtime 状态文件（0600），不进入状态文件或日志。

部署文件：

- `medai-dsh-web@.service` → `/etc/systemd/system/`（模板单元，不要 enable，由 worker 启停）
- `medai-dsh-worker-systemd.service` → `/etc/systemd/system/`（**不要设置 `NoNewPrivileges=true`**）
- `medai-dsh-control` → `/usr/local/libexec/medai-dsh-control`（**root:root，0755**；sudoers 只放行这个固定 helper，helper 自己校验动作与单元名）
- `medai-dsh-instance.sudoers` → `/etc/sudoers.d/medai-dsh-instance`（`chmod 440`，用 `visudo -c` 检查）
- `medai-dsh-runtime.conf` → `/etc/tmpfiles.d/medai-dsh.conf`，执行 `systemd-tmpfiles --create`
- `systemd-dsh-instance.mjs` 与 `systemd-lifecycle.mjs` 随 `dsh-sag-bridge` 部署到 `/opt/medai/dsh-sag-bridge/`
- `/etc/medai/dsh-instance.env`：DSH 实例共享环境（SAG key、模型网关客户端变量）；不要把密钥值写入仓库
- 每个实例的模板 home 放在 `BRIDGE_SYSTEMD_TEMPLATE_HOME`，至少包含 `settings.yaml` 与
  `skills/sag-wiki-retrieval/`
- 执行 `systemctl daemon-reload`；检查 `/srv/dsh-sag`（worker 可写）、`/run/medai-dsh`（由 tmpfiles 创建）、
  `/usr/local/libexec/medai-dsh-control` 属主与权限，以及 unit 中 `/run/medai-dsh`/`medai-dsh-web` 与实际配置一致

worker 环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `BRIDGE_LIFECYCLE` | 空 | 设为 `systemd` 启用本适配器 |
| `BRIDGE_SYSTEMD_INSTANCES` | 空 | 首次启动的 JSON 实例数组；仅在状态文件不存在时使用 |
| `BRIDGE_SYSTEMD_STATE_FILE` | `/srv/dsh-sag/state/lifecycle-state.json` | 角色/实例元数据（不含 token）；存在时优先于初始配置 |
| `BRIDGE_SYSTEMD_INSTANCE_ROOT` | `/srv/dsh-sag/instances` | 新实例 home 根 |
| `BRIDGE_SYSTEMD_TEMPLATE_HOME` | 空 | 新实例/skill/settings 模板 home |
| `BRIDGE_SYSTEMD_PROFILE_PATCH` | 空 | DSH SAG/网关 profile overlay |
| `BRIDGE_SYSTEMD_DSH_BIN` | `/usr/local/bin/dsh` | DSH CLI |
| `BRIDGE_SYSTEMD_PROFILE` | `web` | DSH profile |
| `BRIDGE_SYSTEMD_DSH_HOST` | `127.0.0.1` | DSH Web 绑定地址 |
| `BRIDGE_SYSTEMD_PORT_START` / `_PORT_END` | `3131` / `3199` | 新实例端口范围 |
| `BRIDGE_SYSTEMD_START_TIMEOUT_MS` / `_POLL_MS` | `60000` / `200` | 启动等待超时与轮询 |

固定项：unit 前缀固定 `medai-dsh-web`、runtime 目录固定 `/run/medai-dsh`、systemctl 只经 root helper；
这些与 unit/tmpfiles/sudoers 强耦合，不能只改 worker 环境变量，改动时必须同步部署文件。

初始实例示例（首次启动）：

```json
[
  { "id": "a1", "role": "active", "pairId": "p1", "port": 3131, "home": "/srv/dsh-sag/instances/a1" },
  { "id": "b1", "role": "standby", "pairId": "p1", "port": 3132, "home": "/srv/dsh-sag/instances/b1" }
]
```

启动顺序：安装 root helper、模板单元、共享环境与 sudoers，执行 `systemctl daemon-reload` 和
`systemd-tmpfiles --create`，确认目录属主后再启动 `medai-dsh-worker-systemd.service`；worker 的 `prepare()`
会写 `/run/medai-dsh/<id>.env`、启动 A/B 并读取 runtime bootstrap URL。计划切换成功后 worker 会
停旧 active、以模板 home 创建新 standby（`<pairId>-sN`）并持久化新角色；worker 重启后从
`lifecycle-state.json` 恢复当前角色，不再退回初始 A/B。

`prepare()` 会先对账 `/run/medai-dsh/*.env` 与实例目录：状态外的模板单元会停止、env/runtime 会清理，
对应 home 记录到状态文件 `orphans` 并推进分配游标；被替换的旧 active home 记录到 `retired`。这些 home
默认**保留用于审计**，不自动删除，需按运维保留策略在审计后人工清理；状态文件只记录元数据，不含 token/患者正文。

边界：DSH 模板单元设置 `Restart=no`，避免进程重启后 token 轮换而 worker 缓存 URL 失效；
实例异常由 worker 健康检查/切换接管。DSH 单元的系统级真实启停需在 Linux/测试服验证；
本适配器未实现“DSH 单元自动重启后的在线 URL 刷新”。

实例包装脚本默认**不转发** DSH 子进程的 stdout/stderr，只向 journal 写不含 token/正文的
就绪或退出提示；排查时可给实例环境加 `DSH_INSTANCE_FORWARD_LOGS=1`，此时日志仍会做
token 脱敏，但可能包含 DSH 内部诊断内容，只能作为临时调试开关。

安全边界（P0-1 当前实现）：worker 与 DSH 实例仍以同一 `liuzh2008` 运行。runtime token 与
`lifecycle-state.json` 为 0600，包装脚本不向 DSH 子进程传递 token 目录，日志脱敏，worker unit 不设置
`NoNewPrivileges=true` 而只允许受限 helper；但同一 UID 的 DSH 进程理论上仍可读取这些文件或调用 helper。
方案 §4.1 要求的 root-only 隔离尚未实现（需要独立 DSH UID / root helper 方案）。测试服部署前需要
确认接受该风险，或先完成分离 UID 与 root-only token/state 的扩展实现。测试服部署（2026-12-22）
按用户确认接受该测试环境例外；生产或正式切换前仍需完成分离 UID 与 root-only token/state。

## P0-2 测试服实例模板与 04 模型网关

- 测试服实例 profile：`profiles/cordis.patch-ninfer-gateway.yml`；模板 home 的模型配置：
  `template-home/settings.yaml`。provider 固定为 `local-ninfer`，模型参数为
  `contextWindow=131072`、`maxTokens=65536`，`apiKeyEnv=NINFER_GATEWAY_KEY`。
- profile 通过 SAG MCP 访问测试服 `24683`（患者）、`24684`（习惯）、`24685`（指南），只保留
  `sag-wiki-retrieval` 技能与这三组 SAG 工具，基础文件/命令/子代理工具显式禁用。
- 实例 home 必须预置 `settings.yaml` 与 `skills/sag-wiki-retrieval/`；`BRIDGE_SYSTEMD_TEMPLATE_HOME`
  指向模板 home，`BRIDGE_SYSTEMD_PROFILE_PATCH` 指向上面的 profile。
- 04 网关测试服文件：`scripts/dsh-model-gateway/medai-dsh-model-gateway.service`、测试配置
  `scripts/dsh-model-gateway/config/model-gateway.testserver.json`。服务只监听 `127.0.0.1:3290`，
  上游节点使用测试服可访问的本地 NInfer 地址；`NINFER_GATEWAY_KEY` 只从 root-only
  `/etc/medai/dsh-model-gateway.env` 读取。DSH 实例侧只注入 `gateway-client-placeholder`，不持有上游 key。
- 测试服 DSH 实例的 `/etc/medai/dsh-instance.env` 只放客户端占位 key；SAG key 由
  `/etc/sag-wiki/keys.env` 注入。部署时不要把真实 key 写入实例 home、仓库或日志。
