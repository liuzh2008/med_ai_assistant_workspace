# 开发机 Windows DSH 0.2.1 与本地 SAG 平台

- 日期：2026-12-20
- 主机：开发服务器 `100.66.1.3`（Windows）
- 目标：在 Windows 原生环境搭建与测试服功能接近的独立 DSH-SAG 开发平台，不修改本机 DSH 3083。

## 当前组件

| 组件 | 版本/路径 | 端口 |
|---|---|---|
| 原开发 DSH Web | 0.2.1-rc.2，本机既有实例 | `3083`（保持不动） |
| 开发 DSH-SAG 平台 DSH | 0.2.1-rc.2，`D:\medai-dev\dsh-0.2.1` | — |
| 平台网关 | `D:\medai-dev\dsh-platform\gateway` | `3220` |
| u1 实例 | `D:\medai-dev\dsh-platform\users\u1\dsh-home` | `3121` |
| u2 实例 | `D:\medai-dev\dsh-platform\users\u2\dsh-home` | `3122` |
| 本地 MedAi 主后端 | `med_ai_assistant_1.0_bs_backend` 0.9.338，dev profile | `8081` |
| 本地 NInfer-Qwen4 | `D:\medkb\data\diagnosis-sag\ninfer-qwen4` | `5080` |
| 开发 SAG 患者/习惯/指南 | `D:\medai-dev\sag-wiki` | `24783/24784/24785` |
| 原开发 SAG 实例 | 本机既有数据，保持不变 | `24683/24684/24685` |
| DSH-SAG bridge | `D:\medai-dev\dsh-sag-bridge` | `8791` |
| Node | `D:\tools\node-v22.23.2-win-x64` | — |

## `D:\medai-dev` 目录功能

`D:\medai-dev` 是开发机上的独立运行根目录，不属于 MedAi 主仓库，也不是生产目录。它集中保存本机 DSH-SAG 开发运行时、测试数据、敏感配置、日志和启动脚本。主项目仍在 `D:\MedAiAssistant 1.0 BS`。

| 路径 | 功能 |
|---|---|
| `dsh-0.2.1` | 独立安装的 DSH 0.2.1-rc.2，供本机 bridge 和开发平台使用 |
| `dsh-platform` | DSH 开发平台的 gateway、u1/u2 配置、状态、日志和 bootstrap token 文件 |
| `dsh-sag-bridge` | 本机 DSH-SAG bridge 源码、Windows 适配和运行配置 |
| `sag-wiki` | 从测试服复制的 SAG 患者/习惯/指南数据；含测试患者资料，不能提交到 Git 或对外分享 |
| `config` | bridge token、SAG key、NInfer key 和本地模型设置；属于敏感配置，不要输出值 |
| `tools` | Windows 运行依赖，主要是 zstd |
| `logs` | NInfer、MedAi 主后端、bridge 等运行日志 |
| `dsh-sag-bridge-runs` | bridge 每次任务的临时 DSH_HOME/工作区；正常运行和失败结束后应清理 |
| `start-dev-core.ps1` | 核心链路启动脚本：Oracle、SAG 24783–24785、NInfer 5080、bridge 8791、MedAi 8081 |
| `start-dev-dsh-sag.ps1` | DSH+SAG 开发环境启动脚本：先启动 core，再检查/启动 DSH 平台（3220/3121/3122） |
| `test-dev-diagnosis.ps1` | 本机诊断直调测试脚本：提交 `诊断分析` 并轮询结果，只输出任务元数据 |

这个目录不纳入 MedAi 主仓 Git。`sag-wiki` 含测试患者资料，`config` 含本地密钥，交付或排查时不要整体打包上传。

## 项目级 Skill

- skill：`start-dev-dsh-sag`
- 文件：`.qoder/skills/start-dev-dsh-sag/SKILL.md`
- 呼出：在对话中输入 `/start-dev-dsh-sag`
- 作用：检查并启动本机 DSH+SAG-wiki 开发环境，调用 `D:\medai-dev\start-dev-dsh-sag.ps1`
- 不操作本机 DSH `3083`

## 访问方式

