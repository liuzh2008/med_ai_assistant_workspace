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
| Node | `D:\tools\node-v22.23.2-win-x64` | — |

## 访问方式

- 平台入口：`http://100.66.1.3:3220`
- 账号映射：`1657` → u1；`0001` → u2（测试密码 `123`）
- u1：诊断 8 工具 profile（患者、习惯）
- u2：完整 SAG profile（患者、指南、习惯）
- 两个 DSH 实例的模型设置均指向本地 NInfer：
  - provider：`local-ninfer`
  - model：`qwen4-35b-a3b`
  - baseURL：`http://43.136.168.212:5080/v1`
  - contextWindow：81920；maxTokens：24576

## 本地 MedAi 主后端的定位

当前只作为平台网关的登录/用户校验后端：

- 已启动 `dev` profile，端口 `8081`；
- 启动参数关闭了 `scheduling.auto-execute.enabled` 和 `prompt.submission.enabled`，避免本地库任务被自动提交到测试执行服务器；
- 本地 Oracle：`127.0.0.1:1521/FREE`；
- 登录和 `/api/users/{userId}` 校验已通过。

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

## 注意事项

- **不要杀或改本机 DSH 3083**；它仍是当前开发用 DSH Web。
- DSH 实例重启后，启动日志中的 bootstrap token 会变化；网关依赖 `state\u1.token`、`state\u2.token`。重启实例后必须同步刷新 token 并重启网关，否则实例引导失败。
- 源测试服 DSH 的旧 sessions 已清理，不复制患者历史会话。
- 平台网关的 bootstrap token、NInfer key、SAG key 均在 `D:\medai-dev\config` 或平台运行目录中，不要输出到日志或聊天。
- 测试服的 DSH-SAG bridge 尚未整体迁移到 Windows；本机当前完成的是 DSH Web + SAG MCP + NInfer + 本地 MedAi 认证链路。
