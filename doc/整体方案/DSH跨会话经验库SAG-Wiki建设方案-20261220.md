# DSH 跨会话经验库（SAG-Wiki）建设方案

- 日期：2026-12-20
- 状态：方案稿，**未实施**（用户确认先出方案，暂不动手）
- 用户决策（2026-12-20）：经验范围「全部都要」；**在本机直接建 SAG 实例并接到 3083**；第一步先出方案文档
- 目标实例：本机 DSH Web，端口 `3083`，`DSH_HOME=C:\Users\Administrator\.dsh-dev`
- 结论：**可行**。建议新建独立的 `sag-experience` SAG 实例和独立经验库，**不混入患者/指南/习惯三库**；先做隔离验证与备份，再给 3083 的 web profile 接入 MCP。

## 0. 决策摘要

1. 经验库不是把整个会话历史塞进 Wiki，而是把**已确认、可复用、可检索**的教训写成一张张 Markdown「经验卡」。
2. 写入口：agent 用文件工具写 Markdown；SAG 负责建索引和检索，**不提供写入工具**。
3. 检索入口：DSH 通过 MCP 调 `search` / `folders`；`search` 必须 `mode: "fast"`。
4. 覆盖范围（用户已确认「全部都要」）：DSH 使用、项目工程、通用协作偏好；但**不包括患者资料、院内临床习惯、指南/共识/质控医学知识**，这些继续走现有医疗 SAG 三库。
5. 本方案目标实例是**本机 3083 的 web 会话**；诊断批次/桥接使用的精简 profile 不接这个 MCP，避免增加工具数量和扰动。
6. 本方案**不依赖** DSH 插件自动总结会话。自动写入/自动召回属于后续增强，需另做测试环境验证。

## 1. 问题与目标

### 1.1 现状问题

DSH 的会话上下文默认隔离：一个会话里的对话、工具调用、踩坑记录只存在于该会话自己的日志中，新会话不会自动带出。现有跨会话显式通道（全局 `AGENTS.md`、各项目 `记忆库/`、skills、MCP memory）都需要主动写入或配置；没有写入的经验会随会话结束而丢失。

### 1.2 目标

- 建立一处**跨会话、跨工作区**的经验检索层：任意本机会话（3083 web）能检索到之前确认过的经验教训。
- 经验可追溯：记录日期、适用范围、来源会话/文档、状态和验证依据。
- 可维护：支持合并重复、标注过期、退役旧卡片。
- 成本可控：只在需要时检索，避免把整个经验库塞进每条会话的上下文。

### 1.3 非目标（第一阶段不做）

- 不自动总结所有会话，不把原始对话/工具日志整段导入 Wiki。
- 不替代项目 `记忆库/` 与源文档的事实权威；它们仍是项目事实的详细记录。
- 不迁移或改变现有医疗 SAG 三库（患者 `24683` / 习惯 `24684` / 指南 `24685`，以及开发机 `24783–24785`）。
- 不做跨用户、跨机器的共享服务；先只在本机回环地址使用。
- 不接诊断批次的 8 工具精简 profile，不改测试服 DSH 的日常 profile。

## 2. 现状核实（2026-12-20）

