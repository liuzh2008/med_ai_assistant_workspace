# DSH 个人记忆 SAG-Wiki 与定时整理建设方案

- 日期：2026-12-20
- 修订：2026-12-21（grill-with-docs 审核修复后同步混合架构）
- 版本：v0.8（按混合架构修订：服务端路径、调度归属、隐私边界、待确认项；记忆分层设计沿用 v0.6，架构指针沿用 v0.7）
- 文档同步：本文件同时保存在 MedAiAssistant 仓库 `doc/整体方案/` 与 `D:\DSH-Personal-Memory-SAG-Wiki\doc\`；当前两份内容一致，后续修改必须同步另一处。
- 状态：方案稿，**部分实施**（2026-12-20 已在测试服建 personal SAG 并导入 session-71bab；2026-12-21 审核修复文档；其余未实施）
- 目标：本机 DSH Web（3083，日常项目） + 测试服务器 100.66.1.4（个人记忆主服务/新建独立个人 DSH 实例）
- **服务器部署架构（2026-12-20 确认，2026-12-21 同步修订）**：混合架构；本机 3083 保留、每小时推送会话到测试服并通过 SSH 隧道检索记忆；测试服做个人 SAG/KB/整理主服务；本机 NInfer 保持不变。详见 [DSH个人记忆SAG-混合服务器架构-20261220.md](DSH个人记忆SAG-混合服务器架构-20261220.md)。**本文档已按混合架构同步**：个人 KB 的权威路径为 `/srv/personal-sag/kb`，本机 3083 只做客户端/会话源；原单机部署步骤已移除，正式部署步骤以架构文档为准。
- 用户要求（2026-12-20）：
  1. **单独为个人建立的 SAG**，可扩展，包含开发相关、个人相关等内容；
  2. Wiki 需要**跨工作区检索**；
  3. **定时自动整理为关键记忆文档**，以解决内容冲突；
  4. 纳入的内容还包括**对话的原始内容**，不是只保留整理后的结果；
  5. 形成分层记忆：**原始数据（当前仅 DSH 会话）→ 关键记忆 → 工作流程、改进点**；
  6. 最终目的：**让 DSH 能力越来越强、越来越懂我**。
- 补充确认（2026-12-20）：
  - 整理器**模型调用做成可配置参数**，后续按情况更换；**默认模型已确定为本地 NInfer + Qwen4**（`local-ninfer` / `qwen4-35b-a3b`）；
  - 整理**每日 02:30**；
  - 冲突**由 DSH 分析并自动判断**，不默认等待人工确认；
  - 原始对话保留**全部事件**（含系统提示、推理、工具调用与结果）；
  - **回填全部历史会话**；
  - 第一阶段**不做敏感内容过滤/脱敏**，后续由用户测试本地模型能力后再决定；
  - **本期原始数据范围只纳入 DSH 会话，个人上传资料/attachments 暂不纳入**（其设计保留在后续扩展）；
  - **工作流程与改进点的提炼每周一次**（已确认）；
  - **raw 导出每小时一次**（已确认）；
  - **改进点应用走审批**（已确认）。
- 结论：可行。建议新建独立的 `sag-personal` 实例和独立个人知识库，**不混入患者/指南/习惯三库**；按三层实现：`raw`（本期仅 DSH 会话）→ `key`（关键记忆，`cards` 为其中间证据）→ `workflows/improvements`（工作流程与改进点），再通过改进闭环反哺 DSH；个人 SAG 主服务在测试服，本机 3083 经隧道和远程 MCP 检索，测试服新建 personal DSH 经 SSO 检索；定时整理在测试服用 systemd timer/cron 调用 **DSH headless** 分析，默认本机 NInfer + Qwen4，模型参数可配置；先隔离验证、备份，再接入 3083。

## 0. 决策摘要

1. 这是**个人专属记忆库**：只服务当前用户，不与其他用户、医疗患者库或院内知识库共享；主存储位于测试服 100.66.1.4 的独立 personal 实例。
2. 内容可扩展：开发、个人、协作等只是首批 domain；新增 domain 不改 SAG 实例、端口或 MCP 配置。
3. 对外分**三层记忆**：
   - **L1 原始数据 `raw/`**：本期只纳入 DSH 会话原文（全部事件、全部历史），只读、不摘要；个人上传资料/附件暂不纳入，保留后续扩展；
   - **L2 关键记忆 `key/`**：整理后的当前关键记忆与用户画像/偏好；`cards/` 是会话写的候选经验卡，是生成 L2 的中间证据，不作为单独一层；
   - **L3 工作流程 `workflows/` 与改进点 `improvements/`**：由关键记忆进一步提炼的「怎么做」和「DSH 该改什么」，并形成反哺闭环。
4. 写入约束：普通会话只写 `cards`；`raw/` 由导出器自动生成、只读；`key/`、`workflows/`、`improvements/` 由整理器写，防止多个会话直接改写关键文档制造新的冲突。测试服 KB 当前无 Git 版本化，待定备份/回滚策略。
5. 检索约束：默认搜 `kb/key`；需要流程时搜 `kb/workflows`，需要改进建议时搜 `kb/improvements`；证据再搜 `kb/cards`、`kb/raw`；`search` 必须 `mode: "fast"`。**服务端 KB 根为 `/srv/personal-sag/kb`；本机 3083 经隧道传的 `paths` 必须使用服务端绝对路径，不能传本地 Windows 路径。**
6. 冲突处理：由 DSH 定时分析并自动判断；判断依据（验证状态、时效、适用范围、证据强度、项目权威、原始对话）写入裁决记录；旧卡片/原始对话保留，不删除。
7. 跨工作区：KB 放在所有工作区之外（测试服 `/srv/personal-sag/kb`）；本机 3083 通过远程 MCP，测试服个人 DSH 通过本地回环 MCP；项目专属事实仍写回项目 `记忆库/`。
8. 定时整理：**测试服**用 systemd timer/cron 每日 02:30 调用 **DSH headless** 执行整理 skill；本机 Windows 任务计划程序只负责每小时推送和隧道/健康检查；不依赖 3083 常驻。**整理器默认使用本地 NInfer + Qwen4**（provider `local-ninfer`、model `qwen4-35b-a3b`，测试服经 NInfer 网关访问），模型参数可配置、后续可更换。
9. 隐私边界：个人 SAG 位于测试服共享测试平台，且整理依赖本机 NInfer；3083 会话若使用云端模型，检索内容仍进入该会话/模型上下文。是否出机由当次模型决定，不能因为 SAG 在本机就默认“不出机”。
10. 原始数据按用户要求**全量入库、全部事件、暂不过滤敏感内容**；本期只处理 DSH 会话，上传资料后续再扩展；raw 不提交 Git、**当前权威副本在测试服**、不对外共享；模型选择与隔离方式待用户后续测试本地模型后再定。
11. 本方案第一阶段**不做**「自动总结所有会话」：raw 是原样归档，整理器只针对需要沉淀为关键记忆/流程/改进点的内容进行分析；不会把每条会话默认注入上下文。
12. **改进点反哺**：`workflows/improvements` 自动生成（L3 提炼每周一次）；个人记忆/流程文档可由整理器更新，但修改 DSH 的 `AGENTS.md`、skills、profile、插件或代码**已确认必须逐项审批**，并按现有测试/备份/回滚规则执行，避免 DSH 静默改坏自己。

## 1. 问题与目标

### 1.1 现状问题

- DSH 会话默认隔离：会话内的对话、工具调用、踩坑记录不会自动带入下一个会话。
- 仅靠项目 `记忆库/` 的作用域是单个工作区，跨工作区（MedAiAssistant、DSH-Workspace、AiMedTeach 等）无法统一检索。
- 会话原文散落在 `DSH_HOME/sessions` 的 zstd JSONL 中，没有统一检索入口；需要原文时只能翻本地日志。
- 如果让每个会话直接往同一个「记忆文件」追加，时间一长会出现重复、过期、互相矛盾的条目，且无法判断哪条有效。
- 没有把关键记忆继续提炼为可复用工作流程，也没有系统化收集「DSH 该改什么」的改进点，能力提升依赖临时讨论。

### 1.2 目标

- 建立**个人唯一的持久记忆库**，可由本机 3083 和测试服新增个人 DSH 实例跨工作区检索。
- 内容范围可扩展：开发、个人事务、学习、协作偏好等；支持未来新增 domain。
- 原始数据可检索：全部事件、全部历史会话原文，支持按工作区/会话定位；个人上传资料作为后续扩展（不在本期）。
- 保留证据链：每条关键记忆都能追溯到原始对话、经验卡、日期、来源会话/文档和验证状态。
- 通过定时整理，长期保持一份**少重复、少矛盾、可复核的关键记忆文档集**；冲突由 DSH 自动裁决并记录理由。
- 关键记忆再整理为**可复用工作流程**和**可执行的 DSH 改进点**，并形成反馈闭环。
- 越来越懂用户：维护长期用户画像/偏好，把稳定的个人特点纳入检索、流程和改进。
- 控制成本：默认只检索关键记忆/流程；经验卡和原始对话在需要证据时再检索。

### 1.3 非目标（第一阶段不做）

- 不替代项目 `记忆库/`、代码、文档等事实来源的权威性；这些仍是当前事实的依据。
- 不改动或复用现有医疗 SAG 三库（患者 `24683` / 习惯 `24684` / 指南 `24685`，以及开发机 `24783–24785`）。
- 个人库不接收系统性的患者资料、院内诊断习惯、指南/共识/质控等医疗内容；但按用户要求，raw 全量会话可能偶然包含患者资料/密钥，第一阶段暂不过滤（见 3.11 的风险说明）。
- 不自动删除原始对话/卡片/证据；不静默丢弃冲突内容。
- 不做公网共享、跨用户共享；允许本机与测试服内网之间的 SSH/SSO 访问（本架构范围）。
- 不接诊断批次的 8 工具精简 profile。
- 第一阶段不做会话结束自动总结/自动召回的 DSH 插件；原始对话归档不等于对每条会话自动整理关键记忆。
- 不自动修改 DSH 的 `AGENTS.md`、skills、profile、插件或代码；改进点只生成提案，系统级修改需批准并走测试/备份/回滚。
- 不把「改进点」当作已生效事实引用；其状态必须明确（proposed/approved/applied/verified/rejected）。
- 本期不纳入个人上传资料/attachments（包括 `attachments/v1/files`、`file-objects`、`objects`）；后续按扩展章节再接入。

## 2. 现状核实（2026-12-21）

| 项 | 实测事实 |
|---|---|
| DSH 3083 | 从 `deepseek-harness-dev` 以 `tsx` 源启动，端口 `3083`；DSH 源码版本 `0.2.1-rc.2` |
| DSH_HOME | `C:\Users\Administrator\.dsh-dev` |
| web profile | `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`；当前只有 `mcp-deveco`，**没有** `mcp__sag-*` |
| profile 依赖 | `@deepseek-ai/dsh-mcp-client: 0.2.1-rc.2`；`dsh.profile.patchReload: live` |
| 3081 | 是 `remote-proxy.js` 反向代理到 `127.0.0.1:3083`，**不是 DSH 监听**；不可动 |
| DSH 会话存储 | `C:\Users\Administrator\.dsh-dev\sessions\<编码后的工作区>\<session-id>\session.v3.jsonl.zstd` 或 `session.v4.jsonl.zstd`；2026-12-21 实测共 **1457** 个会话文件、约 **1151.1 MB**（压缩），其中 v3 926 个、v4 531 个；会话 header 含 `id`、`cwd`、`createdAt`、`delegationDepth`、`agentPreset`；事件含 `user/message`、`assistant/message`、`system/message`、`tool/call`、`tool/result`、`assistant/attempt`、`session/title` 等 |
| 个人上传资料（后续扩展，本期不纳入） | `C:\Users\Administrator\.dsh-dev\attachments\v1\files`：118 个原始命名文件、约 **1878.9 MB**（PDF 38、DOCX 29、XLSX 19、DOC 10、PPTX 8 等）；`file-objects` 为 118 个/同体积的重复对象；`objects` 为 5552 个 JPG/PNG/WAV（1260.4 MB，附件/会话对象存储）；附件库合计约 5 GB；本期不处理 |
| SAG 版本 | `sag 0.3.11`（本机和测试服）；本机 CLI 位于 `C:\Users\Administrator\AppData\Roaming\npm\node_modules\@zleap-ai\sag\...` |
| 现有 SAG 端口 | `24683` / `24684` / `24685`（医疗三库）、`24783` / `24784` / `24785`（`D:\medai-dev` 医疗副本），另有临时 `24690`；**测试服 personal SAG 24686 已启用** |
| personal SAG（测试服） | 2026-12-20 已创建 `sag-wiki-personal.service`（enabled/active），API `127.0.0.1:24686`，根 `/srv/personal-sag`，Key scope `/srv/personal-sag/kb`；已导入 session-71bab（24534 事件、29 分片、KB 31 文件）；MCP 地址 `http://127.0.0.1:24686/mcp` |
| 测试服 DSH | `0.1.2-rc.1`；静态检查确认有 `headless` profile，内置 MCP 客户端支持 `streamable-http`/`headers`/`toolCallTimeoutMs`；个人实例与整理器运行验证尚未做 |
| 本机 3083 接入状态 | 隧道计划使用本机 `24786` 作为 SSH 本地端口（当前空闲）；profile 尚未增加 SAG MCP，`.env` 仍不存在；3083 重启链仍需先修复 |
| SAG 写入方式 | 写 Markdown 文件 + 文件监听自动索引；手动兜底 `sag add <kb>`（需设置 `SAG_DATA_DIR`）；MCP 只有 `search` / `folders`，没有写工具 |
| SAG 检索 | 每实例 `search` 必须显式 `mode: "fast"`（当前实例未配置 deep 决策模型）；可传 `paths` 限定目录 |
| SAG 0.3.11 已知缺陷 | 非 ASCII 路径的**删除**监听可能失效，删除后仍可检索；历史结论：路径段统一 ASCII slug，中文标题放正文/frontmatter |
| 全局 `.env` 能力 | DSH 启动时按「继承环境 > 调用目录 `.env` > Harness home `.env`」加载；`C:\Users\Administrator\.dsh-dev\.env` 当前不存在；`SAG_PERSONAL_KEY` 不是 `DSH_`/bootstrap 前缀，可由 home `.env` 提供（源码：`packages/boot/app-boot/src/index.ts` 的 `loadLayeredEnv`） |
| 3083 重启链 | `restart-dsh-dev.ps1` 与 `watchdog-launch-dev.cmd` 仍引用 `start-dsh-dev.cmd`，但该脚本在 DSH_HOME 根与 checkout 根均不存在；仅在 `C:\Users\Administrator\.dsh-dev\backup-port-switch-20260911-104454\` 有旧副本（端口还是 3081）。当前 3083 由 tsx 源直接运行，父进程已不在。**接入前必须核实可控的重启/回滚方式，不能直接依赖现有 watchdog 链。** |
| 定时执行基础设施 | 本机已有 `D:\tools\node-v22.23.2-win-x64\node.exe` 和 Windows 任务计划程序（`schtasks.exe`）；测试服可用 systemd timer/cron（尚未注册个人记忆任务） |

补充：DSH 源码已有 `session.start` / `session.end` 等事件钩子，可作为以后自动写卡/召回的基础；本方案不依赖它们。

## 3. 总体设计

### 3.1 架构与分层

```
测试服 100.66.1.4：/srv/personal-sag/kb

