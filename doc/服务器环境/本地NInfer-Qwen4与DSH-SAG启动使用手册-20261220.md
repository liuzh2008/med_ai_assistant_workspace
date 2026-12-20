# 本地 NInfer-Qwen4 与 DSH-SAG 启动使用手册

- 日期：2026-12-20
- 适用：测试服务器 `100.66.1.4` 的 `WIKI_DSH` 本地模型诊断分析
- 目的：新会话不再临时检索 NInfer、DSH 桥接、profile、skill 和启动方式，先读本手册即可恢复工作。

## 0. 一分钟检查

新会话开始后按顺序确认：

1. 本机 NInfer 是否在 `127.0.0.1:5080` 监听；
2. 测试服务器 `medai-dsh-sag-bridge` 是否 active；
3. 测试服 `AI_GENERATION_MODE` 是否为 `WIKI_DSH`；
4. DSH u1 profile 当前是“完整 profile”还是“诊断 8 工具 profile”；
5. 当前是否有活动直调任务；不要在活动任务期间重启桥接。

当前状态（2026-12-20 17:33 左右）：

- 本机 NInfer：**已停止**，GPU 约 943 MiB；
- DSH-SAG 桥接：**active**，active=0、queued=0、maxConcurrency=1；
- 测试服模式：**WIKI_DSH**；
- DSH u1 profile：**完整 profile**（患者/指南/习惯三个 SAG MCP，基础工具未禁用）；
- `sag-wiki-retrieval` skill：已保留诊断检索预算优化版；
- 活动诊断任务：**无**。

## 1. 本机 NInfer 启动和停止

### 1.1 路径（注意拼写）

- 可执行文件：`E:\model-tuning\ninfer-all-2026-12-17.1\ninfer-windows-x64-cuda13.4-sm75-80-86-89-120a-b87bdbefe67c\ninfer-serve.exe`
- 配置目录：`D:\medkb\data\diagnosis-sag\ninfer-qwen4`（注意是 **ninfer**，不是 infer）
- 128K thinking 配置：`D:\medkb\data\diagnosis-sag\ninfer-qwen4\medai-diagnosis-128k.ini`
- no-thinking 测试配置：`...\medai-diagnosis-128k-nothinking.ini`（当前不用于临床稳定性测试）
- 模型 ID：`qwen4-35b-a3b`
- 本机监听：`127.0.0.1:5080`；stats：`8099`

### 1.2 启动（PowerShell）

```powershell
$exe = 'E:\model-tuning\ninfer-all-2026-12-17.1\ninfer-windows-x64-cuda13.4-sm75-80-86-89-120a-b87bdbefe67c\ninfer-serve.exe'
$cfg = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\medai-diagnosis-128k.ini'
$out = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\engine-auto.out.log'
$err = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\engine-auto.err.log'
$p = Start-Process -FilePath $exe -ArgumentList @('--config',$cfg,'--host','127.0.0.1','--port','5080','--stats-port','8099','--admin-token',$env:NINFER_ADMIN_TOKEN) -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$p.Id
```

启动后必须验证：

```powershell
Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5080/health'
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
```

预期：

- `/health` 返回 `status=ok`；
- 5070 显存约 10GB 被 NInfer 占用；
- 首次加载约需数十秒。

### 1.3 停止

优先通过本机进程停止，避免把管理 token 写进日志：

```powershell
Get-Process -Name 'ninfer-serve' -ErrorAction SilentlyContinue | Stop-Process
```

确认：

```powershell
Get-Process -Name 'ninfer-serve' -ErrorAction SilentlyContinue
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
```

### 1.4 硬约束

- RTX 5070 12GB，128K 仅支持单并发；不要尝试并行跑多例。
- 128K 约占用 10GB 显存；启动前确认游戏/其他推理进程已停止。
- no-thinking 两次测试均失败：task 240（SAG 审计 `patientAllScoped` 失败）、task 241（DSH exit=1）；未修复工具合规前不要用于临床批次。
- SAG 首次患者检索常见约 169 秒冷启动，后续检索几十 ms；不要将首例慢误判为模型挂死。
- 正确的目录/程序名是 `ninfer-qwen4`、`ninfer-windows...`、`ninfer-serve.exe`；多次启动错误均来自写成 `infer-*`。