| 项 | 实测事实 |
|---|---|
| DSH 3083 | 从 `deepseek-harness-dev` 以 `tsx` 源启动，端口 `3083`；DSH 源码版本 `0.2.1-rc.2` |
| DSH_HOME | `C:\Users\Administrator\.dsh-dev` |
| web profile | `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`；当前只有 `mcp-deveco`，**没有** `mcp__sag-*` |
| profile 依赖 | `@deepseek-ai/dsh-mcp-client: 0.2.1-rc.2`；`dsh.profile.patchReload: live` |
| 3081 | 是 `remote-proxy.js` 反向代理到 `127.0.0.1:3083`，**不是 DSH 监听**；不可动 |
| SAG 版本 | `sag 0.3.11`，CLI 在 `C:\Users\Administrator\AppData\Roaming\npm\node_modules\@zleap-ai\sag\...` |
| 现有 SAG 端口 | `24683` / `24684` / `24685`（医疗三库）与 `24783` / `24784` / `24785`（`D:\medai-dev` 开发三库）；另有临时 `24690` |
| 候选新端口 | `24786`：2026-12-20 实测未被监听 |
| SAG 写入方式 | 写 Markdown 文件；文件监听自动索引；手动兜底 `sag add <kb>`（需设置 `SAG_DATA_DIR`） |
| SAG MCP | 每实例暴露 `search`、`folders`；`search` 必须显式 `mode: "fast"`（deep 决策模型未配置） |
| SAG 0.3.11 已知缺陷 | 非 ASCII 路径的**删除**监听可能失效，删除后仍可检索；历史结论：路径段使用 ASCII slug，中文标题放正文/frontmatter |
| 全局 `.env` 能力 | DSH 启动时按「继承环境 > 调用目录 `.env` > Harness home `.env`」加载；`C:\Users\Administrator\.dsh-dev\.env` 当前不存在；`SAG_EXPERIENCE_KEY` 不属于 `DSH_`/bootstrap 前缀，可由 home `.env` 提供（源码：`packages/boot/app-boot/src/index.ts` `loadLayeredEnv`） |
| 3083 重启链 | `restart-dsh-dev.ps1` 与 `watchdog-launch-dev.cmd` 仍引用 `start-dsh-dev.cmd`，但该脚本**在 DSH_HOME 根与 checkout 根均不存在**；仅在 `C:\Users\Administrator\.dsh-dev\backup-port-switch-20260911-104454\` 有旧副本（端口还是 3081）。当前 3083 由 `tsx` 源直接运行，父进程已不在。**接入前必须核实可控的重启/回滚方式，不能直接依赖现有 watchdog 链。** |

补充：DSH 源码里已有 `session.start` / `session.end` 等事件钩子（`packages/extensions/tool-cordis` 的事件清单），可作为后续「会话结束自动写经验 / 新会话自动召回」的实现基础；本方案不把它作为第一阶段依赖。

## 3. 总体设计

### 3.1 架构

```
会话 A（写） ── write/edit ──► 经验卡 Markdown（KB，Git 可追溯）
                                    │
                                    │ SAG 文件监听 / sag add 索引
                                    ▼
