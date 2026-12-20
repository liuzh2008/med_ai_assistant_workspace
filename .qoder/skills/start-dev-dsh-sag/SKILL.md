---
name: start-dev-dsh-sag
description: 开发机 100.66.1.3 的 DSH+SAG-wiki 环境检查和启动。用户输入 /start-dev-dsh-sag，或要求检查/启动开发机 DSH、DSH 平台、SAG、NInfer、DSH-SAG bridge、本地 MedAi 主后端时使用。
---

# 检查并启动开发机 DSH+SAG-wiki

## 适用

- 用户输入 `/start-dev-dsh-sag`；
- 用户要求检查开发机 `100.66.1.3` 的 DSH / SAG-wiki 是否启动；
- 用户要求启动 DSH Web 平台、SAG、NInfer、DSH-SAG bridge 或本地 MedAi 主后端；
- 用户准备在本机跑完整 MedAi 诊断直调链路。

## 边界

- 只操作开发机 `100.66.1.3` 的 Windows 原生环境。
- **不要操作本机 DSH `3083`，也不要碰 `3081`**。
- 不要使用测试服务器 `100.66.1.4` 的端口或配置来代替本机环境。
- 本机环境根目录是 `D:\medai-dev`，不是 MedAi 主仓库。
- 脚本会读取 `D:\medai-dev\config` 下的测试密钥；不要输出密钥值。

## 直接执行

在开发机上运行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\start-dev-dsh-sag.ps1'
```

该脚本会：

1. 调用 `start-dev-core.ps1`，检查并启动：
   - Oracle；
   - SAG `24783–24785`；
   - NInfer `5080`；
   - DSH-SAG bridge `8791`；
   - 本地 MedAi 主后端 `8081`。
2. 检查 DSH 平台端口：
   - 网关 `3220`；
   - u1 `3121`；
   - u2 `3122`。
3. 三个平台端口都运行时直接返回；任一端口未运行时，只重启这三个端口对应的平台进程，刷新 token 状态后重新启动网关。
4. 不修改或停止 DSH `3083`。

脚本是幂等的：已经运行的组件会跳过。

## 使用前注意

- DSH 平台重启会中断平台正在运行的会话；如果正在跑交互任务，先确认再重启。
- DSH 平台依赖本地 MedAi `8081` 提供登录校验；如果 `8081` 或 Oracle 未启动，先让脚本启动 core。
- 如果只需要跑 MedAi 诊断直调，不需要启动 DSH Web 平台 `3220/3121/3122`，只需要 bridge `8791`。
- bridge 使用的 `DSH_PROFILE` 必须是 `headless`；脚本已显式设置。不要继承本机默认的 `DSH_PROFILE=web`。

## 启动后的预期端口

| 组件 | 地址 |
|---|---|
| DSH 平台网关 | `http://100.66.1.3:3220` |
| DSH u1 | `127.0.0.1:3121` |
| DSH u2 | `127.0.0.1:3122` |
| 开发 SAG 患者 | `127.0.0.1:24783` |
| 开发 SAG 习惯 | `127.0.0.1:24784` |
| 开发 SAG 指南 | `127.0.0.1:24785` |
| NInfer | `127.0.0.1:5080` |
| DSH-SAG bridge | `127.0.0.1:8791` |
| 本地 MedAi 主后端 | `127.0.0.1:8081` |
| 原开发 DSH Web | `127.0.0.1:3083`（不要操作） |

平台账号：`1657` → u1，`0001` → u2（测试密码 `123`）。

## 检查命令

```powershell
# 查看脚本输出
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\start-dev-dsh-sag.ps1'

# 平台入口
Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:3220/login'

# 核心接口
Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8791/health'
Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:5080/health'
Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8081/api/health'

# 端口
netstat -ano | findstr ":3220 :3121 :3122 :24783 :24784 :24785 :8791 :5080 :8081 :3083"
```

## 诊断测试（可选）

启动后需要验证 MedAi 诊断链路时：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\medai-dev\test-dev-diagnosis.ps1' -PatientId '<患者ID>'
```

测试脚本会检查 `WIKI_DSH`、`bridgeConfigured`，提交 `诊断分析` 并轮询直调任务；只输出任务元数据，不输出生成正文。患者 ID 由使用者提供，不要写入项目文档。

## 故障判断

| 现象 | 检查 |
|---|---|
| 平台 3220 不通 | 看 `D:\medai-dev\dsh-platform\logs\gateway-dev.err.log` |
| u1/u2 不通 | 看对应 `u1-dev.out.log` / `u2-dev.out.log` |
| 平台登录失败 | 本地 MedAi `8081`、Oracle、平台 token 状态 |
| bridge 8791 不通 | 看 `D:\medai-dev\logs\bridge.err.log`，确认 `DSH_PROFILE=headless` |
| SAG 24783–24785 不通 | 用脚本检查端口；看 SAG 进程/数据目录 |
| NInfer 5080 不通 | 看 `D:\medai-dev\logs\ninfer.err.log`；确认 5070 显存 |
| `bridgeConfigured=false` | 本地 MedAi 重启时没有注入 bridge URL/token；重新运行 core 脚本 |

## 相关文档

- `doc/服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md`
- `doc/服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md`