## 2. 测试服 DSH-SAG 桥接

### 2.1 当前配置

- 服务：`medai-dsh-sag-bridge`（systemd），工作目录 `/opt/medai/dsh-sag-bridge`
- 监听：`172.21.0.1:8790`
- 桥接健康：`curl -s http://172.21.0.1:8790/health`（在测试服务器上）
- 服务环境关键项：
  - `DSH_SETTINGS_FILE=/opt/medai/dsh-sag-bridge/settings-ninfer.yaml`
  - `BRIDGE_MAX_CONCURRENCY=1`
  - `BRIDGE_TIMEOUT_SECONDS=3600`
  - `NINFER_GATEWAY_KEY` 在 root-only drop-in 中，禁止输出/外传
- 主后端配置：`dsh.sag.bridge.timeout-seconds=3600`
- DSH 模型设置文件：`/opt/medai/dsh-sag-bridge/settings-ninfer.yaml`
  - provider：`local-ninfer`
  - baseURL：`http://43.136.168.212:5080/v1`
  - model：`qwen4-35b-a3b`
  - `contextWindow: 81920`
  - `maxTokens: 24576`
  - 通过 `NINFER_GATEWAY_KEY` 访问本机 NInfer 网关
- 注意：当前桥接是 **DSH 直连本地 NInfer 网关**，不经过主后端 `/api/dsh-llm`。之前 `/api/dsh-llm` 曾因代理固定使用 DeepSeek API Key 导致本地模型 401；不要在没有改为按模型取 Key 前把 DSH 指向 `/api/dsh-llm`。
- 模式：测试服 `WIKI_DSH`（不是 `DEFAULT`）。

### 2.2 启动/检查/避免重启

```bash
# 在测试服务器上
systemctl is-active medai-dsh-sag-bridge
curl -s http://172.21.0.1:8790/health
```

需要重启时：

```bash
sudo systemctl restart medai-dsh-sag-bridge
sleep 2
systemctl is-active medai-dsh-sag-bridge
curl -s http://172.21.0.1:8790/health
```

**重要：活动任务期间不要重启桥接。** 桥接重启会中止该进程内所有排队/执行中的 DSH 任务；2026-12-20 批量时一次重启造成 21 例失败。重启前先看 `active=0`、`queued=0`，并确认主服务没有直调任务在处理。

### 2.3 DSH profile 和 skill

当前 u1 profile：`/srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml`
- 当前为完整 profile：患者、指南、习惯三个 SAG MCP 都挂载；
- 诊断批次为了减少工具数量和上下文，可使用已保存的 8 工具 profile。

已保存文件：

- 完整 profile 基线：`/opt/medai/dsh-sag-bridge/profiles/cordis.patch-full.yml`
- 诊断 8 工具 profile：`/opt/medai/dsh-sag-bridge/profiles/cordis.patch-diagnosis-8tools.yml`
- 当前 u1 profile 备份：`cordis.patch.yml.bak-*`（在 u1 profile 同目录）

切换（先确认无活动任务，并先备份当前文件）：

```bash
cp /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml.bak-profile-$(date +%Y%m%d-%H%M%S)
cp /opt/medai/dsh-sag-bridge/profiles/cordis.patch-diagnosis-8tools.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml
```

恢复完整 profile：

```bash
cp /opt/medai/dsh-sag-bridge/profiles/cordis.patch-full.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml
```

profile 按任务启动时读取，不需要为切换 profile 重启桥接；但不要在活动任务上改变其运行中会话的外部状态。

Skill 文件：

- `/srv/dsh-platform/users/u1/workspace/.dsh/skills/sag-wiki-retrieval/SKILL.md`
- 已加入诊断检索预算：最多 6 次患者 search、优先四组合并、必须习惯检索、禁止重复主题和指南库；
- 备份：`SKILL.md.bak-20261220-skill-optimize`。

## 3. 使用方式

### 3.1 确认模式

```bash
# 在测试服务器上，用测试账号 0001/123 登录后查询
# GET /api/ai-generation-mode
# 预期 mode=WIKI_DSH
```

如果模式不是 `WIKI_DSH`，不要直接跑本地模型批次；先恢复模式并确认回退路径。

### 3.2 单例诊断