- 平台入口：`http://100.66.1.3:3220`
- 账号映射：`1657` → u1；`0001` → u2（测试密码 `123`）
- u1：诊断 8 工具 profile（患者、习惯）
- u2：完整 SAG profile（患者、指南、习惯）
- 两个 DSH 实例的模型设置均指向本地 NInfer：
  - provider：`local-ninfer`
  - model：`qwen4-35b-a3b`
  - baseURL：`http://127.0.0.1:5080/v1`（本地开发平台直连本机 NInfer）
  - contextWindow：81920；maxTokens：24576

## 本地 MedAi 主后端的定位

当前同时作为平台网关的登录/用户校验后端和本机诊断直调主后端：

- 已启动 `dev` profile，端口 `8081`；
- 启动参数关闭了 `scheduling.auto-execute.enabled` 和 `prompt.submission.enabled`，避免本地库任务被自动提交到测试执行服务器；
- 直调任务调度器 `AiDirectTaskScheduler` 独立于上述开关运行；
- 已连接本机 bridge：`DSH_SAG_BRIDGE_URL=http://127.0.0.1:8791/generate`，token 从 `D:\medai-dev\config\bridge.env` 读取，超时 3600 秒；
- 本地 Oracle：`127.0.0.1:1521/FREE`；
- 登录和 `/api/users/{userId}` 校验已通过。

## 本机完整诊断链路

链路：本地 MedAi 主后端 `8081` → 本机 bridge `8791` → DSH `0.2.1-rc.2` headless → SAG `24783–24785` → NInfer `5080` → `PROMPTRESULT`。

- 触发接口：`POST /api/ai/savePrompt`，`promptTemplateName=诊断分析`；
- 模式：`WIKI_DSH`；
- 任务表：`AI_DIRECT_TASK`；
- 成功任务 `TaskId=2`：`Status=COMPLETED`，`ResultId=39373`；
- 结果表 `ResultId=39373`：`SourceType=DSH_DIRECT`、`LlmRoute=sag-wiki/dsh`、`DirectTaskId=2`、`PromptId=null`；
- 同一患者首次提交 `TaskId=1` 因 `patientAllScoped` 审计失败，第二次重试成功；说明链路已打通，但模型路径合规仍有非确定性，后续若要求稳定仍需提示词/审计层继续收紧。
- 启动本地主后端时必须注入 bridge 环境变量；否则 `bridgeConfigured=false`，直调任务会失败。

## 本地 SAG-wiki 数据

- 从测试服 `/srv/sag-wiki` 全量复制到 `D:\medai-dev\sag-wiki`；
- 患者资料包含 63 个患者目录、6803 个文件；
- 已按 Windows 路径重新索引患者/习惯/指南三套 SAG；
- 新 SAG API 使用 `24783–24785`，与原有 `24683–24685` 隔离；
- 平台 u1/u2 的 `cordis.patch.yml` 已改为使用 `24783–24785`。

## 启动状态与检查

```powershell
# 平台网关
Invoke-WebRequest -UseBasicParsing http://100.66.1.3:3220/login

# MedAi 认证后端
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8081/api/health

# NInfer
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:5080/health

# 端口
netstat -ano | findstr ":3220 :3121 :3122 :24783 :24784 :24785 :5080 :3083"
```

## 一键启动与测试

### 核心链路启动

如果 Oracle、SAG、NInfer、bridge、MedAi 主后端都没有启动：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\start-dev-core.ps1'
```

脚本行为：

- 启动 Oracle 服务（若已运行则跳过）；
- 启动开发 SAG `24783–24785`；
- 启动本地 NInfer `5080`；
- 启动本机 bridge `8791`；
- 启动本地 MedAi 主后端 `8081`，并注入 bridge URL/token；
- 逐项检查端口，最后输出 ready 状态。

脚本是幂等的：已经运行的组件会跳过。它不会启动 DSH Web 平台 `3220/3121/3122`，也不会操作本机 DSH `3083`。MedAi 诊断直调链路只需要 core 组件，不需要先启动 DSH Web 平台。

### DSH+SAG 平台启动

需要同时启动 DSH Web 平台（网关 `3220`、u1 `3121`、u2 `3122`）和 SAG-wiki 时：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\start-dev-dsh-sag.ps1'
```

脚本行为：

