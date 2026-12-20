# 项目指令（AGENTS.md）

## DSH 使用环境（2026-12-19 起，硬性要求）
- **写代码、写文档等日常项目工作，继续通过本机 DSH 远程入口 `http://100.66.1.3:3081/`**（反向代理到本机 3083 的 DSH Web）：项目任务的入口不变，不因下面的 DSH 环境规则改用其他入口。
- **DSH 自身的开发/测试，一律只用测试环境 DSH**：改 DSH 代码、插件、技能、模型配置、实例/网关时，统一使用测试服务器 `100.66.1.4` 上的 DSH 平台，入口 `http://100.66.1.4:3200`（MedAi SSO 网关；当前 u1/u2 两个用户实例，账号 1657/0001）；不再为 DSH 自身的开发/测试另起或切换本机 DSH 实例（3080/3081/3083 等），便于集中优化。
- **改 DSH 前先备份**：需要改测试环境的 DSH 配置、插件、技能或模型出口时，先备份对应配置文件/目录；第三方插件仍按 `dsh-plugin-isolated-trial` 做隔离验证后再动测试环境。
- **测试环境实况（2026-12-19 SSH 核实）**：DSH `0.1.2-rc.1`、Node `22.23.2`、systemd `dsh-platform.service`（active/enabled）；u1→3101、u2→3102（仅回环监听）；2026-09-11 起已由 8 用户收敛为 2 用户，并加 `MemoryMax=2G`。平台目录 `/srv/dsh-platform/`：`gateway/gateway.config.json`、`gateway/state.json`、`logs/{gateway,u1,u2}.log`、`users/uN/dsh-home`、`state/<key>.token`。日志会打印含 bootstrap token 的 URL，不要外传。
- 本机 3083（DSH Web）与 3081（remote-proxy）可能仍有会话/代理在运行，**不要因本规则去 kill 或重启它们**；既有「永远不要杀掉 3081 开发实体」铁律继续有效。
- 运维细节见 `记忆库/环境与配置.md`（2026-09-11 条）与 `doc/整体方案/DSH服务器化多租户平台-实施总结.md`（其中 8 用户数字已过时）。
- **本地 NInfer+Qwen4 / DSH-SAG 运维**：先读 [本地 NInfer-Qwen4 与 DSH-SAG 启动使用手册](<doc/服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md>)，或加载项目级 skill `testserver-local-ninfer-dsh`。当前测试服 NInfer 默认停止、使用前需在本机 5070 启动；DSH-SAG 桥接已接本地 NInfer，模式保持 `WIKI_DSH`。不要沿用 2026-12-19 的 DeepSeek/桥接并发 2 旧配置描述。
- **2026-12-20 开发机例外**：按用户要求，`100.66.1.3` 上另建独立的 Windows DSH-SAG 开发平台（DSH 0.2.1-rc.2，网关 3220、u1/u2 3121/3122，本地 MedAi 8081 做登录校验），不改 3083；测试服仍用于集成验证。说明见 `doc/服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md`。
- **开发机 DSH+SAG 检查/启动**：使用项目级 skill `/start-dev-dsh-sag`（`start-dev-dsh-sag`）；它调用 `D:\medai-dev\start-dev-dsh-sag.ps1`，不操作本机 DSH 3083。

