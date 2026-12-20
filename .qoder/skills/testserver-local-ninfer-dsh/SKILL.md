---
name: testserver-local-ninfer-dsh
description: 测试服务器本地 NInfer+Qwen4 与 DSH-SAG 的启动、运行、排查和收尾。用于用户要求用本地模型跑诊断分析、切换 NInfer/Qwen4、检查 DSH+Wiki 桥接、运行或排查本地诊断批次、保存或核对 DSH 工具调用时。
---

# 测试服务器本地 NInfer+Qwen4 与 DSH-SAG 运行

## 何时使用

- 用户说“用本地模型”“NInfer”“Qwen4”“本地 Qwen4”“DSH+Wiki 跑诊断”；
- 用户要检查 NInfer 是否启动、DSH-SAG 桥接是否正常、WIKI_DSH 模式是否正确；
- 用户要跑单例、5 例稳定性测试或批量本地诊断；
- 用户要核对 DSH 工具调用、SAG 审计、耗时或超时；
- 用户要停止本地诊断、释放 5070 显存、恢复 DSH profile。

## 不适用

- 只做云端 DeepSeek、`DEFAULT` 或普通 Prompt 流程：不要启动本机 NInfer，也不要把模式改成 `WIKI_DSH`；
- 只做增量诊断的方案讨论：这是设计讨论，不是本地模型启动任务；
- 修改 NInfer 模型权重、训练或压测：不在本 skill 范围。

## 先读

完整操作手册：`doc/服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md`。

先读手册第 0 节和第 5 节，再按下面步骤操作。不要把 2026-12-19 的“模型仍 DeepSeek / 桥接并发 2”旧记录当当前状态。

## 当前默认状态（以现场检查为准）

- 本机 NInfer：默认停止；使用前必须在 RTX 5070 上启动；
- DSH-SAG 桥接：测试服务器 `medai-dsh-sag-bridge`，health `http://172.21.0.1:8790/health`；
- 测试服模式：`WIKI_DSH`；
- u1 DSH profile：当前通常是完整 profile；诊断批次可用 8 工具 profile；
- 诊断 skill：测试服 `sag-wiki-retrieval` 已加入检索预算优化；
- 当前没有活动诊断任务时，桥接应为 `active=0, queued=0`。

## 操作顺序

### 1. 启动前检查

```powershell
Get-Process -Name 'ninfer-serve' -ErrorAction SilentlyContinue
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
```

```powershell
ssh testserver "systemctl is-active medai-dsh-sag-bridge; curl -s -m 5 http://172.21.0.1:8790/health"
```

确认：

- NInfer 是否已运行；
- 5070 当前显存是否被游戏/其他推理占用；
- 桥接是否 active，`active/queued` 是否为 0。

### 2. 启动 NInfer（thinking、128K）

```powershell
$exe = 'E:\model-tuning\ninfer-all-2026-12-17.1\ninfer-windows-x64-cuda13.4-sm75-80-86-89-120a-b87bdbefe67c\ninfer-serve.exe'
$cfg = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\medai-diagnosis-128k.ini'
$out = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\engine-auto.out.log'
$err = 'D:\medkb\data\diagnosis-sag\ninfer-qwen4\engine-auto.err.log'
$p = Start-Process -FilePath $exe -ArgumentList @('--config',$cfg,'--host','127.0.0.1','--port','5080','--stats-port','8099','--admin-token',$env:NINFER_ADMIN_TOKEN) -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$p.Id
```

验证：

```powershell
Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5080/health'
```

- 预期 `status=ok`；
- 5070 显存通常占用约 10GB；
- 首次加载需要数十秒，不要立即判定失败。

注意：正确的目录和程序是 `ninfer-qwen4`、`ninfer-windows-x64...`、`ninfer-serve.exe`。多次启动错误来自写成 `infer-*`。

### 3. 检查测试服链路

```powershell
ssh testserver "systemctl is-active medai-dsh-sag-bridge"
ssh testserver "curl -s http://172.21.0.1:8790/health"
```

模式查询使用 `GET /api/ai-generation-mode`（测试账号 `0001/123` 登录后带上 Bearer Token），不要在测试服创建长期临时脚本。预期：

- `mode=WIKI_DSH`；
- `bridgeConfigured=true`；
- 桥接 `active=0, queued=0, maxConcurrency=1`。

### 4. 选择 DSH profile

当前 u1 完整 profile：`/srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml`

已保存的可复用 profile：

- 诊断 8 工具精简版：`/opt/medai/dsh-sag-bridge/profiles/cordis.patch-diagnosis-8tools.yml`
- 完整基线：`/opt/medai/dsh-sag-bridge/profiles/cordis.patch-full.yml`

