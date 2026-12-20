# DSH 个人记忆 SAG-Wiki 与定时整理建设方案

- 日期：2026-12-20
- 版本：v0.3（在 v0.2 个人记忆 SAG 方案上加入原始对话全量归档）
- 状态：方案稿，**未实施**（用户确认先出方案，暂不动手）
- 目标实例：本机 DSH Web，端口 `3083`，`DSH_HOME=C:\Users\Administrator\.dsh-dev`
- 用户要求（2026-12-20）：
  1. **单独为个人建立的 SAG**，可扩展，包含开发相关、个人相关等内容；
  2. Wiki 需要**跨工作区检索**；
  3. **定时自动整理为关键记忆文档**，以解决内容冲突；
  4. 纳入的内容还包括**对话的原始内容**，不是只保留整理后的结果。
- 补充确认（2026-12-20）：
  - 整理器**模型调用做成可配置参数**，后续按情况更换（不锁定云端或本地）；
  - 整理**每日 02:30**；
  - 冲突**由 DSH 分析并自动判断**，不默认等待人工确认；
  - 原始对话保留**全部事件**（含系统提示、推理、工具调用与结果）；
  - **回填全部历史会话**；
  - 第一阶段**不做敏感内容过滤/脱敏**，后续由用户测试本地模型能力后再决定。
- 结论：可行。建议新建独立的 `sag-personal` 实例和独立个人知识库，**不混入患者/指南/习惯三库**；采用「原始对话 `raw` + 经验卡 `cards` + 定时整理出的关键记忆 `key`」三层结构；通过 3083 的全局 MCP 和全局 skill 实现跨工作区检索；定时整理用 Windows 任务计划程序调用 **DSH headless** 分析，模型参数可配置；先隔离验证、备份，再接入 3083。

## 0. 决策摘要

1. 这是**个人专属记忆库**：只服务本机当前用户，不与其他用户、医疗患者库或院内知识库共享。
2. 内容可扩展：开发、个人、协作流程等只是首批 domain；新增 domain 不改 SAG 实例、端口或 MCP 配置。
3. 知识分三层：
   - `raw/`：从 DSH 会话日志导出的**原始对话**（全部事件、全部历史），只读、不摘要，是原始证据；
   - `cards/`：会话写入的**经验卡/记忆卡**，原子、细粒度、保留来源，是整理用的证据层；
   - `key/`：定时整理器生成的**关键记忆文档**，面向主题、去重、冲突已处理，是默认检索层。
4. 写入约束：普通会话**只写 cards**；`raw/` 由导出器自动生成、只读；`key/` 只由整理器写，防止多个会话直接改写关键文档制造新的冲突。
5. 检索约束：默认搜 `kb/key`；需要最新事件或证据时再搜 `kb/cards`、`kb/raw`；`search` 必须 `mode: "fast"`。
6. 冲突处理：由 DSH 定时分析并自动判断；判断依据（验证状态、时效、适用范围、证据强度、项目权威、原始对话）写入裁决记录；旧卡片/原始对话保留，不删除。
7. 跨工作区：KB 放在所有工作区之外，3083 的全局 MCP 和全局 skill 对所有 web 会话生效；项目专属事实仍写回项目 `记忆库/`。
8. 定时整理：Windows 任务计划程序每日 02:30 调用 **DSH headless** 执行整理 skill；不修改 3083、不依赖 3083 常驻。模型调用参数可配置（后续可换本地/云端模型）。
9. 隐私边界：本地 SAG 只保证存储和检索在本机；如果 3083 会话使用云端模型，检索到的内容会进入该会话/模型上下文。模型参数可调，但“实际是否出机”由当次使用的模型决定。
10. 原始对话按用户要求**全量入库、全事件保留、暂不过滤敏感内容**；这会把可能的患者资料/密钥带入本地高敏库。raw 不提交 Git、仅本机使用；模型选择与隔离方式待用户后续测试本地模型后再定。
11. 本方案第一阶段**不做**「自动总结所有会话」：raw 是原样归档，整理器只针对需要沉淀为关键记忆的内容进行分析；不会把每条会话默认注入上下文。

## 1. 问题与目标

### 1.1 现状问题

- DSH 会话默认隔离：会话内的对话、工具调用、踩坑记录不会自动带入下一个会话。
- 仅靠项目 `记忆库/` 的作用域是单个工作区，跨工作区（MedAiAssistant、DSH-Workspace、AiMedTeach 等）无法统一检索。
- 会话原文散落在 `DSH_HOME/sessions` 的 zstd JSONL 中，没有统一检索入口；需要原文时只能翻本地日志。
- 如果让每个会话直接往同一个「记忆文件」追加，时间一长会出现重复、过期、互相矛盾的条目，且无法判断哪条有效。

### 1.2 目标

- 建立**个人唯一的持久记忆库**，可在本机 3083 的所有工作区会话中检索。
- 内容范围可扩展：开发、个人事务、学习、协作偏好等；支持未来新增 domain。
- 原始对话可检索：保留全部事件、全部历史会话原文，支持按工作区/会话定位和检索。
- 保留证据链：每条关键记忆都能追溯到原始对话、经验卡、日期、来源会话/文档和验证状态。
- 通过定时整理，长期保持一份**少重复、少矛盾、可复核的关键记忆文档集**；冲突由 DSH 自动裁决并记录理由。
- 控制成本：默认只检索关键记忆；经验卡和原始对话在需要证据时再检索。

### 1.3 非目标（第一阶段不做）

- 不替代项目 `记忆库/`、代码、文档等事实来源的权威性；这些仍是当前事实的依据。
- 不改动或复用现有医疗 SAG 三库（患者 `24683` / 习惯 `24684` / 指南 `24685`，以及开发机 `24783–24785`）。
- 个人库不接收系统性的患者资料、院内诊断习惯、指南/共识/质控等医疗内容；但按用户要求，raw 全量会话可能偶然包含患者资料/密钥，第一阶段暂不过滤（见 3.11 的风险说明）。
- 不自动删除原始对话/卡片/证据；不静默丢弃冲突内容。
- 不做跨机器、跨用户、公网共享（本机回环使用）。
- 不接诊断批次的 8 工具精简 profile。
- 第一阶段不做会话结束自动总结/自动召回的 DSH 插件；原始对话归档不等于对每条会话自动整理关键记忆。