会话 B（查） ── MCP search（mode=fast）──► sag-experience（127.0.0.1:24786） ──► 返回命中卡片
```

职责划分：

- **经验卡 Markdown**：经验内容的唯一权威（source of truth）；Git 版本可回退。
- **SAG 实例**：只做索引与检索，不负责版本治理、去重或内容判断。
- **DSH MCP**：把 SAG 的 `search` / `folders` 暴露为 `mcp__sag-experience__*` 工具。
- **skill + 全局规则**：约束何时检索、何时写入、怎么判断经验是否仍适用。
- **项目 `记忆库/`**：继续作为项目事实与决策的详细记录；经验卡可以链接到它，不复制全文。

### 3.2 独立实例与数据根（推荐）

建议新增一套与本机现有 SAG 完全隔离的实例：

| 项 | 建议值 |
|---|---|
| SAG serverName | `sag-experience` |
| 监听 | `127.0.0.1:24786` |
| API Key 环境变量 | `SAG_EXPERIENCE_KEY` |
| SAG 数据根 | `D:\DSH-Workspace\experience-wiki\instances\experience\store` |
| KB 根目录 | `D:\DSH-Workspace\experience-wiki\kb` |
| 日志 | `D:\DSH-Workspace\experience-wiki\logs` |
| 密钥暂存 | `D:\DSH-Workspace\experience-wiki\secrets`（必须 `.gitignore`，且不放进仓库） |

选择 `D:\DSH-Workspace\experience-wiki\` 的理由：

- 该目录在已存在的 `D:\DSH-Workspace` 本地 Git 仓库内，经验卡变更可回溯；
- 路径全 ASCII，规避 SAG 0.3.11 的非 ASCII 删除监听缺陷；
- 与 `D:\medai-dev\sag-wiki` 和 `D:\medkb` 的医疗数据根分离，避免误操作。

需在该仓库 `.gitignore` 增加：`experience-wiki/instances/*/store/`、`experience-wiki/logs/`、`experience-wiki/secrets/`（具体写法实施时按现有 `.gitignore` 风格补）。**store、日志、密钥不提交**；KB 与说明文档可以提交。

> 备选：若你希望不依赖 `D:\DSH-Workspace` 仓库，可把 KB 改到 `C:\Users\Administrator\.dsh-dev\experience\kb`；但该目录不在 Git 仓库内，版本回退需另行处理。本方案默认使用 `D:\DSH-Workspace\experience-wiki\`。

### 3.3 目录与分类

```
D:\DSH-Workspace\experience-wiki\
├─ kb\
│  ├─ 00-index.md                    # 人工可读入口；按主题列出 active 卡片
│  ├─ dsh\                           # DSH 使用：插件、升级、MCP、工具、启动/排障
│  ├─ project\medaiassistant\        # MedAiAssistant 工程/部署/接口踩坑
│  ├─ project\aimedteach\            # AIMedTeach 工程/部署经验
│  └─ workflow\                      # 用户偏好、协作方式、文档与交付约定
├─ archive\                          # 退役/过期卡片（不在 KB 索引内）
├─ instances\experience\store\       # SAG 数据（不提交）
├─ logs\                             # SAG 运行日志（不提交）
└─ secrets\                          # 密钥临时文件（不提交）
```

分类原则：

- `dsh/`：DSH 平台本身的工具、插件、升级、端口、启动、MCP、profile 经验。
- `project/<项目>/`：项目内的工程、部署、接口、数据、测试经验；**不是临床知识**。
- `workflow/`：用户明确的长期偏好、交付方式、沟通与文档约定。
- 医疗知识（患者资料、院内习惯、指南/共识/质控）**严禁进这个库**，继续由现有医疗 SAG 三库承载。

### 3.4 经验卡格式（MVP）

文件名：ASCII slug + 日期，例如 `dsh-mcp-profile-restart-20261220.md`；中文标题放在 `title` 和正文。所有目录、文件名均使用 ASCII，避免 SAG 0.3.11 的删除监听缺陷。

```markdown
---
id: DSH-20261220-001
title: 3083 profile 修改后如何安全重启
scope: dsh
tags: [dsh, profile, restart]
status: active          # active | superseded | retired
created: 2026-12-20
updated: 2026-12-20
applies_to: [DSH 0.2.1-rc.2]
source_session: <会话标题或会话 ID>
evidence: [<相关文档路径/行号或命令>]
verified: true          # 只在已实际验证后写 true
review_after: 2027-03-20  # 可选；环境/版本变化后复核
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

约束：

- 一张卡片只讲一个可复用教训；不要把整段会话日志贴进来。
- 只写**已验证**或显式标注「待验证」的内容；`verified: false` 的卡片不得当作定论引用。
- 必须写适用范围/版本；DSH、SAG 这类会随版本变化的经验必须设置 `review_after` 或写清适用版本。
- 不写密钥、token、患者姓名/证件号/联系方式/病历原文、患者列表、内部隐私路径内容。
- 一次性故障、纯临时操作、未经证实的猜测不入库；项目事实继续写项目 `记忆库/`。

`00-index.md` 用于人工快速浏览和 SAG 不可用时的兜底；每条至少列出 `id`、`title`、`scope`、`date`、`status`。索引与 KB 的变化要同步，第二阶段可考虑用脚本从 frontmatter 自动生成索引。

### 3.5 写入流程

触发时机：

1. 会话中验证了可复用的教训、配置事实、流程改进，且用户没有反对记录；
2. 用户明确说「记住这个经验/教训」；
3. 会话结束前，如果本次有跨会话价值且已验证的结论。

写入步骤：

1. 先用 SAG `search`（或对 `kb/` 的 `grep`）查是否已有同一主题；有则**更新原卡片**，不要新建重复卡片；
2. 用文件工具写入/更新对应分类的 Markdown；
3. 新卡片或退役卡片同步 `00-index.md`；
4. 确认 SAG 是否已自动索引：可立即用 `search` 验证；SAG 未更新时设置 `SAG_DATA_DIR` 后执行 `sag add <kb>`；
5. 需要退役旧经验时，把卡片移到 `archive/`（KB 根之外，不再被索引），并更新索引；不要仅靠正文写一句「已过期」而让检索继续命中；
6. 如果这次经验同时更新了项目事实，按项目规则继续维护该项目的 `记忆库/`；经验卡只保留摘要和链接。

### 3.6 召回流程

检索入口：

- MCP 工具：`mcp__sag-experience__search`、`mcp__sag-experience__folders`。
- 必须传 `mode: "fast"`；`paths` 先限定到 KB 根（如 `["D:\\DSH-Workspace\\experience-wiki\\kb"]`），`limit` 建议 5–8。
- 先确认根目录最多一次；不要反复探测目录。
- 如果没有 MCP 或 SAG 不可用：退回到 `read` `00-index.md` 和目标分类目录的 `grep` 兜底。

何时查：

- 新任务开始、且任务涉及 DSH 插件/配置/升级/端口/启动、项目部署/接口/已知坑时；
- 用户提到「上次」「之前」「以前遇到过」；
- 做不可逆或高风险改动前；
- 遇到疑似重复问题时。

不要每轮都检索；建议**每个任务 1 次起步、最多 2–3 次**，命中后只读相关卡片。预算不追求穷举，避免把经验检索的 token 成本变成新的负担。

使用原则：

- 经验是「以前怎么做的先验」，不是当前事实；执行前用当前环境、版本、文件内容和命令结果核对。
- 当前验证结果与旧卡片冲突时，以当前验证为准，并按 3.5 更新卡片。
- 引用时写明卡片的 `id` 和日期；不要把旧经验当作权威直接套用。
- 不得用经验库替代医疗 SAG 三库的临床检索；经验库不存患者数据。

### 3.7 DSH 侧约束：skill + 全局规则

MVP 需要两件事，均不涉及自动插件：

1. 在 `C:\Users\Administrator\.dsh-dev\skills\` 新建全局 skill（名称建议 `dsh-experience-wiki`），内容包含：工具名、何时查、检索预算、写入格式、归档/去重、禁用内容、与项目 `记忆库/` 的边界。由于 skill 列表会向所有会话暴露描述，这能让新会话知道存在经验库。
2. 在 `C:\Users\Administrator\.dsh-dev\AGENTS.md` 增加**精简**条目，指向该 skill 和经验库根目录；不要把整份规范塞进全局指令，避免每条会话的固定 token 成本膨胀。

建议的全局指令文本（实施时按现有 `AGENTS.md` 格式加入，先备份）：

```text
## 跨会话经验库（SAG-Wiki）
- 根目录：D:\DSH-Workspace\experience-wiki\kb；索引：00-index.md。
- 新任务开始、涉及 DSH 插件/升级/配置/启动、部署、已知易错点时，先按 skill `dsh-experience-wiki` 检索（SAG search 必须 mode: fast）；命中内容须结合当前环境核对。
- 会话中验证了可复用教训时，按该 skill 写入经验卡；一教训一文件，ASCII 文件名，中文正文；不记录患者信息、密钥、一次性临时细节。
```

说明：全局 `.env` 与 skill 都在本机 3083 的 DSH_HOME 内；3083 的所有 web 会话会加载。测试服 DSH（100.66.1.4）和其他机器不会自动获得，除非另行接入。

## 4. 接入 3083 的具体步骤（实施时执行）

### 4.0 前置检查（必须先做）

- 备份：
  - `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml`
  - `C:\Users\Administrator\.dsh-dev\profiles\web\package.json`
  - `C:\Users\Administrator\.dsh-dev\AGENTS.md`（若本轮改动）
- 核实并解决 3083 的启动/重启方式：现有 `restart-dsh-dev.ps1` 依赖的 `start-dsh-dev.cmd` 不存在，不能假设 watchdog 可用；需要先确认一个可验证的手工/脚本重启路径，并确认重启前无活动任务、重启后可恢复 3081 代理访问。**这一步不做完，不进入 profile 修改。**
- 再确认端口 `24786` 空闲、现有 `24683–24685`/`24783–24785` 不受影响。
- 按规则，在改 3083 profile 之前，先用测试环境 DSH 做隔离验证（见 4.2）；不得直接在生产 profile 上试错。

### 4.1 建立经验库与 SAG 实例（本机）

1. 创建目录结构、经验模板、`00-index.md`、首批种子卡片；
2. 用 `sag` CLI 建立独立 store，添加 KB，启动回环 API；
3. 创建只允许该 KB 范围的 API Key，保存到受保护的本机文件；再把 Key 以 `SAG_EXPERIENCE_KEY=...` 写入 `C:\Users\Administrator\.dsh-dev\.env`（文件不提交、不打印）。

参考命令（路径/变量在实施时按实际情况展开；不要在这里执行）：

```powershell
$sag = 'C:\Users\Administrator\AppData\Roaming\npm\node_modules\@zleap-ai\sag\native\win32-x64\sag.exe'
$kb  = 'D:\DSH-Workspace\experience-wiki\kb'
$store = 'D:\DSH-Workspace\experience-wiki\instances\experience\store'

$env:SAG_DATA_DIR = $store
& $sag add $kb
& $sag api start --host 127.0.0.1 --port 24786

# 创建只读/检索用途的 Key（输出含密钥，不可写日志或进入 Git）
& $sag api key create --name dsh-experience --path $kb --json
# 实际密钥保存到 .dsh-dev\.env 的 SAG_EXPERIENCE_KEY=...，不写入本方案
```

验证 `sag api status` / MCP 地址与 KB 索引状态；确认只监听 `127.0.0.1:24786`。不要用 `24783–24785` 的 store，也不要修改现有医疗 KB。

### 4.2 隔离验证（按 DSH 插件变更规则）

属于第三方接入变更，按 `dsh-plugin-isolated-trial` 的要求，先在隔离环境用同版本验证：

- 首选测试环境 DSH（`100.66.1.4:3200`）加一个临时 SAG 经验实例/测试 KB，验证：
  - profile 中 `@deepseek-ai/dsh-mcp-client` 0.2.1-rc.2 能发现 `mcp__sag-experience__search` / `folders`；
  - 一次 `search`（`mode: fast`）能返回测试卡片；
  - 不出现 `decision_not_configured`、鉴权失败或 MCP 工具缺失。
- 验证通过后删除临时测试实例/测试 KB；不要把测试服普通 profile 与 3083 的日常 profile 混用。
- 本机按 2026-12-19 的 DSH 使用环境规则**不另起本地 DSH 开发/测试实例**；如果确实需要本机隔离实例，需另行明确授权，不能由本方案默认执行。

### 4.3 给 3083 web profile 加 MCP

在 `C:\Users\Administrator\.dsh-dev\profiles\web\cordis.patch.yml` 增加（先备份）：

```yaml
- insert:
    - id: mcp-sag-experience
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: sag-experience
        transport: streamable-http
        url: http://127.0.0.1:24786/mcp
        headers:
          Authorization: !!js '`Bearer ${process.env.SAG_EXPERIENCE_KEY}`'
        toolCallTimeoutMs: 60000
```

注意：

- `SAG_EXPERIENCE_KEY` 必须在新启动的 3083 进程中可见。web profile 的 `patchReload: live` 可以热加载补丁，但 `.env` 在进程启动时读取；首次接入需要一次 3083 重启（或下一轮按已核实的安全启动方式重启）。
- 确保项目层 `.env` 没有同名变量覆盖 home `.env`（`checkout` 当前无 `.env`）。
- profile 改动不要连带改 `mcp-deveco` 等既有条目。

### 4.4 接入后的验证

1. 3083 健康检查通过；`3081` 代理仍能打开页面（3081 绝不能被 kill/重启）。
2. 新建一个会话（不要沿用当前会话），工具列表出现 `mcp__sag-experience__search` 和 `mcp__sag-experience__folders`；`search` 带 `mode: "fast"` 返回测试卡片。
3. 跨会话/跨工作区验证：会话 A 在 MedAiAssistant 工作区写一条唯一测试经验；会话 B 在另一个工作区（例如 `D:\DSH-Workspace`）检索并命中；测试后删除或移入 `archive`，不进正式经验。
4. 确认 24683–24685、24783–24785 仍在监听，未受影响。
5. 确认无患者信息、密钥进入 KB 或 Git；`git status` 检查仅提交 KB/方案类文件，不提交 store/日志/密钥。

### 4.5 回滚

- 恢复 `cordis.patch.yml` 与 `package.json` 备份，必要时恢复 `AGENTS.md`；
- 删除 3083 进程环境中的 `SAG_EXPERIENCE_KEY`（或从 home `.env` 移除该行）；
- 按已核实的重启方式重启 3083，确认 `mcp__sag-experience__*` 消失、3083/3081 正常；
- 停掉 SAG 实例前先确认没有其他实例依赖该 store；保留 KB 文件，不删除经验内容。

## 5. 首批种子经验

第一批建议从以下已有记录中**人工筛选**，只导入已验证、可复用、非隐私的条目（建议 15–30 条起步）：

- `D:\DSH-Workspace\记忆库\踩坑与教训.md`（DSH 环境、插件、端口/升级类经验）
- `D:\DSH-Workspace\记忆库\环境与配置.md`、`命令与流程.md`（可复用的操作事实）
- `D:\MedAiAssistant 1.0 BS\记忆库\踩坑与教训.md`（MedAiAssistant 工程/部署经验）
- 项目和 DSH 相关已定稿文档中的已确认教训

导入原则：

- 先判重、压缩成卡片；不要整篇复制；
- 含患者信息、密钥、内部敏感路径或纯一次性故障的条目先剔除/脱敏；
- 每条卡片保留来源链接和日期，便于回看原文；
- 未在本轮包含「历史会话全量导入」；后续如需批量导入，另行做脱敏与人工复核。

## 6. 安全、隐私与治理

- **数据边界**：经验库只存工程/工具/协作经验，不存患者资料、院内诊断习惯、指南/共识/质控；不得把医疗 SAG 内容复制进来。
- **密钥**：SAG Key 仅存本机受保护文件与 DSH home `.env`；不进 Git、不进文档、不进日志、不回显。`sag api key create` 输出含密钥，必须按敏感信息处理。
- **仅回环**：SAG 监听 `127.0.0.1:24786`，不监听局域网/公网；MCP URL 也只走本机。
- **过期管理**：版本敏感性强的经验必须设置 `review_after`；过期/被推翻的卡片移到 `archive\` 或标 `retired`，并在索引中移除 active 状态。
- **写入克制**：只写已验证、可复用的教训；不确定的写 `verified: false` 并标「待验证」，不进入默认 recall。
- **审计**：每次写/更新保留日期、来源和修改原因；Git 提交信息写明「新增/更新/退役经验卡」。
- **并发/冲突**：同一时间由一个会话负责同一主题的更新；发现并发修改时先读差异再合并，不覆盖他人内容。
- **敏感数据扫描**：写入前后用简单关键词/模式检查（患者、身份证、手机号、token、Authorization 等）；发现立即删除并修正。

## 7. 验收标准

### 7.1 功能验收

- [ ] `sag-experience` 只监听 `127.0.0.1:24786`，`search`（`mode: fast`）可返回经验卡；
- [ ] 3083 新会话出现 `mcp__sag-experience__search` / `folders`；
- [ ] 会话 A 写入的卡片，会话 B（不同工作区、不同会话）可检索到并正确引用；
- [ ] 同一主题重复写入时能更新原卡片，不产生重复；
- [ ] 退役卡片移出 KB 后不再被检索命中（用 ASCII 路径验证删除监听）。

### 7.2 安全/稳定性验收

- [ ] KB、Git、日志中无密钥、无患者直接标识；
- [ ] 未改动/未停止现有医疗 SAG 实例与 3081；
- [ ] 3083 重启后可正常打开，3081 代理正常；
- [ ] 回滚演练通过（恢复 profile 后 MCP 工具消失且 3083 正常）。

### 7.3 效果验收（试用期）

- 连续 1–2 周记录使用次数、命中率、误报/过期例子；根据实际效果调整 skill 的检索预算与卡片格式；
- 效果成立后再评估「会话结束自动总结/新会话自动召回」的自动化插件，届时在测试环境验证 `session.start` / `session.end` 钩子。

## 8. 里程碑与范围

| 阶段 | 内容 | 是否改 3083 |
|---|---|---|
| M0 | 本方案（当前） | 否 |
| M1 | 建 KB 目录、模板、初始种子（不写全局规则、不接 MCP） | 否 |
| M2 | 建 `sag-experience` 实例与 Key，本机验证检索 | 否（新增独立服务） |
| M3 | 测试环境 DSH 隔离验证 MCP 接入 | 否（测试服） |
| M4 | 备份后添加 skill、全局 `AGENTS.md` 规则、3083 web profile MCP，重启并验证 | 是 |
| M5 | 试用、治理、评估自动化（session 钩子） | 否（后续方案） |

顺序说明：**skill 和全局规则必须在 MCP 验证通过后再与 profile 一起上线**，否则会话会被引导去调用尚不存在的 `mcp__sag-experience__*` 工具。

## 9. 待确认项（实施前）

1. **KB 路径**：`D:\DSH-Workspace\experience-wiki\kb` 是否接受？如要放在 `~/.dsh-dev` 或其他位置，请指定。
2. **端口**：`24786` 是否可用/可占用？实施前会再检查。
3. **种子范围**：首批是否按 15–30 条导入，还是先只建目录和规则、后续逐步写？
4. **隔离验证方式**：按 2026-12-19 规则在测试服 DSH（`100.66.1.4`）验证 MCP 配置；还是另行授权本机隔离 DSH 实例？
5. **3083 重启窗口**：3083 是当前活跃 DSH Web，重启会中断当前会话/页面；需要你确认一个可执行的启动方式与时间窗口。
6. **自动写入**：第一阶段只靠 skill/全局规则让 agent 主动写；是否接受「不保证每次会话自动沉淀」，还是后续另做插件？

## 10. 关联资料

- [`本地 NInfer-Qwen4 与 DSH-SAG 启动使用手册`](../服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md)
- [`开发机 Windows DSH0.2.1 与本地 SAG 平台`](../服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md)
- [`SAG-Wiki+DSH 测试环境落地方案`](../SAG-Wiki+DSH测试环境落地方案-20261219.md)
- [`患者资料动态进入 SAG-Wiki 机制与候选方案`](../调研/患者资料动态进入SAG-Wiki机制与候选方案-20261218.md)
- 项目级 skill：`sag-wiki-retrieval`（医疗三库检索约定，本经验库不沿用其患者检索预算）
- DSH 侧参考：`docs/user/guide/mcp-memory.zh.md`（第三方记忆 MCP 参考配置与验证方法）
- DSH 全局 `.env` 加载实现：`packages/boot/app-boot/src/index.ts`
- DSH 会话事件：`packages/extensions/tool-cordis/src/api-catalog.ts`（`session.start` / `session.end`）
