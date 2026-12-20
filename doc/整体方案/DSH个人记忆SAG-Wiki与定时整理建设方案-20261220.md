# DSH 个人记忆 SAG-Wiki 与定时整理建设方案

- 日期：2026-12-20
- 版本：v0.2（在同日 v0.1「跨会话经验库」方案上修订）
- 状态：方案稿，**未实施**（用户确认先出方案，暂不动手）
- 目标实例：本机 DSH Web，端口 `3083`，`DSH_HOME=C:\Users\Administrator\.dsh-dev`
- 用户要求（2026-12-20）：
  1. **单独为个人建立的 SAG**，可扩展，包含开发相关、个人相关等内容；
  2. Wiki 需要**跨工作区检索**；
  3. **定时自动整理为关键记忆文档**，以解决内容冲突。
- 补充确认（2026-12-20）：
  - 整理器**模型调用做成可配置参数**，后续按情况更换（不锁定云端或本地）；
  - 整理**每日 02:30**；
  - 冲突**由 DSH 分析并自动判断**，不默认等待人工确认。
- 结论：可行。建议新建独立的 `sag-personal` 实例和独立个人知识库，**不混入患者/指南/习惯三库**；采用「原始经验卡 + 定时整理出的关键记忆文档」两层结构；通过 3083 的全局 MCP 和全局 skill 实现跨工作区检索；定时整理用 Windows 任务计划程序调用 **DSH headless** 分析，模型参数可配置；先隔离验证、备份，再接入 3083。

## 0. 决策摘要

1. 这是**个人专属记忆库**：只服务本机当前用户，不与其他用户、医疗患者库或院内知识库共享。
2. 内容可扩展：开发、个人、协作流程等只是首批 domain；新增 domain 不改 SAG 实例、端口或 MCP 配置。
3. 知识分两层：
   - `cards/`：会话写入的**原始经验卡/记忆卡**，原子、细粒度、保留来源，是证据层；
   - `key/`：定时整理器生成的**关键记忆文档**，面向主题、去重、冲突已处理，是默认检索层。
4. 写入约束：普通会话**只写 cards**；`key/` 只由整理器写，防止多个会话直接改写关键文档制造新的冲突。
5. 检索约束：默认搜 `kb/key`；需要最新事件或证据时再搜 `kb/cards`；`search` 必须 `mode: "fast"`。
6. 冲突处理：由 DSH 定时分析并自动判断；判断依据（验证状态、时效、适用范围、证据强度、项目权威）写入裁决记录；旧卡片保留，不删除。
7. 跨工作区：KB 放在所有工作区之外，3083 的全局 MCP 和全局 skill 对所有 web 会话生效；项目专属事实仍写回项目 `记忆库/`。
8. 定时整理：Windows 任务计划程序每日 02:30 调用 **DSH headless** 执行整理 skill；不修改 3083、不依赖 3083 常驻。模型调用参数可配置（后续可换本地/云端模型）。
9. 隐私边界：本地 SAG 只保证存储和检索在本机；如果 3083 会话使用云端模型，检索到的内容会进入该会话/模型上下文。模型参数可调，但“实际是否出机”由当次使用的模型决定。
10. 本方案第一阶段**不做**「自动总结所有会话」；整理器只处理已经写入的卡片，不读取整个会话日志。

## 1. 问题与目标

### 1.1 现状问题

- DSH 会话默认隔离：会话内的对话、工具调用、踩坑记录不会自动带入下一个会话。
- 仅靠项目 `记忆库/` 的作用域是单个工作区，跨工作区（MedAiAssistant、DSH-Workspace、AiMedTeach 等）无法统一检索。
- 如果让每个会话直接往同一个「记忆文件」追加，时间一长会出现重复、过期、互相矛盾的条目，且无法判断哪条有效。

### 1.2 目标

- 建立**个人唯一的持久记忆库**，可在本机 3083 的所有工作区会话中检索。
- 内容范围可扩展：开发、个人事务、学习、协作偏好等；支持未来新增 domain。
- 保留证据链：每条关键记忆都能追溯到原始卡片、日期、来源会话/文档和验证状态。
- 通过定时整理，长期保持一份**少重复、少矛盾、可复核的关键记忆文档集**；冲突由 DSH 自动裁决并记录理由。
- 控制成本：默认只检索关键记忆；原始卡片在需要证据时才检索。