L1 原始数据
  本机 3083 会话（每小时推送） + 测试服 personal DSH 会话
         │ raw exporter（不调用模型）
         ▼
   /srv/personal-sag/kb/raw/sessions（全部事件/全部历史，只读）
                              │
  测试服 personal DSH ── write/edit ──► kb/cards（本机 3083 无直接写权限；可选本地 staging 同步）
                              │
                DSH headless 整理 1：raw + cards
                              ▼
                  kb/key（关键记忆 + 用户画像）    ← L2 关键记忆
                              │
                DSH headless 整理 2：key
                              ▼
             kb/workflows（工作流程） + kb/improvements（改进点）  ← L3
                              │
                              ▼
                 SAG sag-personal（测试服 127.0.0.1:24686）
                              │ 本机 3083 经 SSH 隧道（本机 24786）；测试服 personal DSH 走回环
                              ▼
                    会话 B / 新任务
                              │
       improvements 经批准 → DSH AGENTS / skills / profile / 插件 / 自动化
                              │
                     新会话 → 新 raw → 闭环（让 DSH 越来越强、越来越懂我）
```

职责：

- **raw/**：L1 原始数据。本期 `raw/sessions/` 是 DSH 原始对话（全部事件、全部历史）；个人上传资料后续扩展（本期不纳入）。只读，不摘要。
- **cards/**：会话写入的候选经验卡/记忆卡，记录「谁、何时、在什么环境、验证了什么」；是生成关键记忆的中间证据。
- **key/**：L2 关键记忆；包含整理后的当前事实/偏好和用户画像；默认只读。
- **workflows/**：L3 工作流程/SOP，说明「怎么做」；由关键记忆提炼，供会话检索执行。
- **improvements/**：L3 改进点/改进 backlog，说明「DSH 该改什么」；经批准后应用到 DSH 配置/skills/profile 等；提炼每周一次。
- **review/**：冲突裁决记录、低置信项和证据审计，放在 KB 之外，不被默认检索。
- **archive/**：已退役的卡片/文档；`archive/sessions/` 保存原始 session 副本。保留历史但不进入默认检索。
- **SAG**：对 `kb/`（raw + cards + key + workflows + improvements）只建索引和检索，不做去重、判断或内容治理。
- **raw exporter**：从 DSH 会话日志导出原始对话与元数据；确定性脚本，不调用模型。
- **DSH 整理器**：阶段 1 生成关键记忆；阶段 2 每周生成工作流程和改进点。只写派生文档，不改 DSH 系统文件。
- **项目 `记忆库/`**：项目事实继续由项目维护；个人库可以引用，不重复全文。

### 3.2 实例与数据根（推荐）

**权威位置在测试服**；本机 3083 不保存权威 KB，只做会话源、每小时推送和经 SSH 隧道的检索客户端。

| 项 | 当前/计划值 |
|---|---|
| SAG serverName | `sag-personal` |
| 测试服监听 | `127.0.0.1:24686`（已启用） |
| 本机 3083 隧道 | 计划 `127.0.0.1:24786` → 测试服 `24686`（当前空闲，未配置） |
| API Key 环境变量 | `SAG_PERSONAL_KEY`（本机 3083 env 使用） |
| 数据根 | 测试服 `/srv/personal-sag` |
| KB 根目录 | 测试服 `/srv/personal-sag/kb` |
| SAG store | 测试服 `/srv/personal-sag/instances/personal/store` |
| 整理脚本 | 测试服 `/srv/personal-sag/scripts/` |
| 整理状态/锁 | 测试服 `/srv/personal-sag/state/` |
| 日志 | 测试服 `/srv/personal-sag/logs/` |
| 密钥暂存 | 测试服 `/srv/personal-sag/secrets/`，权限 700/600，不展示 |
| 本机 staging（可选） | `D:\DSH-Workspace\personal-sag-local`（尚未创建；卡片写入如需要再启用） |
| KB 版本化 | **待定**：测试服 `/srv/personal-sag` 当前没有 Git；需决定 Git/备份/回滚策略，不能擅自 `git init` |

选择测试服 `/srv/personal-sag/` 的理由：

- 与测试服 `/srv/sag-wiki` 医疗三库物理分离，独立 Key、独立 systemd 服务和端口；
- 路径段均为 ASCII，中文标题放在正文/frontmatter，规避 SAG 0.3.11 非 ASCII 删除监听问题；
- 本机 3083 和测试服 personal DSH 都能通过稳定的服务端根路径检索，不依赖各自 cwd；
- 本机 3083 无法通过只读 MCP 直接写测试服 `cards/`；如需本机写卡，必须启用本地 staging + 推送同步，或由测试服 personal DSH / 整理器写入。

**测试服 KB 若纳入 Git，应排除**：`instances/*/store/`、`logs/`、`secrets/`、`state/`、`kb/raw/`、`archive/`；cards/key/workflows/improvements 可纳入版本化。原始 raw 和原始 session 不提交 Git（体积大、可能含敏感信息）；在确认 Git/备份策略前，测试服 KB 不能假定已有版本化。

### 3.3 目录、domain 与可扩展性

```
测试服：/srv/personal-sag/
├─ kb/                                   # SAG 索引根
│  ├─ 00-index.md                        # 人工入口；指向 raw/key/workflows/improvements
│  ├─ taxonomy.yaml                      # domain 定义/说明，可扩展
│  ├─ raw/                               # L1 原始数据（本期仅 DSH 会话；全部事件/全部历史，只读）
│  │  └─ sessions/<workspace-slug>/<YYYYMMDD>-<session-id>/part-*.md  # 会话可检索投影
│  │     # 个人上传资料/attachments 后续扩展，本期不纳入
│  ├─ cards/                             # 候选经验卡（中间证据）
│  │  ├─ development/                    # 开发/工具/项目工程
│  │  │  ├─ dsh/
│  │  │  └─ medaiassistant/
│  │  ├─ personal/                       # 个人事务、偏好、个人项目
│  │  └─ collaboration/                  # 协作方式、文档/交付约定
│  ├─ key/                               # L2 关键记忆（整理器生成，默认检索层）
│  │  ├─ 00-key-memory.md                # 精简总览（只放高价值、当前有效项）
│  │  ├─ 00-user-profile.md              # 用户画像/长期偏好/沟通方式（“越来越懂我”）
│  │  ├─ development/
│  │  ├─ personal/
│  │  └─ collaboration/
│  ├─ workflows/                         # L3 工作流程/SOP（从 key 提炼）
│  │  ├─ 00-workflow-index.md
│  │  └─ <domain>/<topic>.md
│  └─ improvements/                      # L3 改进点（从 key 提炼，反哺 DSH）
│     ├─ 00-backlog.md
│     └─ <id>-<slug>.md
├─ review/                               # 冲突裁决/低置信记录（不参与默认检索）
├─ archive/
│  ├─ sessions/                          # 原始 session 文件字节副本（不提交 Git）
│  └─ ...                                # 退役卡片/文档
├─ scripts/                              # 导出/整理脚本、校验、测试
├─ state/                                # 锁、manifest、last-run（不提交）
├─ instances/personal/store/             # SAG 数据（不提交）
├─ logs/                                 # 运行日志（不提交）
└─ secrets/                              # 密钥（不提交）
```

domain 扩展规则：

- 新增 domain 只需在 `kb/cards/<new-domain>/` 建目录，并在 `taxonomy.yaml` 增加说明；
- SAG 索引整个 `kb`，新目录会被文件监听自动纳入；不需要新建 SAG 实例、端口或改 3083 profile；
- 不需要为每个项目改代码或提示词；项目作为 `project` 字段或子目录使用；
- 新增 domain 后，整理器按 `taxonomy.yaml` 遍历生成 `kb/key/<domain>/`，无需单独配置。

首批 domain 建议：

| domain | 内容 | 例子 |
|---|---|---|
| `development` | DSH、MedAiAssistant、AiMedTeach 等开发/部署/工具经验 | DSH 0.2.1 profile 故障、构建/部署踩坑 |
| `personal` | 个人事务、长期偏好、个人项目笔记 | 个人文档习惯、常用配置、个人项目决策 |
| `collaboration` | 协作与交付约定 | 回复语言、文件命名、提交规则、审阅流程 |

新增 domain（如 `learning`、`health`、`finance`）不需要改变架构；但涉及敏感个人数据时，先看 3.11 隐私边界。

### 3.4 原始数据（raw）层：DSH 会话

用户要求把**对话原文**也纳入个人 SAG，并且明确选择：

- 对话保留**全部事件**，包括用户/助手消息、系统提示、推理内容、工具调用与工具结果；
- 回填**全部历史会话**；
- 第一阶段**不做敏感内容过滤/脱敏**；后续由用户测试本地模型能力。
- **本期只纳入 DSH 会话**；个人上传资料/attachments 暂不纳入（其设计保留在 3.4.5 后续扩展）。

原始数据与整理后的卡片/关键记忆并存，raw 是原始证据层，不是摘要。

#### 3.4.1 来源与范围

- 源：`C:\Users\Administrator\.dsh-dev\sessions\<编码后的工作区>\<session-id>/session.v3.jsonl.zstd` 或 `session.v4.jsonl.zstd`。
  - 2026-12-21 实测：共 **1457** 个会话文件，约 **1151.1 MB**（zstd 压缩）；其中 v3 为 926 个、v4 为 531 个。
- 范围：`DSH_HOME/sessions` 下的全部本机会话、全部工作区；包括 `delegationDepth > 0` 的子会话（用 frontmatter 标记，便于以后过滤）。
- 源文件只读，不修改；导出器遇到不支持的格式/损坏文件时记录清单，不静默丢弃。
- 本期来源：本机 3083 的 `DSH_HOME/sessions`，以及测试服新建 personal DSH 实例的会话；u1/u2、其他机器和 headless 诊断桥接会话不纳入本期。

#### 3.4.2 双份存储：原始字节 + 可检索投影

**A. 原始归档（exact raw）**

- 路径：`archive/sessions/<workspace-slug>/<session-id>/session.v3|v4.jsonl.zstd`
- 保存源文件副本（或内容哈希校验后的副本），保证原始事件字节可追溯；不进入 Git（体积大、可能含敏感信息）。
- 这是所有事件的最终事实来源；任何时候都不由 agent 改写、不删除。

**B. SAG 可检索投影**

- 路径：`kb/raw/sessions/<workspace-slug>/<YYYYMMDD>-<session-id>/part-0001.md`（超大时按事件边界切分）及同目录 `00-session-index.md`
- 从原始日志逐事件生成，**不摘要、不改写正文**；保留事件顺序、`seq`、`time`、事件类型和角色。NUL 字节在 Markdown 投影中转为 `\u0000` 文本，原始字节仍只在精确归档中。
- 包含全部事件类型：`session`、`system/message`、`user/message`、`assistant/message`（含 reasoning/text 块）、`assistant/attempt`、`tool/call`、`tool/result`、`session/title`、`request/header`、`request/context`、`turn/start`、`turn/end` 等。
- 文本按原样保留；结构化事件（工具调用/结果、系统提示等）用 JSON 代码块保留；图片/附件等二进制内容以原路径或哈希引用，原始字节仍在 A 中。
- 单会话文档过大时，只在事件边界切分为 `part-0001.md`、`part-0002.md`…；不截断、不总结，顺序和事件 ID 保持可还原。
- SAG 索引 `kb/raw/`；文件监听未覆盖时用 `sag add` 兜底。

示例 frontmatter（`kb/raw/...`）：

```markdown
---
source: dsh-session
session_id: session-...
session_title: <从 session/title 事件取；无标题则留空>
workspace_slug: medaiassistant
cwd: D:\MedAiAssistant 1.0 BS
created_at: 2026-12-20T...
delegation_depth: 0
agent_preset: standard
log_format: v4
event_count: 24534
raw_archive: archive/sessions/medaiassistant/session-.../session.v4.jsonl.zstd
raw_archive_sha256: <源文件哈希>
privacy: local
part: 1
part_count: 29
event_seq_start: 0
event_seq_end: 900
---

# 原始对话

## event 1 · session
（保留事件字段/内容）

## event 2 · system/message
（原文）

## event 3 · user/message
（原文）
```

#### 3.4.3 导出与回填

- 导出器：独立的确定性 Node.js 脚本（不调用模型）；解析 v3/v4 zstd JSONL，按事件生成 A/B 两份，写 manifest（源路径、哈希、事件数、导出路径、时间）。
- 首次运行：按用户选择**全量回填现有 1457 个历史会话**；先做 `--dry-run` 统计解压/投影体积与失败清单，分批执行，避免一次性阻塞或耗尽磁盘。
- 增量运行：按源文件哈希/大小/修改时间判断新增或变化；源文件变化则重新生成投影，A 的旧版本保留或按保留策略归档。
- 活动会话：读取正在写入的 zstd 可能遇到不完整帧；导出器应只消费可完整解析的事件，失败后下一轮重试，不修改源文件。当前会话可在后续轮次补齐。
- 原始对话导出不调用模型；已确认**每小时一次**：本机 Windows 任务推送 zstd 会话，测试服 raw exporter 处理 inbox；关键记忆整理仍按已确认的每日 02:30。
- 全量回填后需检查：会话数、事件数、格式版本覆盖（v3/v4）、失败清单、总磁盘占用、SAG 索引是否 ready。
- **原始对话全量入库按用户要求暂不做敏感过滤**：raw 可能包含患者资料、密钥、个人信息，当前权威副本位于测试服 `/srv/personal-sag`（共享测试平台），SAG 仅回环监听、独立 Key；raw 文件不提交 Git、不进入医疗三库。后续用户测试本地模型后，再决定模型/检索的隔离方式（见 3.11）。

#### 3.4.4 在记忆体系中的位置

- `raw/`：L1 原始数据——本期仅 DSH 会话（全部事件、全部历史）；SAG 可检索；只读，不由会话直接修改；个人上传资料后续扩展。
- `cards/`：会话写入的候选经验卡/记忆卡（生成关键记忆的中间证据）。
- `key/`：L2 DSH 整理出的关键记忆（默认检索层；含用户画像）。
- `workflows/`、`improvements/`：L3 从关键记忆再提炼的流程与改进点，见 3.12。
- 冲突裁决时，DSH 可以把 raw 作为原始证据读取；raw 本身不删除、不覆盖。
- 会话侧只在明确需要原文/证据时检索 raw，避免默认上下文被大段原文淹没。

#### 3.4.5 后续扩展（本期不纳入）：个人上传资料（uploads）

> 范围决定：**本期只纳入 DSH 会话，不处理以下个人上传资料/attachments**；保留设计供后续扩展。

个人上传资料是 L1 原始数据的第二个来源，后续将与 DSH 会话并列纳入个人 SAG。

来源与范围（2026-12-20 实测）：

- `C:\Users\Administrator\.dsh-dev\attachments\v1\files\...`：**118 个**原始命名文件、约 **1878.9 MB**；包括 PDF 38、DOCX 29、XLSX 19、DOC 10、PPTX 8、MD/TXT、GLB、ZIP 等。
- `attachments/v1/file-objects`：118 个、同体积，按重复对象处理，不重复入 KB。
- `attachments/v1/objects`：5552 个 JPG/PNG/WAV（约 1260.4 MB），是附件/会话图片音频对象；后续扩展时保留引用/原始副本，可选择 OCR 或图像描述，不作为扩展首版上传文档的主要来源。
- 范围：`files` 下的全部用户上传原件；后续可加其他个人资料目录作为可配置来源。

存储与处理：

- 原始文件归档：`archive/uploads/<sha256>/<原始文件名>`（原件字节，不提交 Git）；按 SHA-256 去重，重复上传合并为一条记录并保留别名。
- SAG 可检索投影：`kb/raw/uploads/<YYYYMMDD>-<slug>-<sha8>.md`；frontmatter 记录原始文件名、SHA-256、大小、类型、来源路径、上传时间、抽取方式/状态、页数/章节；正文是抽取文本，带页码/章节定位，不摘要。
- 抽取适配：
  - 文本型 PDF：本地文本抽取；
  - 扫描 PDF：OCR（复用现有 `pdf-ocr`/MinerU 流程）；
  - DOCX/XLSX/PPTX/DOC：本地 Office 文本抽取；
  - TXT/MD/代码/脚本：直接文本；
  - 图片：可 OCR，首版可选；
  - GLB/ZIP/其他二进制：只存原件和元数据，标记 `unsupported` 或 `metadata-only`，不声称可正文检索。
- 抽取失败或超大文件：保留原件和状态记录，不阻塞后续；批量处理、可重试、记录失败清单。
- 大体积资料（例如 481 MB 的 PDF 教材）不整本送入模型；按章节/页抽取，由 SAG 检索相关片段。
- 会话 raw 中引用的图片/音频对象：在投影中保留引用；原对象副本放 `archive/attachments/`。扩展时不把所有对象 OCR 成文本，后续按需要扩展。
- 增量：扩展后 raw 导出任务扫描新增/变化的 `files` 与 `objects`；哈希未变跳过，原始文件只读。

检索与隐私：

- 用户问资料原文/文件内容时，检索 `kb/raw/uploads`；可按文件名、哈希、类型、上传日期过滤。
- 后续扩展也沿用混合架构：上传原件可留在本机，抽取文本同步到测试服 personal KB；不提交 Git、不进入医疗三库；按 3.11 暂不做敏感过滤。上传资料可能含患者/个人敏感内容，后续本地模型测试后再决定隔离策略。

### 3.5 原始卡片（cards）格式

文件名：`<topic-slug>-<YYYYMMDD>.md`，全部路径和文件名为 ASCII，中文标题写在 frontmatter/正文。

```markdown
---
id: DSH-20261220-001
title: 3083 profile 修改后如何安全重启
domain: development
project: medaiassistant          # 可选；个人事务可不填
tags: [dsh, profile, restart]
privacy: internal                # internal | local；禁止 secret 上库
status: active                   # active | superseded | void；由写入者/整理器维护
created: 2026-12-20
updated: 2026-12-20
applies_to: [DSH 0.2.1-rc.2]
source_session: <会话标题或会话 ID>
evidence: [<文档路径/行号或命令>]
verified: true                   # 只有实际验证后才写 true
review_after: 2027-03-20         # 可选；版本/环境变化后复核
---

## 适用场景

## 现象 / 问题

## 原因

## 做法（可复用步骤）

1.
2.

## 验证

## 边界与反例

## 相关链接
```

卡片约束：

- 一张卡片只讲一个可复用点；不贴整段会话日志；原始对话保留在 `raw/`。
- 只写已实际验证的内容；未验证的明确标 `verified: false`。
- `privacy` 默认 `internal`；个人/敏感内容用 `local`；**密钥、token、密码、证件号、患者信息绝不入卡**（原始 `raw/` 可能偶然带有这类内容，卡片不要复制）。
- 版本敏感经验必须写 `applies_to`，并尽量设置 `review_after`。
- 不要把 key 文档内容当作素材复制进卡片；`cards` 是提炼证据，`key` 是整理结果。
- 项目事实继续写项目 `记忆库/`；个人卡只保留摘要和链接。

### 3.6 写入/导入流程

触发时机：

1. 原始对话：由 raw 导出器定时从 DSH 会话日志自动生成（见 3.4），不是由 agent 手动写入；
2. 会话中验证了可复用的教训、配置事实、流程改进；
3. 用户明确说「记住这个」；
4. 会话结束前发现有跨会话价值的已验证结论。

步骤：

1. 先查同主题卡片和现有 key 文档，避免重复；但**发现与现有 key 矛盾时仍要写新卡**，把冲突交给整理器处理；
2. 在**测试服 personal DSH** 中可直接用文件工具写入 `/srv/personal-sag/kb/cards/<domain>/`，内容按 3.5；**本机 3083 没有测试服 KB 的写权限**，若确需在本机写卡，先启用本地 staging（`D:\DSH-Workspace\personal-sag-local\cards`）并随每小时推送同步（该项待确认），否则由测试服 personal DSH/整理器写入；
3. 如果新卡是 `privacy: local`，注意“写到测试服/本地 staging”不等于“内容没进过云端模型”；当前会话模型若是云端，相关内容已经在其上下文中。后续整理和检索的隐私边界见 3.11；
4. 新卡写入后 SAG 会自动索引；但默认只检索 key，未整理的新卡需要时再搜 `kb/cards`，或手动/等待定时整理；
5. 不直接改写 `kb/key/`；需要修订时通过新卡片 + 整理器合并；
6. 不修改 `kb/raw/`、`archive/sessions/`（由导出器维护）；
7. 同步更新该项目 `记忆库/` 中属于项目事实的部分。

### 3.7 检索流程

入口：`mcp__sag-personal__search`、`mcp__sag-personal__folders`。

默认检索：

1. 先用 `paths: ["/srv/personal-sag/kb/key"]` 搜关键记忆；`mode: "fast"`，`limit` 建议 5–8；
2. 需要「怎么做/流程/步骤/模板」时搜 `/srv/personal-sag/kb/workflows`；需要改进建议/优化/下一步时搜 `/srv/personal-sag/kb/improvements`（先看 `00-backlog.md`）；
3. 找不到、或需要证据/最新事件时，再搜 `paths: ["/srv/personal-sag/kb/cards"]`；
4. 用户问的是过去对话原文、系统提示、推理过程、工具轨迹或具体措辞时，搜 `paths: ["/srv/personal-sag/kb/raw"]`；按工作区/会话/日期缩小范围；
5. 根目录确认最多一次；不要反复遍历目录；每个任务最多 2–3 次检索；raw 结果可能很长，`limit` 取下限，先读命中的片段；
6. 没有 MCP 或 SAG 不可用时，**本机 3083 不能直接读本地 KB**：可通过 SSH 到测试服读取/grep `/srv/personal-sag/kb/...`；测试服 personal DSH 可直接读测试服文件。不要使用本地 Windows 路径。

使用原则：

- `raw/` 是 L1 原始数据（本期仅 DSH 会话），`cards/` 是候选经验提炼，`key/` 是 L2 整理后的默认依据，`workflows/` 是「怎么做」，`improvements/` 是「DSH 该改什么」的提案。它们都可能不一致。
- 发现 key 与 cards、raw 或当前环境矛盾时，以当前验证为准，并把矛盾写进新卡，等整理器更新 key。
- 引用时写卡片/key 文档的 `id` 和日期；引用原文时写 session id、event seq 和原始日志路径。不要把旧 key 当当前事实，执行前仍需核对环境。
- `workflows` 可用于指导操作，但不替代当前环境验证；`improvements` 不是已生效事实，未批准的改进点不得当作现有行为。
- 检索到 `privacy: local` 内容时，要考虑当前会话模型是否在云端，见 3.11。
- raw 含系统提示/推理/工具结果，检索结果可能包含非对话文本；不要把 raw 命中当成已确认事实，必须结合当前环境核对。
- 不得用个人库替代医疗 SAG 三库的临床检索。

### 3.8 DSH 侧：skill + 全局规则

MVP 需要：

1. 在 `C:\Users\Administrator\.dsh-dev\skills\` 新建全局 skill（建议名 `personal-sag-wiki`）：
   - 工具名与 `mode: "fast"`；
   - 默认搜 key，必要时搜 cards；问流程时搜 workflows，问改进时搜 improvements；问原始对话/原文时搜 raw；个人偏好/画像读 `/srv/personal-sag/kb/key/00-user-profile.md`；
   - 写入 cards 的格式、domain 扩展、privacy 规则；
   - 不得直接改 key/raw/workflows/improvements；发现冲突写卡片，改进建议也写卡片交给整理器；
   - 检索预算和验证要求；
   - 与项目 `记忆库/` 的边界。
2. 在 `C:\Users\Administrator\.dsh-dev\AGENTS.md` 增加精简条目（先备份）：

```text
## 个人记忆 SAG-Wiki
- 根目录：测试服 `/srv/personal-sag/kb`；默认检索 `/srv/personal-sag/kb/key`，流程检索 `/srv/personal-sag/kb/workflows`，改进检索 `/srv/personal-sag/kb/improvements`，证据检索 `/srv/personal-sag/kb/cards`，原始对话检索 `/srv/personal-sag/kb/raw`。
- 新任务开始、涉及 DSH 插件/升级/配置/启动、部署、已知易错点或用户说“之前/上次”时，先按 skill `personal-sag-wiki` 检索（SAG search 必须 mode: fast）。
- 会话中验证了可复用教训时，按 skill 写入 `/srv/personal-sag/kb/cards`（测试服 personal DSH）或本地 staging（本机 3083，待启用）；不要直接改 kb/key、kb/raw、kb/workflows 或 kb/improvements；不记录密钥、患者信息和一次性临时细节。
```

说明：全局 `.env` 与 skill 在本机 3083 的 DSH_HOME 内；安装并验证 MCP 后，3083 的所有 web 会话会加载。**skill/全局规则不得早于 MCP 上线，否则会引导会话调用不存在的工具。** 测试服新建 personal DSH 也需要安装同一 skill/规则；它运行在测试服 DSH 0.1.2-rc.1 上，须先完成兼容性验收。

### 3.9 定时整理与关键记忆文档

#### 3.9.1 目标

把 `kb/cards/` 的经验卡和新增/变化的 `kb/raw/`（本期仅 DSH 会话）作为输入，定期整理为：
- 去重、合并、冲突裁决后的**关键记忆文档**（`kb/key/`，含 `00-user-profile.md` 用户画像）；
- 冲突裁决与低置信记录（`review/`）。

关键记忆文档不是一次把所有卡片/对话重写成一个大文件，而是**按 domain/topic 组织的文档集 + 一个简短总览**，便于扩展、检索和逐页复核。raw 是完整原始证据，不会被摘要替换。

#### 3.9.2 调度方式

- 使用**测试服** systemd timer/cron（与 DSH 自身任务分开命名，如 `DSH-Personal-SAG-Consolidate`）；本机 Windows 任务计划程序只负责每小时 `3083` 会话推送、SSH 隧道和健康检查。
- 不使用 DSH 的会话级 schedule 工具（依赖会话/宿主存活，不适合无人值守整理）。
- **已确认每日 `02:30` 运行**（可配置）；开启「错过计划则尽快运行」。
- **已确认 L3 工作流程/改进点提炼每周一次**（建议周日 03:30，具体时刻可配置）；详见 3.12。
- 原始对话导入已确认**每小时一次**（不调用模型）：本机负责每小时推送 zstd 会话；测试服 raw exporter 每小时处理 inbox；整理包装脚本运行前可再执行一次 raw 导出，确保最新会话可用。
- 测试服调度执行包装脚本（bash）；包装脚本调用 **测试服 DSH headless** 一次性任务做分析，再用校验/落盘脚本应用结果。
- DSH headless 使用专用 profile/patch 和整理 skill，不加载 3083 的 web profile；没有 HTTP 监听端口。当前测试服 DSH `0.1.2-rc.1`，运行前必须完成兼容性验收。
- **不修改 3083、不需要 3083 在线**；整理器只读写 `/srv/personal-sag/`，SAG 监听文件变化后更新索引；本机 3083 的会话由本机推送任务进入测试服。
- 失败/模型不可用只记日志，不自动切换模型；下一次或人工重跑。
- 任务应带锁文件，避免与手动整理并发；运行状态、manifest 放 `state/`，日志放 `logs/`，不提交。

#### 3.9.3 整理引擎：DSH headless 分析 + 校验落盘

已确认由 DSH 分析并自动判断冲突。首版设计：

- 测试服 systemd timer/cron 调用包装脚本（如 `scripts/run-consolidation.sh`）；本机 Windows 任务计划程序仅调用推送/隧道脚本；
- 包装脚本先触发/确认原始对话导出（确定性、无模型，见 3.4），再调用测试服 DSH 的 headless 一次性任务：
  `dsh --profile headless --patch <专用 patch> "<整理任务>"`（以测试服实际可执行入口为准；当前测试服 DSH `0.1.2-rc.1`，须先完成兼容性验收）；
- 使用专用整理 skill（建议名 `personal-memory-consolidation`）：读取 `kb/cards/`、`kb/raw/` 的新增/变化、现有 `kb/key/`、`state/manifest`，按规则分析冲突并生成结构化提案（key 文档、裁决理由、来源卡片 ID 或 raw session/event、置信度）；
- DSH 把提案写入 `state/proposals/<timestamp>.json`（或等价文件）；**提案不直接进入 KB**；
- 校验/落盘脚本检查：来源卡片/raw 引用存在、格式正确、写入路径受限；通过后原子写入 `key/`、`review/`、`state/`；测试服 KB 的 Git/备份/回滚策略待定，不能假定已有本地 commit；
- 无变更时不调用 DSH；失败/模型不可用只记日志，不自动切换模型；
- **模型调用参数可配置**：provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中放在专用 patch/env 配置中；后续换本地/云端模型只改参数，不改 KB 结构或整理 skill。首版默认已确定为本地 NInfer `local-ninfer` / `qwen4-35b-a3b`，测试服经 NInfer 网关访问。
- DSH headless 会在测试服产生持久化会话日志；使用专用 profile/DSH_HOME 或制定清理策略，避免和 u1/u2/3083 会话混用；模型为云端时 cards/raw 内容会出机，为本地 NInfer 时不出本机。
- 备选：独立 Node.js 脚本直接调用模型，仅作为 DSH headless 不可用时的后备；不作为首版主路径。

**“调用 DSH”不等于“调用 3083”**：整理器不访问 3083 端口，不依赖 3083 进程在线，也不新建 web 会话；它是由测试服 systemd timer/cron 启动的独立 `dsh --profile headless` 一次性进程（无 HTTP 监听端口，任务完即退出）。模型请求从该进程按配置发起，不经过 3083。它只读取 `/srv/personal-sag` 下的卡片、raw 投影与 key 文件；当前 3083 会话中尚未被本机推送任务写入测试服的对话内容，整理器看不到。测试服 DSH 使用专用 DSH_HOME 或明确清理策略；若共用会共享全局 `AGENTS.md`、skills、`.env` 和会话存储。

#### 3.9.4 整理流水线

1. 取锁，读取 manifest，找出新增/变更/删除的 cards 和 raw 投影；没有变化则直接退出。
2. 按 domain/topic/tags 分组，用确定性规则处理明显重复；必要时读取现有 key/相似卡片或使用 SAG 缩小上下文；raw 作为原始证据按需读取。
3. 调用 DSH headless 按整理 skill 分析，要求输出**结构化提案 JSON**：每个 key 主题的候选内容、引用卡片 ID 或 raw session/event、目录/标签、冲突裁决、裁决理由、置信度；禁止输出无来源的断言。
4. 校验：
   - 引用的卡片 ID / raw session/event 必须存在；
   - 每个 key 主题必须有来源；
   - DSH 提案不能删除或修改原始卡片、raw/session 归档，不能修改 `AGENTS.md`/profile/脚本；
   - 未通过校验的提案不写盘。
5. 写入：先生成临时文件，原子替换 `kb/key/`；冲突裁决/低置信记录写 `review/`；不删除原始卡片或 raw。
6. 更新 manifest、`kb/00-index.md`、`kb/key/00-key-memory.md`、`kb/key/00-user-profile.md`；记录本次变更摘要（不记录敏感正文到日志）。
7. 若测试服 KB 已有 Git/备份策略，按策略执行（当前尚未建立，不能假定）；提交/备份信息注明「整理个人记忆 key/review」。
8. SAG 通过文件监听更新索引；若索引未更新，按需 `sag add` 兜底。

幂等性：同一份卡片/raw 重复跑不应产生无意义变更；没有新内容时不调用模型、不写 Git。**全量历史 raw 回填后，是否立即用 DSH 对全部历史批量提取 key 需另行决定/分批，避免一次模型调用过大。**

#### 3.9.5 冲突处理规则

先区分几种情况：

| 情况 | 处理 |
|---|---|
| 重复/同义表述 | 合并为一条 key 陈述，保留所有来源卡片 ID |
| 适用版本/环境/范围不同 | 不是冲突；分成带 `applies_to` 条件的独立陈述 |
| 旧结论被新证据验证推翻 | 新结论写入 key；旧卡标记 `superseded` 并保留；key 中记录「取代关系 + 日期 + 来源」 |
| 同一范围、双方都 verified、证据冲突 | DSH 按证据强度、时效、适用范围、验证状态和项目权威自动裁决；胜出结论写入 key 并记录裁决理由；落败卡片标 `superseded` 保留；同步写 `review/conflicts-*.md` 审计 |
| 双方证据不足/无法确认 | DSH 自动判为「当前无可靠结论/低置信」，在 key 标明依据缺口；不把任一方写成确定事实；后续出现新证据再自动更新 |
| 一方未验证/证据不足 | DSH 自动不采用为当前结论，记录理由；卡片保留；后续补充验证再整理 |
| 与项目事实冲突 | 项目 `记忆库/`、当前代码/文档为权威；DSH 按权威归档，key 只引用/说明差异，不强行覆盖项目事实 |

优先级：当前实际验证 > 项目事实来源（代码/文档/项目 `记忆库/`）> 原始对话/卡片证据 > 已整理的 key > 未验证猜测。

DSH 的自动裁决必须同时写入 key 与 `review/`：保留双方来源（卡片 ID 或 raw session/event）、裁决结论、理由和置信度；后续发现误判时，通过新增证据卡片触发下一次整理修正。**默认不等待人工确认**，但原始对话/卡片/证据永不删除。

原则：**DSH 自动判断也要留下依据；证据不足时明确标低置信或“无可靠结论”，不伪装成确定事实。**

#### 3.9.6 关键记忆文档格式

`kb/key/<domain>/<topic>.md` 示例：

```markdown
---
domain: development
topic: dsh-profile-restart
status: active
last_consolidated: 2026-12-21
sources: [DSH-20261220-001, DSH-20261220-002]
review_after: 2027-03-20
---

## 当前结论

## 适用条件

## 关键步骤 / 证据

## 已取代 / 低置信记录

- 无（或：见 `review/conflicts-20261221.md`）
```

`kb/key/00-key-memory.md` 仅保留最重要的当前有效项，作为快速入口；不应无限增长。`kb/key/00-user-profile.md` 保存稳定的用户画像/偏好（由整理器从 key/raw 提炼，证据可追溯）。`kb/00-index.md` 列出 key 主题、卡片数量、最近整理时间、用户画像更新时间和低置信项。

#### 3.9.7 冲突裁决记录与审计

- `review/conflicts-<YYYYMMDD>.md` 记录冲突双方卡片、日期、适用范围、DSH 裁决结论、理由、置信度和证据缺口；
- `review/` 在 KB 根之外，默认不参与 SAG 检索；
- 默认由 DSH 自动裁决；用户后续发现误判时，用新卡片记录修正证据，下一次整理自动收敛；
- 低置信/证据不足项保留记录，不阻塞整理；过期/解决后移到 `archive/` 或更新状态。

### 3.10 跨工作区检索

- 个人 SAG 不放在任何项目工作区内，路径固定为测试服 `/srv/personal-sag/kb`；本机 3083 通过 SSH 隧道和远程 MCP 访问，测试服 personal DSH 通过本地回环访问；
- 3083 的 web profile 全局挂载 `sag-personal` MCP，所有本机工作区会话都出现同一组工具；
- 全局 skill/全局指令引用绝对路径，不依赖当前 cwd；
- `raw`（本期仅 sessions）、`cards`、`key`、`workflows`、`improvements` 都在同一 KB 中；跨工作区可检索全部层，raw 可按工作区/会话/日期收窄；
- 项目自己已有 `记忆库/` 的继续保留：项目事实写项目，跨工作区通用经验写个人库；个人卡可以链接到项目记忆，避免复制全文；
- 测试服 personal DSH 可直接写入 `kb/cards`；本机 3083 通过远程 MCP 检索，若需写入需先启用本地 staging 并同步；其它工作区会话通过同一 SAG 检索到同一库（验收项）；raw 原始对话同理；
- 第一阶段范围是**本机 3083 的所有 web 会话 + 测试服新建 personal DSH 实例**。其他机器、headless 诊断桥接实例、u1/u2 不自动获得该工具；外部机器如需使用必须另做网络暴露、鉴权和隔离方案。

### 3.11 隐私边界（按用户当前决定：raw 暂不过滤）

- 用户明确：第一阶段原始对话全量入库（全部事件、全部历史），**暂不做敏感内容过滤/脱敏**；后续再测试本地模型能力并决定隔离方式；本期不纳入上传资料。
- 风险：raw（DSH 会话）可能包含患者资料、密钥、个人信息。**raw 当前位于测试服 `/srv/personal-sag`（共享测试平台）**，不提交 Git、不进入医疗三库、不对外共享；这是用户明确接受的风险。测试服目录已限制权限、独立 Key，但仍需单独备份/访问审计。
- 模型调用参数化：整理器的 provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中配置，后续换本地/云端模型只改参数；方案本身不锁定某种模型。
- SAG 在测试服回环监听、资料在测试服，不等于内容不会被发送到云端：**检索命中后，内容会进入当前会话的模型上下文**。实际是否出机由当次使用的模型决定——云端=出机，本地=不出机。
- 3083 会话的模型由 web profile 决定；只改整理器模型不会改变 3083 会话的隐私边界。后续要严格本地，需要同时调整会话模型/挂载和整理器参数。
- `privacy: internal | local` 只是元数据；**SAG/MCP 的 `search` 没有按 frontmatter 的 privacy 过滤能力**。若要做严格隔离，仍需拆分 KB/Key/实例或只接本地模型会话，这不是单靠一个模型参数能实现的。
- 派生 `cards` / `key` 仍尽量不要复制密钥、token、患者直接标识等敏感原文；原始证据保留在 `raw`。医疗患者资料、院内习惯、指南/共识/质控不进入个人库的派生记忆。
- 个人库在测试服已限制根目录权限；不提交 `secrets/`、`state/`、`store/`、日志、`raw/`、`archive/sessions/`。共享测试平台的运维人员/其他本地账号仍是额外信任边界。

建议的模型参数与隐私取舍由后续配置决定，不改变知识库结构；用户计划后续测试本地模型，届时再评估 raw 的严格本地隔离。

### 3.12 工作流程与改进点（第三层：让 DSH 越来越强、越来越懂我）

这一层从 L2 关键记忆再提炼，产出两类可执行内容：

- **工作流程 `workflows/`**：遇到某类任务应该**怎么做**（步骤、检查清单、注意点、验证方法）；
- **改进点 `improvements/`**：DSH 还应该**改什么**（规则、技能、流程、自动化、工具配置等），用来反哺 DSH 本身。

第三层不是「多存一些总结」，而是让记忆能指导行动、并持续推动 DSH 变强。它**只生成候选文档/提案，不自动修改 DSH 系统文件**。

#### 3.12.1 生成关系

```
L1 raw（DSH 会话） + cards（候选经验）
          │ DSH headless 整理 1
          ▼
L2 key（关键记忆 + 用户画像）    ← 回答「知道什么/用户是什么样」
          │ DSH headless 整理 2（从 key 再提炼；必要时回查 raw 证据）
          ├──────────────────────────────┐
          ▼                              ▼
L3 workflows（怎么做）          L3 improvements（DSH 该改什么）
```

- L2 的修改由每日整理器维护；L3 的修改由独立的「流程/改进提炼」任务维护（见 3.12.4）。
- L3 的每个结论/流程/改进点必须引用 key、cards 或 raw（DSH 会话）的来源；不能凭空生成。
- 工作流程与改进点可以互相引用：一个流程暴露的缺口 → 改进点；改进点被应用后可能产生新流程。

#### 3.12.2 工作流程（workflows）

路径：`kb/workflows/<domain>/<topic>.md`。

建议格式：

```markdown
---
workflow_id: WF-20261220-001
title: DSH profile 修改与重启检查流程
domain: development
status: active              # draft | active | retired
last_derived: 2026-12-21
sources: [key/dsh-profile-restart, raw/session-.../seq-..., card-...]
review_after: 2027-03-20
---

## 何时使用
## 前置条件
## 步骤
1. ...
## 检查清单
- [ ] ...
## 常见错误 / 反例
## 验证方式
## 相关流程 / 证据
```

约束：

- 流程必须可执行：有触发条件、前置条件、顺序步骤、验证方式；不要只写抽象总结。
- 优先来自多次重复出现的经验/关键记忆；单次偶发做法标 `draft`，验证后再 `active`。
- 只描述方法，不包含密钥、token、患者信息；证据通过引用链接。
- DSH 会话检索到 `workflows` 后可用于指导操作，但执行前仍要核对当前环境；流程不是事实本身。
- 如果流程稳定且通用，可生成一个改进点，建议它变成 DSH skill/AGENTS 规则（需批准后执行）。

#### 3.12.3 改进点（improvements）

路径：`kb/improvements/00-backlog.md` + 每个改进点一个独立文件（如 `kb/improvements/IMP-20261220-001-<slug>.md`）。

建议字段：

```markdown
---
id: IMP-20261220-001
title: 为某类任务增加固定检查清单
type: instruction | skill | workflow | automation | tool-env | preference
priority: high | medium | low
status: proposed | approved | applied | verified | rejected
sources: [key/..., raw/...]
owner: <user or agent>
created: 2026-12-20
updated: 2026-12-20
---

## 问题 / 机会
## 建议变更（具体到文件/配置/操作）
## 证据
## 风险与回滚
## 验证方式 / 成功标准
## 应用记录
```

改进点类型示例：

- `preference`：用户的稳定偏好、沟通方式、工作规范，建议写入 key/用户画像或全局规则；
- `instruction`：补充 `AGENTS.md` 的规则/禁止项；
- `skill`：新增或修改某个 skill；
- `workflow`：把某流程固化为可复用流程/检查清单；
- `automation`：增加定时任务/脚本/自动检查；
- `tool-env`：新增/调整 MCP、插件、模型、端口等环境配置。

**应用边界（强制）**：

- 个人库内部的 `key` / `workflows` / `improvements` 文档可由 DSH 整理器更新；
- 修改 DSH 的 `AGENTS.md`、skills、profile、插件、代码属于系统级变更，**必须经用户明确批准**：
  - 先备份；
  - 测试/验证（插件按 `dsh-plugin-isolated-trial`；DSH 自身开发/测试按测试环境规则）；
  - 影响 3083 时按现有版本升级/重启安全流程执行，不杀 3081；
  - 本地 commit，可回滚；
- 改进点未批准/未应用前，不得作为现有 DSH 行为引用；状态必须如实记录；
- 应用后通过新会话/新数据验证；有效则 `verified`，无效则 `rejected` 或回滚。

#### 3.12.4 调度与闭环

- L2 关键记忆：保持已确认的每日 02:30 整理（测试服 systemd timer/cron）。
- L3 流程/改进点提炼：**已确认每周一次**（建议周日 03:30，具体时刻可配置），并支持按需手动触发。
- 建议计划任务名 `DSH-Personal-SAG-Synthesize`；使用测试服 DSH headless、专用 profile/patch、模型参数可配置；不依赖/不修改 3083。
- 输入：`/srv/personal-sag/kb/key/`、`/srv/personal-sag/kb/key/00-user-profile.md`，必要时回查 `raw`/`cards`；输出：`/srv/personal-sag/kb/workflows/`、`/srv/personal-sag/kb/improvements/`。
- 无关键记忆变化时可跳过模型；所有输出必须带来源。
- 闭环：

```
会话 → raw → key（+用户画像）
                    → workflows / improvements
                    → 用户批准 → DSH 规则/技能/插件/自动化
                    → 新会话产生新 raw → 继续修正 key/流程/改进点
```

- 效果度量（试用期）：重复错误是否减少、用户需要纠正的次数、流程复用次数、改进点采纳/验证数、检索命中/误报率。

#### 3.12.5 用户画像与「越来越懂我」

- `kb/key/00-user-profile.md` 是 L2 的关键组成部分：记录稳定的沟通语言/风格、工作偏好、常用工具与约束、长期项目、决策习惯、明确要求/禁止项，以及证据来源和更新时间。
- 整理器从 raw/key 中提炼用户画像；只有稳定、重复出现、有证据的偏好才写入，避免把一次性情绪当长期偏好。
- DSH 会话在执行个人相关任务时，通过 `personal-sag-wiki` skill 检索用户画像和工作流程；流程/改进点中的个性化建议必须能回溯到画像/证据。
- 用户画像持续更新后，DSH 的检索、工作流程和对用户的理解会随使用逐步增强；但系统级偏好固化（写入 AGENTS/skills）仍通过改进点审批执行。

## 4. 混合架构接入与当前实施状态

> 正式部署以 [DSH个人记忆SAG-混合服务器架构-20261220.md](DSH个人记忆SAG-混合服务器架构-20261220.md) 为准。本节只记录截至 2026-12-21 的实际进度、接入顺序、阻塞与回滚；原单机 SAG 安装/Windows 任务计划程序步骤已移除。

### 4.1 已完成

- 测试服 personal SAG：`sag-wiki-personal.service` enabled/active，API 仅 `127.0.0.1:24686`；根 `/srv/personal-sag`；KB 31 个文件；Key 限定 `/srv/personal-sag/kb`，密钥文件 600。
- 会话 `session-71bab6d3-e522-467c-b9de-91fe928d563c`：24534 事件、29 个 raw 分片 + 会话索引 + 根索引、7 张引用图片；精确归档和投影均已落地；NUL 字节已从投影中转为 `\u0000` 文本，原归档不变，事件数仍 24534。
- 本机 3083/3081/NInfer 未改动；本机→测试服 SSH BatchMode 可用；测试服→本机 SSH 仍 Permission denied（因此本机推送，不拉取）。
- 测试服 DSH `0.1.2-rc.1` 静态检查：`headless` profile 存在；内置 `dsh-mcp-client` 支持 `streamable-http`、`headers`、`toolCallTimeoutMs`。运行验证仍待做。

### 4.2 接入前阻塞

1. **3083 重启链**：`start-dsh-dev.cmd` 在 DSH_HOME 根与 checkout 根均缺失，现有 watchdog/restart 脚本不可依赖。接入 profile 前必须核实可控重启/回滚方式；3081 仍不可 kill/重启。
2. **测试服 DSH 版本**：测试服 `0.1.2-rc.1` 与本机 `0.2.1-rc.2` 不同；个人 DSH 实例、MCP 和整理器需要完整运行验证，不能只凭静态兼容检查。
3. **新个人实例/账号**：新专用账号尚未创建；实例名固定 `personal`（不要复用已存在但未活跃的旧 `users/u3`–`u8` 目录），端口 3103。
4. **NInfer 网关**：测试服本机没有 NInfer；公网 `43.136.168.212:5080` 无鉴权返回 401；使用现有 bridge 的 `NINFER_GATEWAY_KEY` 已对 `qwen4-35b-a3b` 实测 HTTP 200（2026-12-21）。仍需把鉴权/模型参数接到专用整理器配置，并完成完整整理任务验证。
5. **测试服 KB 版本化/备份**：`/srv/personal-sag` 当前没有 Git；不能擅自 `git init`，需先确定备份/回滚策略。
6. **历史回填与同步**：当前只导入了 1 个会话；本机当前基线为 1457 个（v3 926、v4 531），本机每小时推送和测试服 daily/weekly 调度都尚未落地。
7. **本机卡片写入**：本机 3083 没有测试服文件写权限；若需本机写 cards，需启用 `D:\DSH-Workspace\personal-sag-local\cards` 并每小时同步，否则由测试服 personal DSH/整理器写入。

### 4.3 下一步接入顺序

1. 完成测试服 DSH `0.1.2-rc.1` 的兼容性验收；新建 `personal` 实例 + 新专用账号/gateway 映射，先不接 SAG，验证可登录。
2. 测试服 NInfer 网关鉴权与一次真实模型调用已验证（HTTP 200）；继续接入专用整理器配置并试跑 DSH headless，不改 3083。
3. 本机做一次性全量会话推送（当前 1457 个）；测试服 raw 导出、索引验证；按需分批提取历史 key。
4. 本机先修复 3083 可控重启；再备份并加入 SSH 隧道、远程 SAG MCP、全局 skill/AGENTS；验证记忆检索，不改 3081。
5. 测试服安装 raw 导入、每日 02:30 key、每周 L3 的 systemd timer/cron；做容量、权限、备份/回滚验收。
6. 确定测试服 KB Git/备份策略；观察本机 NInfer、推送、隧道的可靠性后，再决定自动启停 NInfer 和上传资料扩展。

### 4.4 本机 3083 未来接入片段（未实施）

在完成可控重启验证并备份 `cordis.patch.yml` / `package.json` / `.env` 后，才可加入：

```yaml
- insert:
    - id: mcp-sag-personal
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: sag-personal
        transport: streamable-http
        url: http://127.0.0.1:24786/mcp
        headers:
          Authorization: !!js '`Bearer ${process.env.SAG_PERSONAL_KEY}`'
        toolCallTimeoutMs: 60000
```

注意：

- 本机 `24786` 是 SSH 隧道本地端口，经隧道访问测试服 `24686`；本机不运行个人 SAG。
- `.env` 只在进程启动时加载；`SAG_PERSONAL_KEY` 需要放入 DSH_HOME `.env` 或受控环境；`.env` 当前不存在。
- 检索 `paths` 必须用测试服路径（`/srv/personal-sag/kb/...`），不得用本地 Windows KB 路径。
- 本机 3083 只读/检索；写 cards 需另启用本地 staging + 同步（待确认）。

### 4.5 回滚

- 本机恢复 `cordis.patch.yml` / `package.json` / `AGENTS.md` / `.env` 备份；在可控重启方式验证后重启 3083，确认 `mcp__sag-personal__*` 消失且 3083/3081 正常；不得通过杀 3081 来“回滚”。
- 测试服停止 `sag-wiki-personal.service` 前确认没有其他实例使用其 store；保留 KB/卡片/key/raw/归档，不删除个人内容。
- 测试服禁用/删除 raw 导入、每日 key、每周 L3 的 timer；保留状态/日志用于排查。
- 3083 回滚场景以架构文档第 8 节安全流程为准；不改当前正在运行的 3083/3081。

## 5. 首批种子

原始数据由 raw 导出器按用户要求全量回填：**本机 1457 个现有 v3/v4 会话、全部事件，以及后续测试服 personal DSH 会话**；个人上传资料本期不处理。不再人工导入。

经验卡仍建议从已有记录中人工筛选 15–30 条，先写入 `kb/cards/`，再由整理器生成初始 `kb/key/`（raw 全量回填另行执行）：

- `D:\DSH-Workspace\记忆库\踩坑与教训.md`
- `D:\DSH-Workspace\记忆库\环境与配置.md`、`命令与流程.md`
- `D:\MedAiAssistant 1.0 BS\记忆库\踩坑与教训.md`
- 项目/DSH 相关已定稿文档中的已确认教训

原则：判重、压缩成卡片、保留来源；cards 中的患者信息、密钥、敏感个人内容先剔除/脱敏；不整篇复制。raw 历史全量回填不使用此筛选规则（按 3.4.3/3.11）。

## 6. 安全、隐私与治理

- **数据边界**：个人库存 `raw`（本期仅 DSH 会话，全部事件/全部历史）、`cards`（候选经验卡）、`key`（关键记忆+用户画像）、`workflows`（流程）、`improvements`（改进点）；医疗患者库/院内习惯/指南质控仍独立，不混入。按用户要求 raw 全量入库、暂不做敏感过滤；raw 可能含患者资料/密钥，**当前位于测试服 `/srv/personal-sag`**、SAG 仅回环、不提交 Git、不对外共享（见 3.11）。
- **密钥**：测试服 personal SAG Key 存于 `/srv/personal-sag/secrets`（700/600），模型网关 Key 存于受控 env/文件；本机 DSH 通过 env 提供 `SAG_PERSONAL_KEY`；不进 Git/文档/日志，不回显。
- **回环与权限**：测试服 SAG 仅 `127.0.0.1:24686`；本机 `24786` 只是 SSH 隧道入口；个人库目录限制访问；不建公网入口。
- **隐私边界**：模型参数化；raw 全量、`cards/key` 不复制密钥或患者直接标识；`privacy` 字段不能自动阻止云端检索，严格隔离需拆 KB/Key/实例或本地模型会话。
- **证据保留**：raw 原始 session 副本、raw 投影、卡片/关键记忆/流程/改进点不删除，只标状态/归档；整理器不删除原始数据；冲突裁决记录可追溯。
- **自动变更可回退**：测试服 KB 的 Git/备份策略尚未建立（不能擅自 `git init`）；在建立前，key/workflows/improvements 变更至少保留文件级备份/回滚清单；后续如纳入 Git，再启用提交和 `git revert`。
- **改进点审批**：改进点只生成提案；修改 DSH 系统文件需用户批准并备份/测试/回滚；未批准的提案不能当现有行为。
- **幂等与锁**：同一时间只允许一个整理任务；无新内容时不重复调用模型/不产生空提交。
- **日志最小化**：日志只记路径、计数、hash、错误；不写卡片/raw 正文和密钥。
- **过期/复核**：版本敏感项设置 `review_after`；过期项进入 review 或退役，不无限期当当前事实。

## 7. 验收标准

### 7.1 功能

- [ ] 测试服 personal SAG 只监听 `127.0.0.1:24686`；`search`（`mode: fast`）能检索 `kb/key`、`kb/cards`、`kb/raw`、`kb/workflows`、`kb/improvements`；
- [ ] 本机 3083 经隧道出现 `mcp__sag-personal__search` / `folders`；测试服 personal DSH 经回环出现同一组工具；
- [ ] 测试服 personal DSH 写卡，本机 3083/其他工作区能检索到；本机 3083 写卡需先启用本地 staging（待确认）；
- [ ] 新增 domain 后无需改 SAG 实例/MCP，卡片能被检索、整理器能生成对应 key；
- [ ] 定时整理能生成 key 文档；无变更时幂等；原始卡片/raw 保留；
- [ ] 原始对话：现有全部历史会话（1457 个 v3/v4）完成回填，事件完整、原始文件未改动、失败清单可解释；用已知短语可在 raw 中检索到；
- [ ] 原始对话跨工作区可检索；支持按 session/工作区定位；raw 不进入 Git；
- [ ] 冲突测试：DSH 自动裁决并记录依据；新旧证据可自动取代；证据不足时 key 标「低置信/无可靠结论」，不伪装成事实；
- [ ] 同一主题重复卡片合并，不产生大量重复 key；
- [ ] L3：能从 key 生成 workflows 和 improvements，带来源；DSH 会话能按「怎么做」检索流程；未批准的改进点不被当成现有行为；改进点状态可追踪。

### 7.2 安全/稳定性

- [ ] cards/key 不复制密钥或患者直接标识；raw 按 3.11 为测试服共享环境高敏库、SAG 仅回环、未进入 Git/医疗三库/公网；测试服目录/Key 权限已限制；导出与整理日志不输出正文；模型参数与实际使用模型一致；
- [ ] 未改动/未停止现有医疗 SAG 与 3081；
- [ ] 测试服 personal DSH 与 u1/u2 隔离，经 SSO 可访问；测试服 DSH `0.1.2-rc.1` 的 headless/MCP 兼容性验收通过；3083 重启后正常；3081 代理正常；
- [ ] 整理任务独立运行，失败不影响 3083；可禁用回滚；
- [ ] 改进点未批准前不改变 DSH 系统文件；批准后的系统变更具备备份、测试、回滚记录；
- [ ] profile 回滚演练通过。

### 7.3 效果（试用期）

- 连续 1–2 周观察检索命中、误报、冲突处理结果；按实际调整分类、整理频率、key 文档粒度和流程/改进点更新频率；
- 观察用户画像是否准确、重复错误是否减少、用户纠正次数、流程复用次数、改进点采纳/验证数；
- 效果成立后再评估会话结束自动整理/session.start 自动召回（另行在测试环境验证）。

## 8. 里程碑

| 阶段 | 内容 | 状态（2026-12-21） |
|---|---|---|
| M0 | 本方案与混合架构定稿 | 完成 |
| M1 | 测试服 `/srv/personal-sag`、`sag-personal`、独立 Key、首个会话导入 | 部分完成；当前仅 1 个会话，历史未回填 |
| M2 | 测试服 DSH `0.1.2-rc.1` 兼容性验收；新建 `personal` 实例 + 新账号/gateway 映射；验证 SSO | 未开始 |
| M3 | 测试服 NInfer 网关鉴权/真实模型调用；DSH headless 整理器与 skill | 未开始 |
| M4 | 本机 Windows 每小时推送 + 测试服 raw 导入；全量回填 1457 会话与索引验证 | 未开始 |
| M5 | 本机 3083 可控重启修复、SSH 隧道、远程 MCP、全局 skill/AGENTS 接入 | 未开始 |
| M6 | 测试服每日 02:30 key、每周 L3 timer；KB Git/备份、容量与回滚验收 | 未开始 |
| M7 | 历史 key 分批提取、评估 NInfer 自动启停、后续上传资料扩展 | 未开始 |

顺序说明：本机 3083 的 skill/全局规则必须等 MCP 验证通过后与 profile 一起上线；测试服 personal DSH 与 headless 整理器必须先通过 0.1.2-rc.1 兼容性与 NInfer 鉴权验证；raw 回填、整理器和定时任务在 3083 接入前先以只读/dry-run 验证。测试服 KB 的 Git/备份策略须单独确认，不能擅自 `git init`。

## 9. 待确认项（实施前）

1. **新专用个人账号**：账号 ID、登录凭据/SSO 映射；测试服新建实例固定名 `personal`，不要复用旧 `u3–u8` 目录。
2. **个人 DSH 实例**：对话模型继续用测试平台现有模型还是本地 NInfer；测试服 DSH `0.1.2-rc.1` 是否升级/先兼容验收。
3. **本机 3083 卡片写入**：启用本地 staging + 每小时同步，还是本机只读/搜、卡片由测试服 personal DSH/整理器写入？
4. **测试服容量**：是否为 personal 实例/整理任务提高 `dsh-platform` MemoryMax 或独立 systemd 服务；容量测试。
5. **本机 NInfer 可用性**：整理任务是否前自动启动/结束后停止；测试服网关鉴权与模型调用验证。
6. **测试服 KB 版本化/备份**：是否初始化 Git、备份频率/保留期、回滚方式；当前不得擅自 `git init`。
7. **关键记忆粒度**：按 `domain/topic` 多文档 + `00-key-memory.md` 总览是否合适？是否还要单独的 `MEMORY.md`？
8. **整理器会话隔离**：测试服 DSH headless 使用现有 DSH_HOME 还是独立 DSH_HOME；会话日志清理策略。
9. **历史 raw 的 key 提取**：是否立即对 1457 个历史会话逐批提取关键记忆，还是只对新增会话每日提取、历史按需回填？
10. **raw 默认检索策略**：是否仍只在过去对话/原文/证据时搜 `kb/raw`，还是更频繁参与默认检索？
11. **用户画像范围**：`00-user-profile.md` 记录哪些稳定偏好/隐私边界；是否通过改进点固化为全局规则。
12. **3083 重启窗口**：需确认可控重启/回滚方式与时间窗口；`start-dsh-dev.cmd` 缺失，未解决前不改 profile。

## 10. 关联资料

- [`本地 NInfer-Qwen4 与 DSH-SAG 启动使用手册`](<D:/MedAiAssistant 1.0 BS/doc/服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md>)
- [`开发机 Windows DSH0.2.1 与本地 SAG 平台`](<D:/MedAiAssistant 1.0 BS/doc/服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md>)
- [`SAG-Wiki+DSH 测试环境落地方案`](<D:/MedAiAssistant 1.0 BS/doc/SAG-Wiki+DSH测试环境落地方案-20261219.md>)
- [`患者资料动态进入 SAG-Wiki 机制与候选方案`](<D:/MedAiAssistant 1.0 BS/doc/调研/患者资料动态进入SAG-Wiki机制与候选方案-20261218.md>)
- 项目级 skill：`sag-wiki-retrieval`（医疗三库检索约定；个人库不沿用其患者检索预算）
- 项目级 skill：`pdf-ocr`（扫描版 PDF 转文本；后续上传资料扩展时复用）
- DSH 侧参考：`docs/user/guide/mcp-memory.zh.md`（第三方记忆 MCP 参考配置与验证方法）
- DSH headless 参考（定时整理执行器）：`apps/cli/README.zh.md`、`packages/bundle/headless/README.zh.md`
- DSH 全局 `.env` 加载实现：`packages/boot/app-boot/src/index.ts`
- DSH 会话事件：`packages/extensions/tool-cordis/src/api-catalog.ts`（`session.start` / `session.end`）
- DSH 会话持久化/格式：`packages/session/session-persistence-jsonl/`（`session.vN.jsonl.zstd`）、`packages/session/session-format-v3-to-v4/`（v3→v4）