## 本机 DSH 双实例拓扑（历史记录：2026-12-19 起 DSH 自身的开发/测试走测试环境）
> 以下为 2026-08 的历史拓扑（当前实机：3083 DSH Web + 3081 remote-proxy，3080 未监听）；保留用于查本机 checkout/DSH_HOME 路径与 3081 不杀铁律。DSH 自身的开发/测试按上一节使用测试环境；日常写代码/写文档仍走 `http://100.66.1.3:3081/`。
| 项 | 3080 —— 正式/使用实例（MedAiAssistant 关联） | 3081 —— 开发/插件沙箱实例（dev） |
|---|---|---|
| 代码 checkout | `C:\Users\Administrator\Documents\Qoder\2026-08-13\chat-1\deepseek-harness` | `C:\Users\Administrator\Documents\Qoder\2026-08-13\chat-1\deepseek-harness-dev` |
| DSH_HOME | `C:\Users\Administrator\.dsh` | `C:\Users\Administrator\.dsh-dev` |
| 启动脚本 | 根目录 `start-dsh.cmd`：`pnpm dsh web --trusted-host 100.66.1.3 --allow-remote-privileged-methods` | 根目录 `start-dsh-dev.cmd`：`pnpm dsh web --port 3081 --trusted-host 100.66.1.3 --allow-remote-privileged-methods` |
| 依赖 | MedAi 后端 MCP 网关 127.0.0.1:8081（启动前就绪检查，网关挂则闪退） | 零 MedAi 依赖，不检查 8081，后端挂了也能独立启动 |
| 状态 | 正式使用，进程可操作（重启走 start-dsh.cmd / restart-dsh.ps1） | **铁律：永远不要杀掉 3081 开发实体** |

## 铁律（最高优先级，用户明确要求，违反即违规）
- **DSH 自身的开发/测试一律只用测试环境 DSH；写代码/写文档仍走 3081 远程入口**（2026-12-19 用户明确要求）：DSH 开发/测试统一使用测试服务器 `100.66.1.4:3200`；日常写代码、写文档等仍通过 `http://100.66.1.3:3081/` 使用本机 DSH。详见上方「DSH 使用环境」。
- **永远不要杀掉 3081**（现为本机 DSH 远程入口 `remote-proxy`，反向代理到 `127.0.0.1:3083` 的 DSH Web；日常写代码/文档走 `http://100.66.1.3:3081/`）：禁止 kill / Stop-Process / taskkill / 重启其进程或子进程树，禁止修改其启动配置。本机 DSH 的重启/升级按 `dsh-version-upgrade` 技能执行，不得影响 3081 代理。

## 文件命名规范（硬性要求，用户明确要求，违反即违规）

**核心原则：文件名必须让人只看名字就知道「内容、归属、用途」。禁止偷懒式泛名。** 命名前先问：三个月后别人（或自己）看到这个名字，能否不看内容就判断它是什么、属于哪次改动？

### 文档文件名

- 必须包含 **主题 + 时间或版本**；同一主题多份时用时间/序号区分。
- 禁止使用：`新建文档.md`、`说明.md`、`文档.md`、`方案.md`、`temp.md`、`未命名.md`、`1.md`、`test.md`、`笔记.md` 这类无法判断内容的名称。
- 遵循既有前缀约定（新建文档先看同目录已有文件的命名风格，照做，不自创）：
  - 部署说明：`部署说明<YYYY-MM-DD>-<HHmm>-<主题>.md`（例：`部署说明2026-11-05-1025-自动部署链路切换.md`）
  - 设计/调研：`<主题>-<YYYYMMDD>.md`（例：`自动部署链路改造设计-20261104.md`）
  - 问题修复：`<问题简述>-<YYYYMMDD>.md`（例：`dsh-retrace插件适配DSH0.1.5失败-20260911.md`）
- 文档内一级标题必须与文件名主题一致，不得「文件名写 A、标题写 B」。

### 代码文件名

- 遵循语言/框架既有约定，不得自创风格：
  - Java：类名即文件名，`PascalCase`（`BuildFileController.java`）；测试 `XxxTest.java`
  - Vue 组件：`PascalCase.vue`（`TaskTriggerPage.vue`）
  - TS/JS 模块：`kebab-case.ts`
  - Shell / PowerShell：`kebab-case.sh` / `kebab-case.ps1`（`gitee-pull-release.sh`、`publish-release.ps1`）
  - 配置文件：保持工具默认名（`application.properties`、`pom.xml`、`package.json`），**禁止改名**