诊断 8 工具 profile 只保留 skill、患者 SAG、习惯 SAG，禁用 bash/pwsh/fs/web/subagent/workflow/goal/todo 等基础工具。适合本地 Qwen4 诊断批次；完整 profile 适合其他 DSH 场景。

切换前确认没有活动任务并备份当前 profile：

```bash
cp /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml.bak-profile-$(date +%Y%m%d-%H%M%S)
cp /opt/medai/dsh-sag-bridge/profiles/cordis.patch-diagnosis-8tools.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml
```

批次结束后恢复完整 profile：

```bash
cp /opt/medai/dsh-sag-bridge/profiles/cordis.patch-full.yml \
   /srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml
```

不要在活动任务期间重启桥接或切换 profile。桥接重启会杀掉排队/执行中的 DSH 任务；2026-12-20 曾因此造成 21 例失败。

### 5. 诊断入口

- UI：诊断分析页触发；`WIKI_DSH` 下创建 `AI_DIRECT_TASK`，不创建 Prompt；
- 任务完成后：`PROMPTRESULT.SourceType=DSH_DIRECT`、`PromptId=null`、`LlmRoute=sag-wiki/dsh`；
- API：`POST /api/ai/savePrompt`，`promptTemplateName=诊断分析`；轮询 `GET /api/ai/directTask/{taskId}`；
- 同一患者/模板已有 `PENDING/PROCESSING` 任务时会被复用。

### 6. 单例/批量约束

- 本机 NInfer 单并发，RTX 5070 12GB；不要并行跑多例；
- 桥接 maxConcurrency=1，主调度直调 worker core/max=2，实际仍由单 NInfer 串行；
- 单例通常约 3–10 分钟，首例 SAG 患者检索可能约 169 秒冷启动；
- 批量优先逐例提交/轮询，不要把几十条同时压入桥接；
- 诊断 skill 已设置患者检索预算：最多 6 次患者 search、优先四组合并、必须至少 1 次习惯 search、禁止指南库重复检索；
- skill 是软约束，复杂病例仍可能超预算；若要全量稳定，需要在桥接层增加硬预算/路径强制。

### 7. 停止和收尾

1. 等待桥接 `active=0, queued=0`，确认无活动诊断任务；
2. 如使用 8 工具 profile，恢复完整 profile；
3. 停止本机 NInfer，释放 GPU：

```powershell
Get-Process -Name 'ninfer-serve' -ErrorAction SilentlyContinue | Stop-Process
```

4. 清理本次临时脚本、患者列表和会话目录，特别是含患者资料的文件。

## 故障判断

| 现象 | 优先检查 |
|---|---|
| `DSH+SAG桥接调用超时或不可达` | 桥接 active、是否刚重启、任务排队、主服/桥接 timeout |
| DSH `exit=1` | NInfer 是否在运行、桥接是否被重启、上下文/请求日志、工具调用数 |
| `patientAllScoped` | 患者 search 是否都限定患者根目录；no-thinking 更容易出现 |
| 结果为空 | 任务是否被停止、DSH 是否正常退出、桥接是否清理 |
| 首例慢 | SAG 患者检索冷启动；查看 NInfer 等待/加载 |
| 50K+ 上下文或压缩 | 检索次数、单次返回字符、skill/profile 配置 |
| 单例 10 分钟以上 | thinking + 多轮工具 + SAG + 单并发；先看工具数和压缩 |

## 已知边界

- **no-thinking 不用于临床**：两次测试均失败（`patientAllScoped`、DSH exit=1）；需要先解决工具调用合规和硬预算。
- DSH 默认会删除隔离运行目录；工具调用明细如果要人工核对，需要临时保留 run 目录，且检查后删除。原始会话含患者资料，不要放到长期普通目录。
- DSH 模型当前直连本地 NInfer 网关；不要直接改回主后端 `/api/dsh-llm`，除非先解决代理按模型取 API Key 的问题。
- 节点异常时不要重复重启桥接；先查 `active/queued` 和 NInfer 健康。

## 参考资料

- [启动使用手册](../../../doc/服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md)
- [T1 实施记录](../../../med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T1直调实施记录-20261220.md)
- [5例详细工具调用](../../../doc/调研/DSH诊断5例详细工具调用-20261220.md)
- [诊断分析增量复核与DSH分析过程保存讨论记录](../../../doc/整体方案/诊断分析增量复核与DSH分析过程保存-讨论记录-20261220.md)