### 1.3 非目标（第一阶段不做）

- 不把整个会话历史或工具日志导入知识库。
- 不替代项目 `记忆库/`、代码、文档等事实来源的权威性；这些仍是当前事实的依据。
- 不改动或复用现有医疗 SAG 三库（患者 `24683` / 习惯 `24684` / 指南 `24685`，以及开发机 `24783–24785`）。
- 不接收患者资料、院内诊断习惯、指南/共识/质控等医疗内容。
- 不自动删除原始卡片/证据；不静默丢弃冲突内容。
- 不做跨机器、跨用户、公网共享（本机回环使用）。
- 不接诊断批次的 8 工具精简 profile；不让整理器读写患者数据。
- 第一阶段不做会话结束自动总结/自动召回的 DSH 插件；后续需要时另行验证。

## 2. 现状核实（2026-12-20）

| 项 | 实测事实 |
|---|---|
| DSH 3083 | 从 `deepseek-harness-dev` 以 `tsx` 源启动，端口 `3083`；DSH 源码版本 `0.2.1-rc.2` |
| DSH_HOME | `C:\Users\Administrator\.dsh-dev` |
| web profile | `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`；当前只有 `mcp-deveco`，**没有** `mcp__sag-*` |
| profile 依赖 | `@deepseek-ai/dsh-mcp-client: 0.2.1-rc.2`；`dsh.profile.patchReload: live` |
| 3081 | 是 `remote-proxy.js` 反向代理到 `127.0.0.1:3083`，**不是 DSH 监听**；不可动 |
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
会话 A（写卡） ── write/edit ──► kb/cards/（原始卡片，证据层）
                                      │
定时整理（任务计划程序 → Node 整理脚本）
                                      ▼
                         kb/key/（关键记忆文档，默认检索层）
                                      │
                                      │ SAG 文件监听 / sag add 索引
                                      ▼