- 禁止：`test.sh`、`new.ts`、`utils2.js`、`temp.sh`、`a.java`、`Untitled.java`、`xxx` 等占位名。
- 序号后缀必须有语义（`-offline` 优于 `-v2`）；同一目录不得出现 `script1.sh` / `script2.sh` 这种无意义编号。
- 一个文件承担多职责时，先拆分，而不是起名 `misc.ts` / `helper.js` 掩盖职责不清。

### 临时文件

- 一律放 `temp/`，且带明确前缀（`verify-*.sh`、`e2e-*.ps1`、`probe-*.txt`），用完即删。
- **交付物禁止放 `temp/`**；临时文件禁止出现在 `doc/`、`scripts/`、`deploy/`。

### 重命名

- 发现历史文件名不准确时，用 `git mv` 保留历史，并 `grep` 确认无残留引用后同步更新。
- 重命名后必须在提交信息里写明「旧名 → 新名」及原因。

## 项目身份
- 医疗AI辅助系统 (MedAiAssistant)：Java 21 + Spring Boot 3.5.8 + Oracle 21c / Vue 3.2.13 + Element Plus；主服务器 + 执行服务器双节点。
- 技术细节见 `.qoder/rules/`；领域知识查 `.qoder/repowiki/zh/content/`。

## 原则文档路由（按任务触发，命中即必读）
`med_ai_assistant_1.0_bs_backend/doc/原则/` 下的方法论是**判据层**，不是背景读物。命中下表任一条件时，必须先加载技能 `principle-docs`，再 `read` 对应文档原文后动手，**不得凭记忆或凭摘要执行**：

| 任务触发条件 | 必读文档 |
|---|---|
| 改 Prompt 模板内容/结构；调 LLM 输入组装、messages 顺序或缓存前缀；改输出解析、不确定性容器、证据追溯；判断"这个改动改变了助手的什么行为" | 《流程与Prompt模板优化方法.md》 |
| 碰 `prompt-templates/` 下的模板 JSON、模板字段或变量设计 | 《模板编写原则.md》 |
| 单次变更预计 ≥500 行、大范围重构、大 MR 拆分 | 《500行以上代码重构原则.md》 |
| 复杂需求从零讨论、方案需多轮迭代 | 《复杂需求讨论协作流程.md》 |

沉淀去向（该文档 §一 Step 7）：新提炼的原则 → `doc/原则/`；工程事实 → `记忆库/`（见 `memory-manager` 技能）。

## 长期记忆协议（每会话自动执行，无需用户要求）
本项目有自动维护的长期记忆库 `记忆库/`，agent 必须：

1. **会话开始时**：read `记忆库/索引.md`，恢复项目记忆上下文。
2. **会话中**：出现关键信息（决策、踩坑、配置事实、可复用命令、会话产出）时，按 `memory-manager` 技能规范立即写入对应主题文件。
3. **会话结束时**：未落盘的产出追加到 `记忆库/会话记忆.md`（按日期分区）。

写入格式：`### YYYY-MM-DD 标题` + 可复现细节（路径/命令/原因）。已有条目则更新，不重复添加。

## 部署清单（每次可部署改动必须登记）
- 文件：`doc/部署清单.md`，**新记录写在文件最上方**（倒序）。
- 触发时机：完成一个"需要部署"的改动单元后（后端/前端/执行服务器代码、模板、SQL），**立即**追加一条。
- 每条必填：① 日期；② 涉及的端与服务——只写**服务器名称**（MedAI：前端 / 主服务器 / 执行服务器；AiMed：前端 / 后端；不涉及写「—」）；③ 相关 SQL 脚本的 Markdown 链接（无则「—」）；④ 需要更新的配置文件（文件名 + 新增/修改的配置项；纯代码改动写「—」）。
- 部署完成后在该条末尾追加 `已部署(YYYY-MM-DD)`。
- 只登记"需要部署才生效"的改动；纯文档/记忆库更新不登记。

## 全局安全约束
- 禁止日志输出患者 PII（姓名、身份证号、手机号、医保号）。
- 禁止硬编码医院 ID，必须从配置读取。
