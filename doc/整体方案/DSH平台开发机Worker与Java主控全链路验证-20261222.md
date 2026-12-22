# DSH 平台开发机 Worker 与 Java 主控全链路验证

- 日期：2026-12-22
- 环境：开发机 `100.66.1.3`（Windows）；Java 主后端 `0.9.338`（后端 HEAD `164dbf55` 重新构建）；DSH `0.2.1-rc.2`；Node `v24.11.1`；本地 Oracle；本地 NInfer `5080`；开发 SAG `24783/24784`
- 边界：未操作测试服务器；未触碰本机 DSH `3083`、开发平台 `3220/3121/3122`
- 本轮变更（开发机）：重建并重启本地 MedAi 后端 `8081`；开发库执行 `V0_9_197`；验证后恢复 `MAIN_SERVICE`；保留迁移前备份表

## 一、前置修复

开发机原有 `8081` 进程启动于 2026-12-20，运行期间 `target/med_ai_assistant_backend-0.9.338.jar` 被后一次构建覆盖成 3.5MB 的 thin jar，导致 worker 端点出现 `ClassNotFoundException`（HTTP 500）。

处理：

1. 备份开发库 `AI_DIRECT_TASK`：创建 `AI_DIRECT_TASK_BAK_20261222`，12 行；迁移前活动任务数为 0。
2. 停止旧进程，按后端当前 HEAD 重新 `mvn -B "-DskipTests" "-Dmaven.test.skip=true" package`，生成 128.5MB fat jar。
3. 以 `NODE_WORKER` 模式启动新后端；Flyway 执行 `V0_9_197`，新增列/索引核对通过（`UK_AI_DIRECT_TASK_ACTIVE`、`UK_AI_DIRECT_TASK_DEDUPE`、领取/租约/轮次索引等）。
4. 验证结束后恢复为默认 `MAIN_SERVICE` 模式，保持开发平台可继续用旧桥接链路。

## 二、验证方式

使用正式脚本 [verify-worker-java-e2e.mjs](<../../scripts/dsh-verify/verify-worker-java-e2e.mjs>)：

- Java 主控 `8081` 以 `NODE_WORKER` 运行，`dsh.worker.api-key` 与 `DSH_WORKER_API_KEY` 一致；
- 脚本启动隔离 DSH A/B（u1 SAG 8 工具 profile，技能预装在 `DSH_HOME/skills/sag-wiki-retrieval`）；
- 脚本启动临时模型网关 `127.0.0.1:3290`，DSH profile 的 provider 指向网关，参数为 `131072/65536`；
- worker 通过真实 Java worker API 领取任务，执行 DSH Web session，完成后回传；
- 通过 `/api/ai/savePrompt` 提交一个“诊断分析”任务并轮询 `/api/ai/directTask/{taskId}`。

脚本只输出任务元数据，不输出临床正文、患者 ID 或密钥；临时 DSH home/工作区、模型网关、worker 在结束后清理。

## 三、结果

### 3.1 正式脚本结果（主证据）

| 项 | 结果 |
|---|---|
| 脚本退出 | `exit=0`，`pass=true` |
| 任务 | `taskId=14`，`COMPLETED`，`resultId=39381` |
| 路由 | `sag-wiki/dsh` |
| 耗时 | 241,240ms |
| 提交回执 | `source=DSH_DIRECT`、`status=SUBMITTED`；任务表 `Source=MANUAL` |
| worker | `dev-worker-76356`；事件 `worker.task.claimed` 1 次、`worker.task.done` 1 次；无错误 |
| DSH 实例/session | `dev-a`；`session-519b4b3e-03fc-44e6-9240-5daecf7f166c` |
| 数据库任务元数据 | `Status=COMPLETED`、`TaskKind=diagnosis`、`Priority=1`、`AttemptCount=1`、`MaxAttempts=3`、`RetrievalMode=B` |
| 证据包 | `EP-BAFD3AB289C90457704C7ED8`；哈希 `bafd3ab289c90457704c7ed812485b9728e613d9d3bd0c72fe6a2cbe8a6d02ed` |
| 审计 | `AuditJson` 长度 1,558 字符；结果 `Status=SUCCESS`、`PromptId=NULL`、`SourceType=DSH_DIRECT`、`DirectTaskId=14`、正文长度 6,410 字符 |
| 诊断输出契约 | 诊断列表/数据冲突点/下一步建议/删除建议四段均存在；审计附录不存在 |

### 3.2 预验证（临时脚本）

另一次相同链路的临时脚本运行（task 13）也通过：`resultId=39380`、耗时 147,814ms、`dev-a`、`AttemptCount=1`、`RetrievalMode=B`、`AuditJson` 长度 1,427、正文长度 5,685；四段存在、审计附录不存在。两次运行说明链路可重复。

## 四、验证后环境状态

- 本地 `8081` 已恢复默认 `MAIN_SERVICE`（进程命令行不含 `--ai.direct-task.executor-mode=NODE_WORKER`）；
- `/api/ai-generation-mode`：`mode=WIKI_DSH`、`bridgeConfigured=true`；
- 开发平台 `3220/login` 返回 200；桥接 `8791` `active=0`、`queued=0`；
- `3290` 已释放；临时 `dsh-worker-java-dev-*` 目录为 0；
- 开发库任务统计：`COMPLETED=9`、`FAILED=5`、活动任务 0；
- 开发库保留 `AI_DIRECT_TASK_BAK_20261222`（迁移前数据）；
- 开发机临时 worker API key 文件在 `D:\medai-dev\config\dsh-worker.env`（未入库，不输出值）。

## 五、覆盖范围与未覆盖项

已验证：

- 01 Java 主控：真实 Oracle 库上的 `V0_9_197`、任务领取/租约/心跳、worker 接口、结果与审计分离；
- 02：证据包引用与哈希、诊断输出四段和质量护栏；
- 03：真实 worker、DSH Web A/B、单活跃/槽位、worker 回传；
- 04：DSH profile 经临时模型网关访问 NInfer，网关 \(131072/65536\) 参数链路；
- G2：`DSH_HOME/skills` 技能加载在真实 worker 任务中生效。

未覆盖：

- 06 通过 worker 的自动切换（本次未启用 `BRIDGE_SWITCH_ENABLED`；06 仅有独立隔离切换验证）；
- P0-1 systemd 生命周期适配器；
- 测试服 DSH `0.3.0-rc.4`、测试服 Oracle/容器部署；
- 23 模板全量 E2E；
- 分册 05 AI 问答。

## 六、复跑说明

1. 开发机后端以 `NODE_WORKER` 启动，并设置与 `DSH_WORKER_API_KEY` 一致的 `dsh.worker.api-key`；
2. 运行前加载 `D:\medai-dev\config` 内的 NInfer/SAG/测试账号/测试患者配置，不输出值；
3. 从仓库根目录执行：

```powershell
node scripts/dsh-verify/verify-worker-java-e2e.mjs
```

4. 验证完成后把后端恢复默认 `MAIN_SERVICE`，避免开发平台任务停留在 worker 队列。
