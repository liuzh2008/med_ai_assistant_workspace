# DSH平台测试服0.3.0与Oracle预检-20261222

**日期：** 2026-12-22
**范围：** 测试服务器 `100.66.1.4` 的阶段 0 只读预检（不修改现有服务/配置）；隔离临时 DSH 进程用于 0.3.0 Web API 与包装脚本冒烟。
**结论：** 0.3.0 Web API 兼容性与包装脚本冒烟通过；Oracle 迁移前置条件满足（活动任务 0、旧索引存在、无重复键）。**NInfer 上游不可达，新模型网关/全量部署验收为 No-Go**；P0-1 安全边界与后端发布方式仍需确认。

## 1. 预检结果总表

| 检查项 | 结果 | 判定 |
|---|---|---|
| 主后端容器 | `med-ai-main-server` healthy；`/api/health` 200（overallStatus=UP） | 通过（基本健康） |
| `/actuator/health` | 503，body `status=DOWN`，仅暴露 `liveness/readiness` 组；容器健康检查仍 healthy | 需确认（现有端点行为，不是本次变更引入） |
| 主后端版本 | 容器 `/app/version.txt` = `0.9.281`；`/app/app.jar` 128,421,709 字节（2026-12-20） | 待升级 |
| 测试服源码 | 根仓库 HEAD `cf03e73`；后端工作区 HEAD `93bc5a86`；后端工作区有未提交 deploy 配置与 `PromptExecutionController.java` 改动 | 发布前核对/备份 |
| 本地后端基线 | 后端 HEAD `164dbf55`，POM revision `0.9.338` | push 授权或构建包方式待确认 |
| 旧 CLI 桥接 | `medai-dsh-sag-bridge` active；`/health` `active=0, queued=0, maxConcurrency=1`；仍为 24 模板旧 CLI | 空闲；P0-1 尚未部署 |
| DSH 版本 | `0.3.0-rc.4`；Node `v22.23.2`；`/usr/local/bin/dsh` 是指向 `/opt/node24/bin/dsh` 的 shell 包装 | 通过 |
| DSH 0.3.0 Web API 冒烟 | 隔离临时 home/端口 3141，使用旧 `/api/dsh-llm` 最小 profile；create/list/selectModel/follow(bootstrap+snapshot)/prompt/page/cancel 全部通过；正文 2 字符 `OK`；取消探针 `accepted=true`、turn/end `aborted` | 通过（不含新 NInfer 网关） |
| systemd 包装脚本冒烟 | 隔离临时 home/端口 3142，经 `systemd-dsh-instance.mjs` 启动 `/usr/local/bin/dsh`；启动/URL 捕获/认证/list 通过；runtime 文件 0600；日志无 token；SIGTERM 后退出并删除 runtime | 通过 |
| NInfer | 从测试服访问 `http://43.136.168.212:5080/health` 与 `http://127.0.0.1:5080/health` 均失败（curl 000）；开发机本地 NInfer 当前停止 | **No-Go** |
| 端口 | 3131/3132/3133/3290 空闲；3101/3102/3103/3200 仍监听，未改动 | 通过 |
| 资源 | 内存 15GiB（约 7.0GiB 可用）；`/srv` 247GiB 可用；负载约 1.17 | 通过 |
| Oracle 容器 | `med-ai-oracle` healthy；服务 `XE`（也提供 `FREEPDB1/XEPDB1`）；后端数据源 URL 指向 `100.66.1.4:1521/XE` | 通过 |
| `AI_DIRECT_TASK` | owner `SYSTEM`；总数 265；`PENDING/PROCESSING`=0；COMPLETED=128；FAILED=137；活动重复 0 | 迁移前置满足 |
| 旧索引 | `IDX_AI_DIRECT_TASK_DEDUPE` 存在，`NONUNIQUE`；`DedupeKey` 重复组 0 | 迁移前置满足 |
| `V0_9_197` | 新 18 列计数 0（未执行）；旧索引仍在 | 待执行，需冻结任务并备份 |
| P0-1 代码审查 | 首轮不通过；整改后结论有条件通过；同 UID/root-only 安全边界仍待确认；真实 systemd/sudo 部署验证未做 | 有条件待办 |

## 2. DSH 0.3.0 Web API 冒烟细节