## 2. 现状核实（2026-12-20）

| 项 | 实测事实 |
|---|---|
| DSH 3083 | 从 `deepseek-harness-dev` 以 `tsx` 源启动，端口 `3083`；DSH 源码版本 `0.2.1-rc.2` |
| DSH_HOME | `C:\Users\Administrator\.dsh-dev` |
| web profile | `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`；当前只有 `mcp-deveco`，**没有** `mcp__sag-*` |
| profile 依赖 | `@deepseek-ai/dsh-mcp-client: 0.2.1-rc.2`；`dsh.profile.patchReload: live` |
| 3081 | 是 `remote-proxy.js` 反向代理到 `127.0.0.1:3083`，**不是 DSH 监听**；不可动 |
| DSH 会话存储 | `C:\Users\Administrator\.dsh-dev\sessions\<编码后的工作区>\<session-id>\session.v3.jsonl.zstd` 或 `session.v4.jsonl.zstd`；2026-12-20 实测共 **1455** 个会话文件、约 **1141.8 MB**（压缩），其中 v3 926 个、v4 529 个；会话 header 含 `id`、`cwd`、`createdAt`、`delegationDepth`、`agentPreset`；事件含 `user/message`、`assistant/message`、`system/message`、`tool/call`、`tool/result`、`assistant/attempt`、`session/title` 等 |
| SAG 版本 | `sag 0.3.11`，CLI 位于 `C:\Users\Administrator\AppData\Roaming\npm\node_modules\@zleap-ai\sag\...` |
| 现有 SAG 端口 | `24683` / `24684` / `24685`（医疗三库）、`24783` / `24784` / `24785`（`D:\medai-dev` 医疗副本），另有临时 `24690` |
| 候选新端口 | `24786`：2026-12-20 实测未被监听 |
| SAG 写入方式 | 写 Markdown 文件 + 文件监听自动索引；手动兜底 `sag add <kb>`（需设置 `SAG_DATA_DIR`）；MCP 只有 `search` / `folders`，没有写工具 |
| SAG 检索 | 每实例 `search` 必须显式 `mode: "fast"`（当前实例未配置 deep 决策模型）；可传 `paths` 限定目录 |
| SAG 0.3.11 已知缺陷 | 非 ASCII 路径的**删除**监听可能失效，删除后仍可检索；历史结论：路径段统一 ASCII slug，中文标题放正文/frontmatter |
| 全局 `.env` 能力 | DSH 启动时按「继承环境 > 调用目录 `.env` > Harness home `.env`」加载；`C:\Users\Administrator\.dsh-dev\.env` 当前不存在；`SAG_PERSONAL_KEY` 不是 `DSH_`/bootstrap 前缀，可由 home `.env` 提供（源码：`packages/boot/app-boot/src/index.ts` 的 `loadLayeredEnv`） |
| 3083 重启链 | `restart-dsh-dev.ps1` 与 `watchdog-launch-dev.cmd` 仍引用 `start-dsh-dev.cmd`，但该脚本在 DSH_HOME 根与 checkout 根均不存在；仅在 `C:\Users\Administrator\.dsh-dev\backup-port-switch-20260911-104454\` 有旧副本（端口还是 3081）。当前 3083 由 tsx 源直接运行，父进程已不在。**接入前必须核实可控的重启/回滚方式，不能直接依赖现有 watchdog 链。** |
| 定时执行基础设施 | 本机已有 `D:\tools\node-v22.23.2-win-x64\node.exe`；Windows 任务计划程序可用（`schtasks.exe`） |

补充：DSH 源码已有 `session.start` / `session.end` 等事件钩子，可作为以后自动写卡/召回的基础；本方案不依赖它们。

## 3. 总体设计

### 3.1 架构与分层

```
DSH 会话日志（DSH_HOME/sessions，session.v3/v4.jsonl.zstd）
        │ raw exporter（定时，不调用模型）
        ▼
   kb/raw/（原始对话，全部事件，只读） ───────────────┐
                                                      │
会话 A ── write/edit ──► kb/cards/（经验卡） ────────┤
                                                      │
定时整理（DSH headless）──────────────────────────────┴─► kb/key/（关键记忆）
                                                      │
                                                      ▼
                                   SAG sag-personal（127.0.0.1:24786）
                                                      │ MCP search
                                                      ▼
                                         会话 B（跨工作区检索）