会话 B（跨工作区检索） ── MCP search ──► sag-personal（127.0.0.1:24786）
```

职责：

- **cards/**：原始证据，记录「谁、何时、在什么环境、验证了什么」；允许追加和修正状态，不整段删除。
- **key/**：整理器产出的关键记忆；默认只读，不鼓励普通会话手改。
- **review/**：冲突裁决记录、低置信项和证据审计，放在 KB 之外，不被默认检索。
- **archive/**：已退役的卡片/文档，保留历史但不再进入默认检索。
- **SAG**：只建索引和检索，不做去重、判断或内容治理。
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

需要在该仓库 `.gitignore` 中排除：`personal-sag/instances/*/store/`、`personal-sag/logs/`、`personal-sag/secrets/`、`personal-sag/state/`。KB、脚本、taxonomy、review、archive 可以提交；store、密钥、日志、运行状态不提交。

> 备选：若不愿放在 `D:\DSH-Workspace` 仓库，可把根目录改到 `C:\Users\Administrator\.dsh-dev\personal-sag`；代价是失去现成的 Git 版本化，需要另做备份。默认采用前者。

### 3.3 目录、domain 与可扩展性

```
D:\DSH-Workspace\personal-sag\
├─ kb\                                   # SAG 索引根
│  ├─ 00-index.md                        # 人工入口；指向 key 与最近卡片
│  ├─ taxonomy.yaml                      # domain 定义/说明，可扩展
│  ├─ cards\                             # 原始卡片（证据层）
│  │  ├─ development\                    # 开发/工具/项目工程
│  │  │  ├─ dsh\
│  │  │  └─ medaiassistant\
│  │  ├─ personal\                       # 个人事务、偏好、个人项目
│  │  └─ workflow\                       # 协作方式、文档/交付约定
│  └─ key\                               # 关键记忆（整理器生成，默认检索层）
│     ├─ 00-key-memory.md                # 精简总览（只放高价值、当前有效项）
│     ├─ development\
│     └─ personal\
├─ review\                               # 未决冲突/待复核（不参与默认检索）
├─ archive\                              # 退役卡片/文档（不在 KB 根内）
├─ scripts\                              # 整理脚本、校验、测试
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

新增 domain（如 `learning`、`health`、`finance`）不需要改变架构；但涉及敏感个人数据时，先看 3.10 隐私边界。

### 3.4 原始卡片（cards）格式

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

- 一张卡片只讲一个可复用点；不贴整段会话日志。
- 只写已实际验证的内容；未验证的明确标 `verified: false`。
- `privacy` 默认 `internal`；个人/敏感内容用 `local`；**密钥、token、密码、证件号、患者信息绝不入卡**。
- 版本敏感经验必须写 `applies_to`，并尽量设置 `review_after`。
- 不要把 key 文档内容当作素材复制进卡片；卡片是证据，key 是整理结果。
- 项目事实继续写项目 `记忆库/`；个人卡只保留摘要和链接。

### 3.5 写入流程

触发时机：

1. 会话中验证了可复用的教训、配置事实、流程改进；
2. 用户明确说「记住这个」；
3. 会话结束前发现有跨会话价值的已验证结论。

步骤：

1. 先查同主题卡片和现有 key 文档，避免重复；但**发现与现有 key 矛盾时仍要写新卡**，把冲突交给整理器处理；
2. 用文件工具写入 `kb/cards/<domain>/`，内容按 3.4；
3. 如果新卡是 `privacy: local`，注意“写到本地”不等于“内容没进过云端模型”；当前会话模型若是云端，相关内容已经在其上下文中。后续整理和检索的隐私边界见 3.10；
4. 新卡写入后 SAG 会自动索引；但默认只检索 key，未整理的新卡需要时再搜 `kb/cards`，或手动/等待定时整理；
5. 不直接改写 `kb/key/`；需要修订时通过新卡片 + 整理器合并；
6. 同步更新该项目 `记忆库/` 中属于项目事实的部分。

### 3.6 检索流程

入口：`mcp__sag-personal__search`、`mcp__sag-personal__folders`。

默认检索：

1. 先用 `paths: ["D:\\DSH-Workspace\\personal-sag\\kb\\key"]` 搜关键记忆；`mode: "fast"`，`limit` 建议 5–8；
2. 找不到、或需要证据/最新事件时，再搜 `paths: ["D:\\DSH-Workspace\\personal-sag\\kb\\cards"]`；
3. 根目录确认最多一次；不要反复遍历目录；每个任务最多 2–3 次检索；
4. 没有 MCP 或 SAG 不可用时，退回读 `kb/00-index.md` + `grep` `kb/key` / `kb/cards`。

使用原则：

- `key/` 是整理后的默认依据；`cards/` 是证据，可能与 key 不一致，尤其在新卡尚未整理时。
- 发现 key 与 cards 或当前环境矛盾时，以当前验证为准，并把矛盾写进新卡，等整理器更新 key。
- 引用时写卡片/key 文档的 `id` 和日期；不要把旧 key 当当前事实，执行前仍需核对环境。
- 检索到 `privacy: local` 内容时，要考虑当前会话模型是否在云端，见 3.10。
- 不得用个人库替代医疗 SAG 三库的临床检索。

### 3.7 DSH 侧：skill + 全局规则

MVP 需要：

1. 在 `C:\Users\Administrator\.dsh-dev\skills\` 新建全局 skill（建议名 `personal-sag-wiki`）：
   - 工具名与 `mode: "fast"`；
   - 默认搜 key，必要时搜 cards；
   - 写入 cards 的格式、domain 扩展、privacy 规则；
   - 不得直接改 key；发现冲突写卡片；
   - 检索预算和验证要求；
   - 与项目 `记忆库/` 的边界。
2. 在 `C:\Users\Administrator\.dsh-dev\AGENTS.md` 增加精简条目（先备份）：

```text
## 个人记忆 SAG-Wiki
- 根目录：D:\DSH-Workspace\personal-sag\kb；默认检索 kb\key，证据检索 kb\cards。
- 新任务开始、涉及 DSH 插件/升级/配置/启动、部署、已知易错点或用户说“之前/上次”时，先按 skill `personal-sag-wiki` 检索（SAG search 必须 mode: fast）。
- 会话中验证了可复用教训时，按 skill 写入 kb\cards；不要直接改 kb\key；不记录密钥、患者信息和一次性临时细节。
```

说明：全局 `.env` 与 skill 在当前 3083 的 DSH_HOME 内；安装并验证 MCP 后，3083 的所有 web 会话会加载。**skill/全局规则不得早于 MCP 上线，否则会引导会话调用不存在的工具。**

### 3.8 定时整理与关键记忆文档

#### 3.8.1 目标

把分散在 `kb/cards/` 的卡片定期整理为：
- 去重、合并、冲突裁决后的**关键记忆文档**（`kb/key/`）；
- 冲突裁决与低置信记录（`review/`）。

关键记忆文档不是一次把所有卡片重写成一个大文件，而是**按 domain/topic 组织的文档集 + 一个简短总览**，便于扩展、检索和逐页复核。

#### 3.8.2 调度方式

- 使用 Windows 任务计划程序（与 DSH 自身的 `dsh-*` 任务分开命名，如 `DSH-Personal-SAG-Consolidate`）。
- 不使用 DSH 的会话级 schedule 工具（依赖会话/宿主存活，不适合无人值守整理）。
- **已确认每日 `02:30` 运行**（可配置）；开启「错过计划则尽快运行」。
- 调度执行一个包装脚本（PowerShell/cmd）；包装脚本调用 **DSH headless** 一次性任务做分析，再用校验/落盘脚本应用结果。
- DSH headless 使用专用 profile/patch 和整理 skill，不加载 3083 的 web profile；没有 HTTP 监听端口。
- **不修改 3083、不需要 3083 在线**；整理器只读写 `D:\DSH-Workspace\personal-sag\`，SAG 监听文件变化后更新索引。
- 失败/模型不可用只记日志，不自动切换模型；下一次或人工重跑。
- 任务应带锁文件，避免与手动整理并发；运行状态、manifest 放 `state/`，日志放 `logs/`，不提交。

#### 3.8.3 整理引擎：DSH headless 分析 + 校验落盘

已确认由 DSH 分析并自动判断冲突。首版设计：

- Windows 任务计划程序调用包装脚本 `scripts/run-consolidation.ps1`；
- 包装脚本调用 DSH 的 headless 一次性任务：
  `dsh --profile headless --patch <专用 patch> "<整理任务>"`（以本机实际可执行入口为准；当前 checkout 可用 `pnpm dsh --profile headless ...` 验证）；
- 使用专用整理 skill（建议名 `personal-memory-consolidation`）：读取 `kb/cards/`、现有 `kb/key/`、`state/manifest`，按规则分析冲突并生成结构化提案（key 文档、裁决理由、来源卡片 ID、置信度）；
- DSH 把提案写入 `state/proposals/<timestamp>.json`（或等价文件）；**提案不直接进入 KB**；
- 校验/落盘脚本检查：来源卡片 ID 存在、格式正确、无密钥/患者信息、写入路径受限；通过后原子写入 `key/`、`review/`、`state/`，必要时本地 commit；
- 无变更时不调用 DSH；失败/模型不可用只记日志，不自动切换模型；
- **模型调用参数可配置**：provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中放在专用 patch/env 配置中；后续换本地/云端模型只改参数，不改 KB 结构或整理 skill。首版默认值在实施时确定（当前先沿用可用的 DSH 模型配置约定）。
- DSH headless 会产生本机持久化会话日志；使用专用 profile/DSH_HOME 或制定清理策略，避免和 3083 会话混用；模型为云端时卡片内容会出机，为本地时不出机。
- 备选：独立 Node.js 脚本直接调用模型，仅作为 DSH headless 不可用时的后备；不作为首版主路径。

**“调用 DSH”不等于“调用 3083”**：整理器不访问 3083 端口，不依赖 3083 进程在线，也不新建 web 会话；它是由 Windows 任务计划程序启动的独立 `dsh --profile headless` 一次性进程（无 HTTP 监听端口，任务完即退出）。模型请求从该进程按配置发起，不经过 3083。它只读取 `personal-sag` 下的卡片与 key 文件；当前 3083 会话中尚未写入卡片的对话内容，整理器看不到。若共用 DSH_HOME，它会共享全局 `AGENTS.md`、skills、`.env` 和会话存储；如要完全隔离，用专用 DSH_HOME（见第 9 节）。

#### 3.8.4 整理流水线

1. 取锁，读取 manifest，找出新增/变更/删除的卡片；没有变化则直接退出。
2. 按 domain/topic/tags 分组，用确定性规则处理明显重复；必要时读取现有 key/相似卡片或使用 SAG 缩小上下文。
3. 调用 DSH headless 按整理 skill 分析，要求输出**结构化提案 JSON**：每个 key 主题的候选内容、引用卡片 ID、目录/标签、冲突裁决、裁决理由、置信度；禁止输出无来源的断言。
4. 校验：
   - 引用的卡片 ID 必须存在；
   - 每个 key 主题必须有来源；
   - DSH 提案不能删除原始卡片，不能修改 `AGENTS.md`/profile/脚本；
   - 未通过校验的提案不写盘。
5. 写入：先生成临时文件，原子替换 `kb/key/`；冲突裁决/低置信记录写 `review/`；不删除原始卡片。
6. 更新 manifest、`kb/00-index.md`、`kb/key/00-key-memory.md`；记录本次变更摘要（不记录敏感正文到日志）。
7. 若仓库有变化，按项目规则做本地 commit（不 push）；提交信息注明「整理个人记忆 key/review」。
8. SAG 通过文件监听更新索引；若索引未更新，按需 `sag add` 兜底。

幂等性：同一份卡片重复跑不应产生无意义变更；没有新内容时不调用模型、不写 Git。

#### 3.8.5 冲突处理规则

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

优先级：当前实际验证 > 项目事实来源（代码/文档/项目 `记忆库/`）> 已整理的 key > 未整理的卡片 > 未验证猜测。

DSH 的自动裁决必须同时写入 key 与 `review/`：保留双方来源、裁决结论、理由和置信度；后续发现误判时，通过新增证据卡片触发下一次整理修正。**默认不等待人工确认**，但原始证据永不删除。

原则：**DSH 自动判断也要留下依据；证据不足时明确标低置信或“无可靠结论”，不伪装成确定事实。**

#### 3.8.6 关键记忆文档格式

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

#### 3.8.7 冲突裁决记录与审计

- `review/conflicts-<YYYYMMDD>.md` 记录冲突双方卡片、日期、适用范围、DSH 裁决结论、理由、置信度和证据缺口；
- `review/` 在 KB 根之外，默认不参与 SAG 检索；
- 默认由 DSH 自动裁决；用户后续发现误判时，用新卡片记录修正证据，下一次整理自动收敛；
- 低置信/证据不足项保留记录，不阻塞整理；过期/解决后移到 `archive/` 或更新状态。

### 3.9 跨工作区检索

- 个人 SAG 不放在任何项目工作区内，路径固定为 `D:\DSH-Workspace\personal-sag\kb`；
- 3083 的 web profile 全局挂载 `sag-personal` MCP，所有本机工作区会话都出现同一组工具；
- 全局 skill/全局指令引用绝对路径，不依赖当前 cwd；
- 项目自己已有 `记忆库/` 的继续保留：项目事实写项目，跨工作区通用经验写个人库；个人卡可以链接到项目记忆，避免复制全文；
- 会话在 MedAiAssistant 写入卡片，在 `D:\DSH-Workspace` 或 AiMedTeach 的新会话也能检索到同一个库（验收项）；
- 第一阶段范围是**本机 3083 的所有 web 会话**。测试服 DSH（100.66.1.4）、其他机器、headless 诊断桥接实例不会自动获得该工具；若要跨机器使用，需要另做网络暴露、鉴权和隔离方案，不在本期。

### 3.10 隐私边界（模型参数化）

- 模型调用参数化：整理器的 provider、model、baseURL、apiKey 来源、maxTokens、timeout 等集中配置，后续换本地/云端模型只改参数；方案本身不锁定某种模型。
- SAG 监听回环、资料在本机，不等于内容不会被发送到云端：**检索命中后，内容会进入当前会话的模型上下文**。实际是否出机由当次使用的模型决定——云端=出机，本地=不出机。
- 3083 会话的模型由 web profile 决定；只改整理器模型不会改变 3083 会话的隐私边界。若以后要严格本地，需要同时调整会话模型/挂载和整理器参数。
- 卡片用 `privacy: internal | local` 标记；整理器可按参数/字段排除 `local` 卡片的云端处理。但 **SAG/MCP 的 `search` 没有按 frontmatter 的 privacy 过滤能力**；若要做严格隔离，仍需拆分 KB/Key/实例或只接本地模型会话，这不是单靠一个模型参数能实现的。
- **禁止入库**：密码、token、API key、患者信息、身份证号、手机号、聊天中未经允许的个人敏感原文。
- 个人库即使在本机，也建议限制文件权限；不提交 `secrets/`、`state/`、`store/`、日志。

建议的默认：`privacy: internal` 用于开发/工作知识；个人事务默认 `local`；所有密钥和患者信息永不入库。模型默认值与隐私取舍由后续配置决定，不改变知识库结构。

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
3. 创建只允许个人 KB 范围的 Key，存入受保护文件并写入 `C:\Users\Administrator\.dsh-dev\.env`（`SAG_PERSONAL_KEY=...`），不打印、不提交。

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
4. 现有医疗 SAG 实例 24683–24685、24783–24785 未受影响。
5. 无患者信息/密钥进入 KB、Git、日志。

### 4.5 安装定时整理任务（与 3083 解耦）

1. 先以 `--dry-run` 方式验证整理器：只输出拟变更，不写 key/review；
2. 手动跑一次真实整理，检查 key 文档、review、manifest、日志，以及 DSH headless 的提案是否符合结构；
3. 注册每日计划任务（02:30，错过则尽快），运行身份为当前用户，工作目录/脚本路径使用绝对路径；
4. 包装脚本负责设置 `PATH`/`DSH_HOME`、调用当前 DSH 的 headless 入口（使用专用 profile/patch），再调用校验/落盘脚本；具体命令在实施时用本机 `pnpm dsh --profile headless --help` 核实；
5. 任务名称与现有 `dsh-*` 任务区分；确认 `State` 为 Ready/Running；
6. 第二天检查：是否只处理新增卡片、无变更时是否不调用 DSH/模型、是否产生无意义的 Git 提交；
7. 停止/禁用任务不会影响 3083；整理器失败不影响 3083。

参考（实施时再按实际确认）：

```powershell
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument '-NoProfile -ExecutionPolicy Bypass -File "D:\DSH-Workspace\personal-sag\scripts\run-consolidation.ps1"' `
  -WorkingDirectory 'D:\DSH-Workspace\personal-sag'
$trigger = New-ScheduledTaskTrigger -Daily -At 02:30
Register-ScheduledTask -TaskName 'DSH-Personal-SAG-Consolidate' -Action $action -Trigger $trigger
```

（计划任务设置需按本机权限/用户配置，建议加锁、日志、失败告警；DSH headless 的会话日志和模型参数按 3.8.3/3.10 管理；不要改 3083。）

### 4.6 回滚

- 恢复 `cordis.patch.yml` / `package.json` 备份，必要时恢复 `AGENTS.md` 与 `.env`；
- 重启 3083，确认 `mcp__sag-personal__*` 消失且 3083/3081 正常；
- 禁用或删除计划任务 `DSH-Personal-SAG-Consolidate`；
- 停 SAG 实例前确认没有其他实例使用该 store；保留 KB/卡片/关键文档，不删除个人内容。

## 5. 首批种子

建议从已有记录中人工筛选 15–30 条，先写入 `kb/cards/`，再由整理器生成初始 `kb/key/`：

- `D:\DSH-Workspace\记忆库\踩坑与教训.md`
- `D:\DSH-Workspace\记忆库\环境与配置.md`、`命令与流程.md`
- `D:\MedAiAssistant 1.0 BS\记忆库\踩坑与教训.md`
- 项目/DSH 相关已定稿文档中的已确认教训

原则：判重、压缩成卡片、保留来源；患者信息、密钥、敏感个人内容先剔除/脱敏；不整篇复制；不做历史会话全量导入。

## 6. 安全、隐私与治理

- **数据边界**：个人库只存开发/工具/个人/协作经验；医疗患者资料、院内习惯、指南/共识/质控继续走现有三库；不得复制。
- **密钥**：SAG Key 和模型 API Key 仅存本机受限文件或环境变量，不进 Git/文档/日志，不回显。
- **回环与权限**：SAG 仅 `127.0.0.1:24786`；个人库目录限制访问；不建公网入口。
- **隐私边界**：模型参数化；`privacy: internal | local` 可供整理器排除云端处理，但会话检索无法按 frontmatter 过滤，严格隔离需拆 KB/Key/实例或本地模型会话；`secret` 永不入库。
- **证据保留**：卡片不删除，只标状态/归档；整理器不删除卡片；冲突裁决记录可追溯。
- **自动变更可回退**：key 文档变更写 Git；提交信息说明整理；可 `git revert`。
- **幂等与锁**：同一时间只允许一个整理任务；无新内容时不重复调用模型/不产生空提交。
- **日志最小化**：日志只记路径、计数、hash、错误；不写卡片正文和密钥。
- **过期/复核**：版本敏感项设置 `review_after`；过期项进入 review 或退役，不无限期当当前事实。

## 7. 验收标准

### 7.1 功能

- [ ] 个人 SAG 只监听 `127.0.0.1:24786`；`search`（`mode: fast`）能检索 `kb/key` 与 `kb/cards`；
- [ ] 3083 新会话出现 `mcp__sag-personal__search` / `folders`；
- [ ] 会话 A（MedAiAssistant）写卡，会话 B（其他工作区）能检索到；
- [ ] 新增 domain 后无需改 SAG 实例/MCP，卡片能被检索、整理器能生成对应 key；
- [ ] 定时整理能生成 key 文档；无变更时幂等；原始卡片保留；
- [ ] 冲突测试：DSH 自动裁决并记录依据；新旧证据可自动取代；证据不足时 key 标「低置信/无可靠结论」，不伪装成事实；
- [ ] 同一主题重复卡片合并，不产生大量重复 key。

### 7.2 安全/稳定性

- [ ] 无密钥、患者信息进入 KB/Git/日志；模型参数与实际使用的模型一致，`privacy` 排除规则按配置生效（严格隔离需求另行验收）；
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
| M1 | 建 `personal-sag` 目录、taxonomy、卡片模板、种子卡片；写 DSH headless 整理 skill/专用 profile、包装脚本与校验落盘脚本，并 dry-run/测试 | 否 |
| M2 | 建 `sag-personal` 实例与 Key，本机手动检索验证 | 否（新增独立服务） |
| M3 | 测试环境 DSH 隔离验证 MCP 接入 | 否（测试服） |
| M4 | 备份后添加 skill、全局 `AGENTS.md`、3083 web profile MCP，重启并验证跨工作区 | 是 |
| M5 | 安装计划任务，运行第一次整理，验证 key/review/幂等/回滚 | 否（独立任务） |
| M6 | 试用治理，评估后续自动召回/自动写卡 | 否（后续方案） |

顺序说明：skill/全局规则必须等 MCP 验证通过后与 profile 一起上线；整理器和计划任务可在 3083 接入前先以只读/dry-run 验证。

## 9. 待确认项（实施前）

1. **整理器模型默认值**：首版用哪个 provider/model/baseURL/密钥来源？后续可改参数；默认是否允许个人内容进入该模型？
2. **关键记忆粒度**：按 `domain/topic` 多文档 + `00-key-memory.md` 总览是否合适？是否还想要一份单独的 `MEMORY.md`？
3. **部署路径/端口**：`D:\DSH-Workspace\personal-sag\`、`24786`、`sag-personal` 是否接受？如要改名请在实施前确定。
4. **隔离验证方式**：按 2026-12-19 规则在测试服 DSH 验证 MCP；还是另行授权本机隔离实例？
5. **3083 重启窗口**：需确认可执行的重启方式与时间窗口；当前 3083 是活跃会话入口。
6. **跨机器**：是否只需要本机 3083 的跨工作区；测试服 DSH、远程入口/其他机器是否也要检索该库？如果需要，需另做暴露与鉴权方案。
7. **整理器会话隔离**：DSH headless 使用现有 DSH_HOME 还是独立 DSH_HOME；会话日志是否需要定期清理？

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