- 先调用 `start-dev-core.ps1`，确保 Oracle、SAG、NInfer、bridge、MedAi 主后端可用；
- 检查 DSH 平台三个端口；
- 如果 `3220/3121/3122` 全部已运行，直接返回；
- 如果任一端口未运行，则只停止这三个端口对应的进程，重新启动 u1/u2，刷新 `state\u1.token` 和 `state\u2.token`，清理网关 session 状态，再启动网关；
- 不改动本机 DSH `3083`；
- 当前脚本已验证：在三个平台端口都停止的情况下，可以重新拉起平台并成功登录 `1657/0001`。

### 诊断测试

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\test-dev-diagnosis.ps1' -PatientId '<患者ID>'
```

脚本行为：

- 登录本机 MedAi 主后端；
- 默认确保模式为 `WIKI_DSH`，可通过 `-DoNotSetWikiMode` 禁止自动切换；
- 检查 `bridgeConfigured`；
- 通过 `/api/ai/savePrompt` 提交 `诊断分析` 直调；
- 轮询 `/api/ai/directTask/{taskId}`，只输出 taskId、状态、resultId、route、error，不输出生成正文；
- 可将 `-PollSeconds` 调大以等待较慢任务。

`PatientId` 由使用者提供，不写入项目文档或源码。

## 注意事项

- **不要杀或改本机 DSH 3083**；它仍是当前开发用 DSH Web。
- DSH 实例重启后，启动日志中的 bootstrap token 会变化；网关依赖 `state\u1.token`、`state\u2.token`。重启实例后必须同步刷新 token 并重启网关，否则实例引导失败。
- 源测试服 DSH 的旧 sessions 已清理，不复制患者历史会话。
- 平台网关的 bootstrap token、NInfer key、SAG key 均在 `D:\medai-dev\config` 或平台运行目录中，不要输出到日志或聊天。
- 测试服的 DSH-SAG bridge 源码已迁移到 Windows，列表见下方 bridge 章节。

## DSH-SAG Bridge（本地 Windows 版）

- 源码：`D:\medai-dev\dsh-sag-bridge`，入口 `server.mjs`，端口 `8791`；
- 健康：`http://127.0.0.1:8791/health`；
- 当前使用：
  - DSH 0.2.1-rc.2（Node 22.23.2，`DSH_BIN` 为 node，`DSH_ENTRY` 为 DSH `lib/bin.js`）
  - `DSH_PROFILE=headless`
  - `DSH_PROFILE_PATCH` 指向 u1 的 8 工具 `cordis.patch.yml`
  - `DSH_SETTINGS_FILE` 指向本地 NInfer 设置
  - `SAG_WIKI_ROOT=D:\medai-dev\sag-wiki`
  - SAG MCP 使用 `24783–24785`
  - `ZSTD_BIN` 指向 Windows zstd（`D:\medai-dev\tools\zstd\zstd-v1.5.7-win64\zstd.exe`）
- Windows 适配：
  - bridge 的审计路径兼容 Windows 反斜杠、`\\?\` 前缀和盘符大小写；
  - DSH CLI 通过 node 入口启动；
  - 超时/输出超限时用 `taskkill /T /F` 结束 Windows 进程树；
  - zstd 用于读取 `.zstd` 会话日志；
  - **必须显式设置 `DSH_PROFILE=headless`**：本机 DSH 会话环境会继承 `DSH_PROFILE=web`，否则 DSH 会把提示词当作 web 的位置参数并报 `Expected 0 arguments`。
- 已完成的端到端诊断验证：
  - `POST /generate`，`templateName=诊断分析`，`taskKind=diagnosis`；
  - 耗时约 39 秒；
  - `success=true`；
  - `checks` 全部为 true：`skillLoaded`、`patientSearchMin`、`habitsSearchMin`、`guidelinesSearchMin`、`patientAllModeFast`、`patientAllScoped`、`patientFoldersScoped`、`habitsAllModeFast`、`guidelinesAllModeFast`、`noDisallowedTools`；
  - 调用计数：`skill=1`、`mcp__sag-patient__folders=2`、`mcp__sag-patient__search=2`、`mcp__sag-habits__search=2`；
  - 该验证为工具级链路验收，不等同于临床内容质量验收。
- 相关密钥文件仍只在本机：`D:\medai-dev\config\bridge.env`、`D:\medai-dev\config\sag-keys.env`、`D:\medai-dev\config\ninfer.conf`；不要输出值。