```

职责：

- **raw/**：DSH 原始对话（全部事件、全部历史），只读；由导出器生成，不摘要、不删改。
- **cards/**：会话写入的经验卡，记录「谁、何时、在什么环境、验证了什么」；允许追加和修正状态。
- **key/**：整理器产出的关键记忆；默认只读，不鼓励普通会话手改。
- **review/**：冲突裁决记录、低置信项和证据审计，放在 KB 之外，不被默认检索。
- **archive/**：已退役的卡片/文档；`archive/sessions/` 保存原始 session 文件副本，保留历史但不再进入默认检索。
- **SAG**：对 `kb/`（key + cards + raw）只建索引和检索，不做去重、判断或内容治理。
- **raw exporter**：从 DSH 会话日志导出原始对话和元数据；确定性脚本，不调用模型。
- **项目 `记忆库/`**：项目事实继续由项目维护；个人库可以引用，不重复全文。

### 3.2 实例与数据根（推荐）

| 项 | 建议值 |
|---|---|
| SAG serverName | `sag-personal` |
| 监听 | `127.0.0.1:24786` |
| API Key 环境变量 | `SAG_PERSONAL_KEY` |
| 数据根 | `D:\DSH-Workspace\personal-sag` |
| KB 根目录 | `D:\DSH-Workspace\personal-sag\kb` |
| SAG store | `D:\DSH-Workspace\personal-sag\instances\personal\store` |
| 整理脚本 | `D:\DSH-Workspace\personal-sag\scripts\` |
| 整理状态/锁 | `D:\DSH-Workspace\personal-sag\state\` |
| 日志 | `D:\DSH-Workspace\personal-sag\logs\` |
| 密钥暂存 | `D:\DSH-Workspace\personal-sag\secrets\`（必须 `.gitignore`） |

选择 `D:\DSH-Workspace\personal-sag\`：

- 在已存在的 `D:\DSH-Workspace` 本地 Git 仓库内，卡片和关键记忆可版本化；
- 路径全 ASCII，规避 SAG 0.3.11 非 ASCII 删除监听问题；
- 与项目工作区、`D:\medai-dev\sag-wiki`、`D:\medkb` 分离；跨工作区时使用绝对路径，不依赖任何项目的 cwd。

需要在该仓库 `.gitignore` 中排除：`personal-sag/instances/*/store/`、`personal-sag/logs/`、`personal-sag/secrets/`、`personal-sag/state/`、`personal-sag/kb/raw/`、`personal-sag/archive/sessions/`。脚本、taxonomy、review、cards、key 可以提交；**原始对话（raw）和原始 session 副本不提交 Git**（体积大且可能含敏感信息）。

> 备选：若不愿放在 `D:\DSH-Workspace` 仓库，可把根目录改到 `C:\Users\Administrator\.dsh-dev\personal-sag`；代价是失去现成的 Git 版本化，需要另做备份。默认采用前者。

### 3.3 目录、domain 与可扩展性

```
D:\DSH-Workspace\personal-sag\
├─ kb\                                   # SAG 索引根
│  ├─ 00-index.md                        # 人工入口；指向 key、cards、raw
│  ├─ taxonomy.yaml                      # domain 定义/说明，可扩展
│  ├─ raw\                               # 原始对话（全部事件、全部历史，只读；不提交 Git）
│  │  └─ sessions\<workspace-slug>\<YYYYMMDD>-<session-id>.md  # 可检索投影
│  ├─ cards\                             # 经验卡（证据层）
│  │  ├─ development\                    # 开发/工具/项目工程
│  │  │  ├─ dsh\
│  │  │  └─ medaiassistant\
│  │  ├─ personal\                       # 个人事务、偏好、个人项目
│  │  └─ workflow\                       # 协作方式、文档/交付约定
│  └─ key\                               # 关键记忆（整理器生成，默认检索层）
│     ├─ 00-key-memory.md                # 精简总览（只放高价值、当前有效项）
│     ├─ development\
│     └─ personal\
├─ review\                               # 冲突裁决/低置信记录（不参与默认检索）
├─ archive\
│  ├─ sessions\                          # 原始 session 文件字节副本（不提交 Git）
│  └─ ...                                # 退役卡片/文档
├─ scripts\                              # 导出/整理脚本、校验、测试
├─ state\                                # 锁、manifest、last-run（不提交）
├─ instances\personal\store\             # SAG 数据（不提交）
├─ logs\                                 # 运行日志（不提交）
└─ secrets\                              # 密钥（不提交）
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
| `workflow` | 协作与交付约定 | 回复语言、文件命名、提交规则、审阅流程 |

新增 domain（如 `learning`、`health`、`finance`）不需要改变架构；但涉及敏感个人数据时，先看 3.11 隐私边界。

### 3.4 原始对话（raw）层

用户要求把**对话原文**也纳入个人 SAG，并且明确选择：

- 保留**全部事件**，包括用户/助手消息、系统提示、推理内容、工具调用与工具结果；
- 回填**全部历史会话**；
- 第一阶段**不做敏感内容过滤/脱敏**；后续由用户测试本地模型能力。

原始对话与整理后的卡片/关键记忆并存，raw 是原始证据层，不是摘要。

#### 3.4.1 来源与范围

- 源：`C:\Users\Administrator\.dsh-dev\sessions\<编码后的工作区>\<session-id>/session.v3.jsonl.zstd` 或 `session.v4.jsonl.zstd`。
  - 2026-12-20 实测：共 **1455** 个会话文件，约 **1141.8 MB**（zstd 压缩）；其中 v3 为 926 个、v4 为 529 个。
- 范围：`DSH_HOME/sessions` 下的全部本机会话、全部工作区；包括 `delegationDepth > 0` 的子会话（用 frontmatter 标记，便于以后过滤）。
- 源文件只读，不修改；导出器遇到不支持的格式/损坏文件时记录清单，不静默丢弃。
- 只覆盖本机 `DSH_HOME` 下的 3083 会话；测试服 DSH、其他机器的会话不在本期。

#### 3.4.2 双份存储：原始字节 + 可检索投影

**A. 原始归档（exact raw）**

- 路径：`archive/sessions/<workspace-slug>/<session-id>/session.v3|v4.jsonl.zstd`
- 保存源文件副本（或内容哈希校验后的副本），保证原始事件字节可追溯；不进入 Git（体积大、可能含敏感信息）。
- 这是所有事件的最终事实来源；任何时候都不由 agent 改写、不删除。

**B. SAG 可检索投影**

- 路径：`kb/raw/sessions/<workspace-slug>/<YYYYMMDD>-<session-id>.md`
- 从原始日志逐事件生成，**不摘要、不改写正文**；保留事件顺序、`seq`、`time`、事件类型和角色。
- 包含全部事件类型：`session`、`system/message`、`user/message`、`assistant/message`（含 reasoning/text 块）、`assistant/attempt`、`tool/call`、`tool/result`、`session/title`、`request/header`、`request/context`、`turn/start`、`turn/end` 等。
- 文本按原样保留；结构化事件（工具调用/结果、系统提示等）用 JSON 代码块保留；图片/附件等二进制内容以原路径或哈希引用，原始字节仍在 A 中。
- 单会话文档过大时，只在事件边界切分为 `...-part01.md`、`...-part02.md`；不截断、不总结，顺序和事件 ID 保持可还原。
- SAG 索引 `kb/raw/`；文件监听未覆盖时用 `sag add` 兜底。

示例 frontmatter（`kb/raw/...`）：

```markdown
---
source: dsh-session
session_id: 79a590b2-1614-455c-af1e-638b29f47c08
session_title: <从 session/title 事件取；无标题则留空>
workspace: D:\DSH-Workspace
cwd: D:\DSH-Workspace
created_at: 2026-12-20T...
delegation_depth: 0
agent_preset: <header.agentPreset>
log_format: v4
event_count: 24
raw_archive: archive/sessions/.../session.v4.jsonl.zstd
privacy: local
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
- 首次运行：按用户选择**全量回填现有 1455 个历史会话**；先做 `--dry-run` 统计解压/投影体积与失败清单，分批执行，避免一次性阻塞或耗尽磁盘。
- 增量运行：按源文件哈希/大小/修改时间判断新增或变化；源文件变化则重新生成投影，A 的旧版本保留或按保留策略归档。
- 活动会话：读取正在写入的 zstd 可能遇到不完整帧；导出器应只消费可完整解析的事件，失败后下一轮重试，不修改源文件。当前会话可在后续轮次补齐。
- 原始对话导出不调用模型；可以独立高频运行（建议每 30 分钟或每小时，具体待确认），关键记忆整理仍按已确认的每日 02:30。
- 全量回填后需检查：会话数、事件数、格式版本覆盖（v3/v4）、失败清单、总磁盘占用、SAG 索引是否 ready。
- **原始对话全量入库按用户要求暂不做敏感过滤**：raw 可能包含患者资料、密钥、个人信息，必须仅在本机、回环使用；raw 文件不提交 Git、不进入医疗三库。后续用户测试本地模型后，再决定模型/检索的隔离方式（见 3.11）。

#### 3.4.4 在记忆体系中的位置

- `raw/`：原始对话（全部事件、全部历史），SAG 可检索；只读，不由会话直接修改。
- `cards/`：会话写入的经验卡/记忆卡（证据层，便于快速引用和整理）。
- `key/`：DSH 整理出的关键记忆（默认检索层）。
- 冲突裁决时，DSH 可以把 raw 作为原始证据读取；raw 本身不删除、不覆盖。
- 会话侧只在明确需要原文/证据时检索 raw，避免默认上下文被大段原文淹没。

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
2. 用文件工具写入 `kb/cards/<domain>/`，内容按 3.5；
3. 如果新卡是 `privacy: local`，注意“写到本地”不等于“内容没进过云端模型”；当前会话模型若是云端，相关内容已经在其上下文中。后续整理和检索的隐私边界见 3.11；
4. 新卡写入后 SAG 会自动索引；但默认只检索 key，未整理的新卡需要时再搜 `kb/cards`，或手动/等待定时整理；
5. 不直接改写 `kb/key/`；需要修订时通过新卡片 + 整理器合并；
6. 不修改 `kb/raw/` 和 `archive/sessions/`（由导出器维护）；
7. 同步更新该项目 `记忆库/` 中属于项目事实的部分。

### 3.7 检索流程

入口：`mcp__sag-personal__search`、`mcp__sag-personal__folders`。

默认检索：

1. 先用 `paths: ["D:\\DSH-Workspace\\personal-sag\\kb\\key"]` 搜关键记忆；`mode: "fast"`，`limit` 建议 5–8；
2. 找不到、或需要证据/最新事件时，再搜 `paths: ["D:\\DSH-Workspace\\personal-sag\\kb\\cards"]`；
3. 用户问的是过去对话原文、系统提示、推理过程、工具轨迹或具体措辞时，搜 `paths: ["D:\\DSH-Workspace\\personal-sag\\kb\\raw"]`；能按工作区/会话/日期缩小范围时优先缩小；
4. 根目录确认最多一次；不要反复遍历目录；每个任务最多 2–3 次检索；raw 结果可能很长，`limit` 取下限，先读命中的片段；
5. 没有 MCP 或 SAG 不可用时，退回读 `kb/00-index.md` + `grep` `kb/key` / `kb/cards` / `kb/raw`。

使用原则：

- `raw/` 是原始对话（全部事件），`cards/` 是经验提炼，`key/` 是整理后的默认依据。三者都可能不一致，尤其在新会话/新卡尚未整理时。
- 发现 key 与 cards、raw 或当前环境矛盾时，以当前验证为准，并把矛盾写进新卡，等整理器更新 key。
- 引用时写卡片/key 文档的 `id` 和日期；引用原文时写 session id、event seq 和原始日志路径。不要把旧 key 当当前事实，执行前仍需核对环境。
- 检索到 `privacy: local` 内容时，要考虑当前会话模型是否在云端，见 3.11。
- raw 含系统提示/推理/工具结果，检索结果可能包含非对话文本；不要把 raw 命中当成已确认事实，必须结合当前环境核对。
- 不得用个人库替代医疗 SAG 三库的临床检索。

### 3.8 DSH 侧：skill + 全局规则

MVP 需要：

1. 在 `C:\Users\Administrator\.dsh-dev\skills\` 新建全局 skill（建议名 `personal-sag-wiki`）：
   - 工具名与 `mode: "fast"`；
   - 默认搜 key，必要时搜 cards；问原始对话/原文时搜 raw；
   - 写入 cards 的格式、domain 扩展、privacy 规则；
   - 不得直接改 key/raw；发现冲突写卡片；
   - 检索预算和验证要求；
   - 与项目 `记忆库/` 的边界。
2. 在 `C:\Users\Administrator\.dsh-dev\AGENTS.md` 增加精简条目（先备份）：

```text
## 个人记忆 SAG-Wiki
- 根目录：D:\DSH-Workspace\personal-sag\kb；默认检索 kb\key，证据检索 kb\cards，原始对话检索 kb\raw。
- 新任务开始、涉及 DSH 插件/升级/配置/启动、部署、已知易错点或用户说“之前/上次”时，先按 skill `personal-sag-wiki` 检索（SAG search 必须 mode: fast）。
- 会话中验证了可复用教训时，按 skill 写入 kb\cards；不要直接改 kb\key 或 kb\raw；不记录密钥、患者信息和一次性临时细节。
```

说明：全局 `.env` 与 skill 在当前 3083 的 DSH_HOME 内；安装并验证 MCP 后，3083 的所有 web 会话会加载。**skill/全局规则不得早于 MCP 上线，否则会引导会话调用不存在的工具。**

### 3.9 定时整理与关键记忆文档

#### 3.9.1 目标

把 `kb/cards/` 的经验卡和新增/变化的 `kb/raw/` 原始对话作为输入，定期整理为：
- 去重、合并、冲突裁决后的**关键记忆文档**（`kb/key/`）；
- 冲突裁决与低置信记录（`review/`）。

关键记忆文档不是一次把所有卡片/对话重写成一个大文件，而是**按 domain/topic 组织的文档集 + 一个简短总览**，便于扩展、检索和逐页复核。raw 是完整原始证据，不会被摘要替换。

#### 3.9.2 调度方式

- 使用 Windows 任务计划程序（与 DSH 自身的 `dsh-*` 任务分开命名，如 `DSH-Personal-SAG-Consolidate`）。
- 不使用 DSH 的会话级 schedule 工具（依赖会话/宿主存活，不适合无人值守整理）。
- **已确认每日 `02:30` 运行**（可配置）；开启「错过计划则尽快运行」。
- 原始对话导出另设轻量任务（不调用模型），建议每 30 分钟或每小时（具体待确认）；整理包装脚本运行前会再执行一次 raw 导出，确保最新会话可用。
- 调度执行一个包装脚本（PowerShell/cmd）；包装脚本调用 **DSH headless** 一次性任务做分析，再用校验/落盘脚本应用结果。
- DSH headless 使用专用 profile/patch 和整理 skill，不加载 3083 的 web profile；没有 HTTP 监听端口。
- **不修改 3083、不需要 3083 在线**；整理器只读写 `D:\DSH-Workspace\personal-sag\`，SAG 监听文件变化后更新索引。
- 失败/模型不可用只记日志，不自动切换模型；下一次或人工重跑。
- 任务应带锁文件，避免与手动整理并发；运行状态、manifest 放 `state/`，日志放 `logs/`，不提交。

#### 3.9.3 整理引擎：DSH headless 分析 + 校验落盘

已确认由 DSH 分析并自动判断冲突。首版设计：

- Windows 任务计划程序调用包装脚本 `scripts/run-consolidation.ps1`；
- 包装脚本先执行原始对话导出（确定性、无模型，见 3.4），再调用 DSH 的 headless 一次性任务：
  `dsh --profile headless --patch <专用 patch> "<整理任务>"`（以本机实际可执行入口为准；当前 checkout 可用 `pnpm dsh --profile headless ...` 验证）；
- 使用专用整理 skill（建议名 `personal-memory-consolidation`）：读取 `kb/cards/`、`kb/raw/` 的新增/变化、现有 `kb/key/`、`state/manifest`，按规则分析冲突并生成结构化提案（key 文档、裁决理由、来源卡片 ID 或 raw session/event、置信度）；
- DSH 把提案写入 `state/proposals/<timestamp>.json`（或等价文件）；**提案不直接进入 KB**；
- 校验/落盘脚本检查：来源卡片/raw 引用存在、格式正确、写入路径受限；通过后原子写入 `key/`、`review/`、`state/`，必要时本地 commit；
- 无变更时不调用 DSH；失败/模型不可用只记日志，不自动切换模型；
- **模型调用参数可配置**：provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中放在专用 patch/env 配置中；后续换本地/云端模型只改参数，不改 KB 结构或整理 skill。首版默认值在实施时确定（当前先沿用可用的 DSH 模型配置约定）。
- DSH headless 会产生本机持久化会话日志；使用专用 profile/DSH_HOME 或制定清理策略，避免和 3083 会话混用；模型为云端时 cards/raw 内容会出机，为本地时不出机。
- 备选：独立 Node.js 脚本直接调用模型，仅作为 DSH headless 不可用时的后备；不作为首版主路径。

**“调用 DSH”不等于“调用 3083”**：整理器不访问 3083 端口，不依赖 3083 进程在线，也不新建 web 会话；它是由 Windows 任务计划程序启动的独立 `dsh --profile headless` 一次性进程（无 HTTP 监听端口，任务完即退出）。模型请求从该进程按配置发起，不经过 3083。它只读取 `personal-sag` 下的卡片、raw 投影与 key 文件；当前 3083 会话中尚未被 raw 导出器写入的对话内容，整理器看不到。若共用 DSH_HOME，它会共享全局 `AGENTS.md`、skills、`.env` 和会话存储；如要完全隔离，用专用 DSH_HOME（见第 9 节）。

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
6. 更新 manifest、`kb/00-index.md`、`kb/key/00-key-memory.md`；记录本次变更摘要（不记录敏感正文到日志）。
7. 若仓库有变化，按项目规则做本地 commit（不 push）；提交信息注明「整理个人记忆 key/review」。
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

`kb/key/00-key-memory.md` 仅保留最重要的当前有效项，作为快速入口；不应无限增长。`kb/00-index.md` 列出 key 主题、卡片数量、最近整理时间和低置信项。

#### 3.9.7 冲突裁决记录与审计

- `review/conflicts-<YYYYMMDD>.md` 记录冲突双方卡片、日期、适用范围、DSH 裁决结论、理由、置信度和证据缺口；
- `review/` 在 KB 根之外，默认不参与 SAG 检索；
- 默认由 DSH 自动裁决；用户后续发现误判时，用新卡片记录修正证据，下一次整理自动收敛；
- 低置信/证据不足项保留记录，不阻塞整理；过期/解决后移到 `archive/` 或更新状态。

### 3.10 跨工作区检索

- 个人 SAG 不放在任何项目工作区内，路径固定为 `D:\DSH-Workspace\personal-sag\kb`；
- 3083 的 web profile 全局挂载 `sag-personal` MCP，所有本机工作区会话都出现同一组工具；
- 全局 skill/全局指令引用绝对路径，不依赖当前 cwd；
- `key`、`cards`、`raw` 都在同一 KB 中；跨工作区可检索三层内容，raw 可按工作区/会话/日期收窄；
- 项目自己已有 `记忆库/` 的继续保留：项目事实写项目，跨工作区通用经验写个人库；个人卡可以链接到项目记忆，避免复制全文；
- 会话在 MedAiAssistant 写入卡片，在 `D:\DSH-Workspace` 或 AiMedTeach 的新会话也能检索到同一个库（验收项）；raw 的原始对话同理；
- 第一阶段范围是**本机 3083 的所有 web 会话**。测试服 DSH（100.66.1.4）、其他机器、headless 诊断桥接实例不会自动获得该工具；若要跨机器使用，需要另做网络暴露、鉴权和隔离方案，不在本期。

### 3.11 隐私边界（按用户当前决定：raw 暂不过滤）

- 用户明确：第一阶段原始对话全量入库（全部事件、全部历史），**暂不做敏感内容过滤/脱敏**；后续再测试本地模型能力并决定隔离方式。
- 风险：raw 可能包含患者资料、密钥、个人信息。raw 仅在本机回环使用，**不提交 Git、不进入医疗三库、不对外共享**；这是用户明确接受的风险。
- 模型调用参数化：整理器的 provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中配置，后续换本地/云端模型只改参数；方案本身不锁定某种模型。
- SAG 监听回环、资料在本机，不等于内容不会被发送到云端：**检索命中后，内容会进入当前会话的模型上下文**。实际是否出机由当次使用的模型决定——云端=出机，本地=不出机。
- 3083 会话的模型由 web profile 决定；只改整理器模型不会改变 3083 会话的隐私边界。后续要严格本地，需要同时调整会话模型/挂载和整理器参数。
- `privacy: internal | local` 只是元数据；**SAG/MCP 的 `search` 没有按 frontmatter 的 privacy 过滤能力**。若要做严格隔离，仍需拆分 KB/Key/实例或只接本地模型会话，这不是单靠一个模型参数能实现的。
- 派生 `cards` / `key` 仍尽量不要复制密钥、token、患者直接标识等敏感原文；原始证据保留在 `raw`。医疗患者资料、院内习惯、指南/共识/质控不进入个人库的派生记忆。
- 个人库即使在本机也建议限制文件权限；不提交 `secrets/`、`state/`、`store/`、日志、`raw/`、`archive/sessions/`。

建议的模型参数与隐私取舍由后续配置决定，不改变知识库结构；用户计划后续测试本地模型，届时再评估 raw 的严格本地隔离。

## 4. 接入 3083 与部署计划（实施时执行）

### 4.0 前置检查

- 备份：
  - `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`
  - `C:\Users\Administrator\.dsh-dev\profiles\web\package.json`
  - `C:\Users\Administrator\.dsh-dev\AGENTS.md`（若改动）
  - `C:\Users\Administrator\.dsh-dev\.env`（若已有）
- 核实并修复 3083 的可控重启方式：现有 `start-dsh-dev.cmd` 缺失，不能依赖 watchdog；**此项未解决前不修改 3083 profile**。
- 确认 `24786` 空闲，现有医疗 SAG 实例不受影响。
- 按规则先在测试环境 DSH 做 MCP 隔离验证（见 4.2），不要在 3083 直接试错。

### 4.1 建立个人 KB 与 SAG 实例（本机）

1. 按 3.3 建目录、`taxonomy.yaml`、模板、初始 `cards/`；
2. 建立独立 store，添加 KB、启动回环 API；
3. 创建只允许个人 KB 范围的 Key，存入受保护文件并写入 `C:\Users\Administrator\.dsh-dev\.env`（`SAG_PERSONAL_KEY=...`），不打印、不提交；
4. 运行 raw 导出器 `--dry-run` 评估 1455 个历史会话/1.14GB 的解压与投影体积；按用户选择**全量回填 v3/v4 全部历史会话**，生成 `kb/raw/` 与 `archive/sessions/`；再确认 SAG 索引和失败清单。

```powershell
$sag = 'C:\Users\Administrator\AppData\Roaming\npm\node_modules\@zleap-ai\sag\native\win32-x64\sag.exe'
$kb  = 'D:\DSH-Workspace\personal-sag\kb'
$store = 'D:\DSH-Workspace\personal-sag\instances\personal\store'

$env:SAG_DATA_DIR = $store
& $sag add $kb
& $sag api start --host 127.0.0.1 --port 24786

# 输出含密钥，不开日志/不进 Git
& $sag api key create --name dsh-personal --path $kb --json
```

确认：`sag api status` 显示 MCP 地址；MCP 地址预期为 `http://127.0.0.1:24786/mcp`；`search` 使用 `mode: "fast"`。

### 4.2 隔离验证（按 DSH 插件变更规则）

- 首选测试环境 DSH（`100.66.1.4:3200`）加临时 SAG 个人实例/测试 KB，验证：
  - `@deepseek-ai/dsh-mcp-client` 0.2.1-rc.2 能发现 `mcp__sag-personal__search` / `folders`；
  - `search`（`mode: fast`）能返回测试文档；跨目录 `paths` 生效；
  - 鉴权失败、MCP 缺失、`decision_not_configured` 等异常能观察到。
- 验证后删除临时实例/测试数据。
- 本机遵守 2026-12-19 规则：不另起本地 DSH 开发/测试实例；如确需本机隔离实例，需另行明确授权。

### 4.3 给 3083 web profile 加 MCP

在 `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml` 增加（先备份）：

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

- `.env` 只在进程启动时加载；`patchReload: live` 能热加载 profile，但首次接入仍需一次经核实的 3083 重启。
- 确认项目层 `.env` 没有同名变量覆盖 home `.env`（当前 checkout 无 `.env`）。
- 不改现有 `mcp-deveco` 条目；不接医疗 profile / 诊断 8 工具 profile。

### 4.4 接入后的验证

1. 3083 健康；3081 代理仍可访问（3081 不得 kill/重启）。
2. 新建会话出现 `mcp__sag-personal__search` / `folders`；`search` 带 `mode: "fast"` 命中测试文档。
3. 跨工作区：在 MedAiAssistant 会话写唯一测试卡；在另一个工作区会话检索命中；测试后移入 `archive` 并清理。
4. raw 回填：v3/v4 历史会话数/事件数与预期一致，失败清单可解释；用已知短语检索 raw 命中；原始 session 文件未被修改；raw 未进入 Git。
5. 现有医疗 SAG 实例 24683–24685、24783–24785 未受影响。
6. cards/key 不复制密钥或患者直接标识；raw 按 3.11 为本地高敏库、未对外共享。

### 4.5 安装定时任务（原始对话导出 + 关键记忆整理）

1. 先以 `--dry-run` 方式验证 raw 导出器和整理器：只输出拟变更，不写 key/review；
2. 手动完成一次全量历史 raw 回填（见 4.1），再手动跑一次整理；检查 key 文档、review、manifest、日志，以及 DSH headless 的提案是否符合结构；
3. 注册 raw 导出任务（建议每 30 分钟/小时，不调用模型，具体频率待确认）；注册每日整理任务（02:30，错过则尽快）；运行身份为当前用户，路径使用绝对路径；
4. 整理包装脚本负责设置 `PATH`/`DSH_HOME`、先执行 raw 导出、调用当前 DSH 的 headless 入口（使用专用 profile/patch），再调用校验/落盘脚本；具体命令在实施时用本机 `pnpm dsh --profile headless --help` 核实；
5. 任务名称与现有 `dsh-*` 任务区分；确认 `State` 为 Ready/Running；
6. 第二天检查：raw 是否覆盖新会话、是否只处理新增内容、无变更时是否不调用 DSH/模型、是否产生无意义的 Git 提交；
7. 停止/禁用任务不会影响 3083；导出器/整理器失败不影响 3083。

参考（实施时再按实际确认；raw 导出频率可以调整）：

```powershell
$rawAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument '-NoProfile -ExecutionPolicy Bypass -File "D:\DSH-Workspace\personal-sag\scripts\run-raw-export.ps1"' `
  -WorkingDirectory 'D:\DSH-Workspace\personal-sag'
# 建议每 30 分钟/小时，具体触发器实施时定；不调用模型
$rawTrigger = New-ScheduledTaskTrigger -Daily -At 00:05
Register-ScheduledTask -TaskName 'DSH-Personal-SAG-RawExport' -Action $rawAction -Trigger $rawTrigger

$consolidateAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument '-NoProfile -ExecutionPolicy Bypass -File "D:\DSH-Workspace\personal-sag\scripts\run-consolidation.ps1"' `
  -WorkingDirectory 'D:\DSH-Workspace\personal-sag'
$consolidateTrigger = New-ScheduledTaskTrigger -Daily -At 02:30
Register-ScheduledTask -TaskName 'DSH-Personal-SAG-Consolidate' -Action $consolidateAction -Trigger $consolidateTrigger
```

（示例里的 RawExport 触发器只是占位，需按选定的 30 分钟/小时频率配置；计划任务设置需按本机权限/用户配置，建议加锁、日志、失败告警；DSH headless 的会话日志和模型参数按 3.9.3/3.11 管理；不要改 3083。）

### 4.6 回滚

- 恢复 `cordis.patch.yml` / `package.json` 备份，必要时恢复 `AGENTS.md` 与 `.env`；
- 重启 3083，确认 `mcp__sag-personal__*` 消失且 3083/3081 正常；
- 禁用或删除计划任务 `DSH-Personal-SAG-RawExport` 与 `DSH-Personal-SAG-Consolidate`；
- 停 SAG 实例前确认没有其他实例使用该 store；保留 KB/卡片/关键文档/raw 原始对话，不删除个人内容。

## 5. 首批种子

原始对话由 raw 导出器按用户要求全量回填（全部 1455 个现有 v3/v4 会话、全部事件），不再人工导入。

经验卡仍建议从已有记录中人工筛选 15–30 条，先写入 `kb/cards/`，再由整理器生成初始 `kb/key/`（raw 全量回填另行执行）：

- `D:\DSH-Workspace\记忆库\踩坑与教训.md`
- `D:\DSH-Workspace\记忆库\环境与配置.md`、`命令与流程.md`
- `D:\MedAiAssistant 1.0 BS\记忆库\踩坑与教训.md`
- 项目/DSH 相关已定稿文档中的已确认教训

原则：判重、压缩成卡片、保留来源；cards 中的患者信息、密钥、敏感个人内容先剔除/脱敏；不整篇复制。raw 历史全量回填不使用此筛选规则（按 3.4.3/3.11）。

## 6. 安全、隐私与治理

- **数据边界**：个人库存 `raw`（全量原始对话，全部事件+全部历史）、`cards`（经验卡）、`key`（关键记忆）；医疗患者库/院内习惯/指南质控仍独立，不混入。按用户要求 raw 全量入库、暂不做敏感过滤；raw 可能含患者资料/密钥，仅本机回环、不提交 Git、不对外共享（见 3.11）。
- **密钥**：SAG Key 和模型 API Key 仅存本机受限文件或环境变量，不进 Git/文档/日志，不回显。
- **回环与权限**：SAG 仅 `127.0.0.1:24786`；个人库目录限制访问；不建公网入口。
- **隐私边界**：模型参数化；raw 全量、`cards/key` 不复制密钥或患者直接标识；`privacy` 字段不能自动阻止云端检索，严格隔离需拆 KB/Key/实例或本地模型会话。
- **证据保留**：raw 原始 session 副本、raw 投影、卡片/关键记忆不删除，只标状态/归档；整理器不删除原始对话或卡片；冲突裁决记录可追溯。
- **自动变更可回退**：key 文档变更写 Git；提交信息说明整理；可 `git revert`。
- **幂等与锁**：同一时间只允许一个整理任务；无新内容时不重复调用模型/不产生空提交。
- **日志最小化**：日志只记路径、计数、hash、错误；不写卡片正文和密钥。
- **过期/复核**：版本敏感项设置 `review_after`；过期项进入 review 或退役，不无限期当当前事实。

## 7. 验收标准

### 7.1 功能

- [ ] 个人 SAG 只监听 `127.0.0.1:24786`；`search`（`mode: fast`）能检索 `kb/key`、`kb/cards`、`kb/raw`；
- [ ] 3083 新会话出现 `mcp__sag-personal__search` / `folders`；
- [ ] 会话 A（MedAiAssistant）写卡，会话 B（其他工作区）能检索到；
- [ ] 新增 domain 后无需改 SAG 实例/MCP，卡片能被检索、整理器能生成对应 key；
- [ ] 定时整理能生成 key 文档；无变更时幂等；原始卡片/raw 保留；
- [ ] 原始对话：现有全部历史会话（1455 个 v3/v4）完成回填，事件完整、原始文件未改动、失败清单可解释；用已知短语可在 raw 中检索到；
- [ ] 原始对话跨工作区可检索；支持按 session/工作区定位；raw 不进入 Git；
- [ ] 冲突测试：DSH 自动裁决并记录依据；新旧证据可自动取代；证据不足时 key 标「低置信/无可靠结论」，不伪装成事实；
- [ ] 同一主题重复卡片合并，不产生大量重复 key。

### 7.2 安全/稳定性

- [ ] cards/key 不复制密钥或患者直接标识；raw 按 3.11 为本地高敏库、未进入 Git/医疗三库/公网；导出与整理日志不输出正文；模型参数与实际使用模型一致；
- [ ] 未改动/未停止现有医疗 SAG 与 3081；
- [ ] 3083 重启后正常；3081 代理正常；
- [ ] 整理任务独立运行，失败不影响 3083；可禁用回滚；
- [ ] profile 回滚演练通过。

### 7.3 效果（试用期）

- 连续 1–2 周观察检索命中、误报、冲突处理结果；按实际调整分类、整理频率和 key 文档粒度；
- 效果成立后再评估会话结束自动整理/session.start 自动召回（另行在测试环境验证）。

## 8. 里程碑

| 阶段 | 内容 | 是否改 3083 |
|---|---|---|
| M0 | 本方案（当前） | 否 |
| M1 | 建 `personal-sag` 目录、taxonomy、卡片模板、种子卡片；写 raw 导出器（v3/v4）、DSH headless 整理 skill/专用 profile、包装脚本与校验落盘脚本，并 dry-run/测试 | 否 |
| M2 | 建 `sag-personal` 实例与 Key；全量回填 1455 个历史会话到 raw；本机手动检索验证 | 否（新增独立服务） |
| M3 | 测试环境 DSH 隔离验证 MCP 接入 | 否（测试服） |
| M4 | 备份后添加 skill、全局 `AGENTS.md`、3083 web profile MCP，重启并验证跨工作区 | 是 |
| M5 | 安装 raw 导出+每日整理任务，运行第一次整理，验证 key/review/幂等/回滚 | 否（独立任务） |
| M6 | 试用治理，评估后续自动召回/自动写卡；是否对全量历史 raw 逐批做 key 提取 | 否（后续方案） |

顺序说明：skill/全局规则必须等 MCP 验证通过后与 profile 一起上线；raw 导出/回填、整理器和计划任务可在 3083 接入前先以只读/dry-run 验证。

## 9. 待确认项（实施前）

1. **整理器模型默认值**：首版用哪个 provider/model/baseURL/密钥来源？后续可改参数；默认是否允许个人内容进入该模型？
2. **关键记忆粒度**：按 `domain/topic` 多文档 + `00-key-memory.md` 总览是否合适？是否还想要一份单独的 `MEMORY.md`？
3. **部署路径/端口**：`D:\DSH-Workspace\personal-sag\`、`24786`、`sag-personal` 是否接受？如要改名请在实施前确定。
4. **隔离验证方式**：按 2026-12-19 规则在测试服 DSH 验证 MCP；还是另行授权本机隔离实例？
5. **3083 重启窗口**：需确认可执行的重启方式与时间窗口；当前 3083 是活跃会话入口。
6. **跨机器**：是否只需要本机 3083 的跨工作区；测试服 DSH、远程入口/其他机器是否也要检索该库？如果需要，需另做暴露与鉴权方案。
7. **整理器会话隔离**：DSH headless 使用现有 DSH_HOME 还是独立 DSH_HOME；会话日志是否需要定期清理？
8. **raw 导出频率**：建议每 30 分钟或每小时（不调用模型）；是否接受？还是并入每日 02:30 任务即可？
9. **raw 的默认检索策略**：本方案默认只对过去对话/原文/证据查询检索 `kb/raw`；是否希望它更频繁地参与默认检索（代价是上下文更大、命中更杂）？
10. **历史 raw 的 key 提取**：raw 全量回填已确认；是否立即用 DSH 对 1455 个历史会话逐批提取关键记忆（耗时/模型成本较高），还是只对新增会话每日提取、历史按需回填？

## 10. 关联资料

- [`本地 NInfer-Qwen4 与 DSH-SAG 启动使用手册`](../服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md)
- [`开发机 Windows DSH0.2.1 与本地 SAG 平台`](../服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md)
- [`SAG-Wiki+DSH 测试环境落地方案`](../SAG-Wiki+DSH测试环境落地方案-20261219.md)
- [`患者资料动态进入 SAG-Wiki 机制与候选方案`](../调研/患者资料动态进入SAG-Wiki机制与候选方案-20261218.md)
- 项目级 skill：`sag-wiki-retrieval`（医疗三库检索约定；个人库不沿用其患者检索预算）
- DSH 侧参考：`docs/user/guide/mcp-memory.zh.md`（第三方记忆 MCP 参考配置与验证方法）
- DSH headless 参考（定时整理执行器）：`apps/cli/README.zh.md`、`packages/bundle/headless/README.zh.md`
- DSH 全局 `.env` 加载实现：`packages/boot/app-boot/src/index.ts`
- DSH 会话事件：`packages/extensions/tool-cordis/src/api-catalog.ts`（`session.start` / `session.end`）
- DSH 会话持久化/格式：`packages/session/session-persistence-jsonl/`（`session.vN.jsonl.zstd`）、`packages/session/session-format-v3-to-v4/`（v3→v4）