使用测试服 DSH `0.3.0-rc.4`，临时 home/端口 3141，最小 profile 仅配置 `llm-pi-ai` 指向测试服旧模型端点 `http://127.0.0.1:8082/api/dsh-llm`，复用现有 u1 的短期模型授权环境（不落盘、不打印）。未使用 SAG 工具、未使用患者数据。

通过的调用链：

- `session/create`、`session/list`
- `session/selectModel`（`medai-llmproxy/deepseek-v4-flash`）
- `session/follow`：WebSocket 建连、snapshot、事件流
- `session/prompt`：`只回复 OK，不要调用任何工具。`，turn/end=`completed`，最终正文 `OK`
- `session/page`：按 lastSeq 读取到 20 条记录
- `session/cancel`：另开一个长文本 session，cancel `accepted=true`，turn/end=`aborted`
- 脚本退出码 0；临时 home/进程已清理

说明：本次 0.3.0 冒烟使用旧 `/api/dsh-llm` 模型端点，证明 DSH Web API 协议与 03/06 的 `DshWebClient` 适配一致；**不证明新 04 模型网关或 NInfer 上游可用**。

包装脚本冒烟：经 `systemd-dsh-instance.mjs` 在临时 home/端口 3142 启动 DSH 0.3.0，`bootstrap/authenticate/list` 通过，runtime 状态文件权限 `600`，stdout/stderr 无 token，SIGTERM 后子进程退出且 runtime 文件删除。未安装/启动真实 systemd 单元，也未验证受限 sudo helper。

## 3. Oracle 只读预检

- 连接方式：测试服 `med-ai-oracle` 容器内 `sqlplus`，只执行 SELECT；使用容器管理口令的环境变量，不输出口令。后端数据源确认指向 `//100.66.1.4:1521/XE`。
- `AI_DIRECT_TASK` owner：`SYSTEM`。
- 数据量：265；状态分布：COMPLETED 128、FAILED 137、PENDING/PROCESSING 0。
- 旧索引：`IDX_AI_DIRECT_TASK_DEDUPE` 存在，`NONUNIQUE`。
- 重复检查：`DedupeKey` 重复组 0；活动任务（按 PatientId+TemplateName）重复组 0。
- `V0_9_197` 状态：新增 18 列计数 0，尚未执行；说明当前主后端尚未升级到包含该迁移的版本。
- 判定：迁移前置条件满足；执行前仍需冻结入口、CTAS/备份 `AI_DIRECT_TASK`、核对旧 `PROCESSING`（当前 0）与索引重建，并遵守维护窗口。

## 4. No-Go 与待确认

1. **NInfer 上游不可达**：测试服到 `43.136.168.212:5080` 与 `127.0.0.1:5080` 均失败；开发机 NInfer 停止。需确认新的可达上游（或启动/暴露本地 NInfer）后，才能做 04 网关与全量验收。
2. **P0-1 安全边界**：worker 与 DSH 实例当前同为 `liuzh2008`；runtime token 与 `lifecycle-state.json` 为 0600，但同 UID 进程理论上可读/可调 helper；`root-only` 隔离未实现。见 [P0-1 审查报告](../../med_ai_assistant_1.0_bs_backend/doc/代码审查/2026-12-22-DSH平台分册06-P0-1-systemd生命周期适配器代码审查.md) 与 README。部署前需决定接受测试服风险还是先实现分离 UID/root-only。
3. **后端发布方式**：测试服后端容器为 0.9.281，本地后端 0.9.338；需明确允许 push 还是采用构建包上传；测试服后端工作区有未提交改动，部署前需备份/核对。
4. **维护窗口**：阶段 1 备份、阶段 2 Oracle 迁移/主后端、后续 01–06 验收需窗口；23 模板批量需另留时间。
5. **`/actuator/health` 503**：容器健康且 `/api/health` UP；需在后端升级时确认该端点/分组行为，避免被误判为部署失败。

## 5. 未改动声明

本次预检未修改测试服现有 systemd 服务、DSH 平台实例（3101/3102/3103/3200）、旧桥接、主后端、Oracle 数据；仅创建并在结束后应清理 `/tmp` 下的隔离验证目录与临时脚本。未执行 `V0_9_197`、未重启/替换容器、未推送代码。