优先通过页面「诊断分析」触发；`WIKI_DSH` 下会创建 `AI_DIRECT_TASK`，不创建 Prompt。任务完成后：

- 结果表 `PROMPTRESULT`：`SourceType=DSH_DIRECT`、`PromptId=null`、`LlmRoute=sag-wiki/dsh`；
- 任务表 `AI_DIRECT_TASK`：`Status=COMPLETED`、`ResultId` 已写入；
- 查询任务：`GET /api/ai/directTask/{taskId}`。

自动化脚本如使用 `savePrompt`，注意：
- `promptTemplateName=诊断分析`；
- `WIKI_DSH` 下返回直调任务，不要按 PromptId 路径处理；
- 同一患者/模板存在 `PENDING/PROCESSING` 任务时后端会复用，避免重复提交。

### 3.3 5 例/批量测试

- 直调 worker 线程池 core/max=2，桥接 maxConcurrency=1，本地 NInfer 单并发；
- 单例耗时约 3–10 分钟（thinking + skill 优化后波动）；首次 SAG 检索可能约 169 秒；
- 推荐逐例提交并轮询，避免把几十条同时压到桥接；
- 批次结束、确认无活动任务后，恢复完整 profile，再考虑停止 NInfer。

### 3.4 会话/工具轨迹

- 桥接默认会删除隔离运行目录，正常成功/失败会话不保留；
- 如需人工检查 tool call，必须临时保留运行目录并在检查后清理；原始会话含患者资料，不能长期留在普通临时目录；
- 本次 skill 优化后 5 例复跑的详细调用记录见：
  - `doc/调研/DSH诊断5例详细工具调用-20261220.md`
  - `med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T1直调实施记录-20261220.md` 第 9 节。

## 4. 常见故障和判断

| 现象 | 优先检查 |
|---|---|
| `DSH+SAG桥接调用超时或不可达` | 桥接是否 active、是否刚重启、任务是否排队、`BRIDGE_TIMEOUT_SECONDS`/主服 timeout |
| DSH `exit=1` | NInfer 是否在运行、桥接是否被重启、当时上下文是否过大、模型请求日志；不能只归因于模型 |
| SAG 审计 `patientAllScoped` | 患者搜索是否都限定患者根目录；no-thinking 下更容易出现 |
| 结果为空 | DSH 是否真的完成、是否被用户停止、桥接是否清理 |
| 首例 2–3 分钟才回复 | SAG 患者检索冷启动，查看 NInfer 日志等待/加载情况 |
| 50K+ 上下文、压缩 | 检索次数过多或单次返回过大；检查 skill/profile/检索预算 |
| 单例 10+ 分钟 | thinking + 多轮工具调用 + SAG 检索 + 单并发；先看工具调用数和压缩次数 |

## 5. 操作顺序汇总

### 启动诊断前

1. 启动本机 NInfer 128K，确认 `/health` 与 GPU；
2. 确认桥接 active、active/queued 为 0；
3. 确认模式 `WIKI_DSH`；
4. 如需快速诊断，切换 8 工具 profile；否则保留完整 profile；
5. 按需触发任务，逐例监控。

### 停止/收尾

1. 等待活动任务结束，确认桥接 active/queued 为 0；
2. 恢复完整 profile（如使用了 8 工具 profile）；
3. 关闭 NInfer，释放 GPU；
4. 清理保留的会话/临时脚本，尤其含患者数据或患者列表的文件。

## 6. 相关文档

- [测试服务器三类任务wiki+DSH-T1直调实施记录-20261220.md](../../med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T1直调实施记录-20261220.md)
- [DSH诊断5例详细工具调用-20261220.md](../../doc/调研/DSH诊断5例详细工具调用-20261220.md)
- [诊断分析增量复核与DSH分析过程保存-讨论记录-20261220.md](../整体方案/诊断分析增量复核与DSH分析过程保存-讨论记录-20261220.md)
- 桥接源码和配置：`/opt/medai/dsh-sag-bridge/`
- 主后端配置：`/home/liuzh2008/public/med_ai_assistant_workspace/med_ai_assistant_1.0_bs_backend/deploy/main-linux-testServer/config/application.properties`

---

**新会话收到类似“用本地模型跑诊断 / 看 DSH 分析”的任务时，先读本手册第 0 节和第 5 节，再决定是否启动 NInfer。**
