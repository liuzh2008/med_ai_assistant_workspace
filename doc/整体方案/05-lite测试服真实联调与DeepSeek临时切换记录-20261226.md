# 05-lite 测试服真实联调与 DeepSeek 临时切换记录

- 日期：2026-12-26
- 状态：已完成测试服真实联调；测试服务器 DSH 目标模型经 04 网关默认使用 DeepSeek 官方 API，生产 qwen4/4080S 未接
- 关联设计：[通用对话平台设计](<通用对话平台设计-20261224.md>)
- 关联 TDD：[TDD 实施指南 §9](<TDD实施指南-通用对话平台05-lite-20261226.md>)
- 关联部署登记：[部署清单](<../部署清单.md>)

## 1. 本次范围

1. 在本机启动 Qwen3.5-4B-Instruct 意图服务，测试服务器意图接口接入该本机服务。
2. 接入 DSH QA worker：测试服务器 DSH worker 领取 `TaskKind=QA`，使用目标 profile 执行 QA 任务。
3. 本机 NInfer/qwen4 停止后，临时把 DSH QA 目标模型切到 DeepSeek official API。
4. 部署测试服务器后端/前端，并在测试服务器执行真实 Cypress 联调。

## 2. 实际部署

### 2.1 后端与前端

- 后端源码提交：`cb29135b`；部署 JAR SHA-256：`ca061ba470d7934d8bb1d916ca62b98fa395fd859ba1f887f4ee6a54f5c85738`。
- 前端源码提交：`614e009`；镜像：`med-ai-assistant-frontend:20261226-05lite2`；服务资产：`app.39baed47.js`。
- 测试服后端容器：`med-ai-main-server`；前端容器：`med-ai-assistant-frontend-ra`。
- 后端配置：`medai.conversation.intent-provider=qwen35-http`，本机意图代理 `http://172.21.0.1:18081/v1`，模型 `qwen3.5-4b`。
- 前端配置：测试构建启用 `VUE_APP_CONVERSATION_ASSISTANT_ENABLED=true`。

### 2.2 本机 Qwen3.5-4B 意图服务

- 模型：`D:\models\qwen3.5-4b-instruct\Qwen3.5-4B-Instruct-Q4_K_M.gguf`。
- 引擎：llama.cpp CPU，端口 `18080`，`--device none -ngl 0 -t 4 -c 8192 -np 4 --jinja`。
- API key：测试服后端配置中使用本地 key；不在本记录、仓库或日志中保存。
- 测试服务器宿主 TCP 代理：`medai-intent-4b-proxy.service`，监听 `172.21.0.1:18081`，转发到 `100.66.1.3:18080`。
- 意图路由本地验证：13/13；测试服务器 `/api/conversation/intent` 返回 200/ADMISSION_RECORD。

### 2.3 DSH QA worker/profile

- 测试服务器 worker：`medai-dsh-worker-systemd`。
- `BRIDGE_WORKER_TASK_KINDS=diagnosis,treatment,record,QA`。
- 目标实例 profile：`/opt/medai/dsh-sag-bridge/profiles/cordis.patch-deepseek.yml`。
- 模型 provider/model：`deepseek-official` / `deepseek-v4-flash`，profile 的 `baseURL` 指向 04 模型网关 `http://127.0.0.1:3290/v1`。
- 04 模型网关：`/readyz` ok，模型池 `dsh` = `deepseek-v4-flash`，节点 `deepseek-official` → `https://api.deepseek.com/v1`。
- handoff 配置：`DSH_HANDOFF_PROVIDER=deepseek-official`、`DSH_HANDOFF_MODEL=deepseek-v4-flash`。
- p1-s2/p1-s3 的 `DSH_PROFILE_PATCH` 均已切到该 profile。
- 本机 NInfer/qwen4 已停止；04 网关已经不再指向 NInfer。

## 3. 可验证证据

- 本机 4B 意图 13/13 正确；测试服务器真实意图接口返回 `ADMISSION_RECORD`（4B 路由）。
- 测试服务器真实 QA 任务：
  - task 324（EGFR）COMPLETED，结果来自 DeepSeek QA。
  - task 327（ADMISSION_RECORD）COMPLETED，结果来自 DeepSeek QA。
  - task 328（FIRST_PROGRESS，账号 0001）COMPLETED，结果 42584，DeepSeek QA，耗时 58.079s。
  - task 330（EGFR）COMPLETED，经 04 模型网关使用 DeepSeek；真实 Cypress 再次通过。
  - task 332（PREOP_DISCUSSION，术前讨论记录）COMPLETED，resultId 42588，经 04 网关 DeepSeek。
  - task 334（PREOP_DISCUSSION，术式“冠脉造影术”）COMPLETED，resultId 42590；意图确认卡显示“附加信息 冠脉造影术”，结果“拟手术名称”为冠状动脉造影。
  - task 321（ADMISSION_RECORD）在 NInfer 下 900 秒超时，作为历史失败保留。
- 04 模型网关：`/readyz` 200，DeepSeek 节点 healthy，模型 `deepseek-v4-flash`。
- 真实 Cypress `conversation-assistant-real.cy.js`：1 passing；真实登录 → 选患者 → 4B 意图 → 确认 → DeepSeek QA → 页面结果。
- 真实 Cypress `conversation-assistant-preop-confirm.cy.js`：1 passing；术前讨论确认卡显示“附加信息 冠脉造影术”。
- 既有 API 契约 Cypress：3 passing。
- Java 相关测试：41 条通过；Node QA 契约：12 条通过；前端窗口状态：7 条通过；前端构建通过。
- 测试服务器实际部署配置备份：`/home/liuzh2008/medai/rollback-05lite-20261226-184256/`；DSH/DeepSeek 配置备份：`/home/liuzh2008/medai/rollback-05lite-deepseek-20261226-194136/`；04 网关/DeepSeek 切换备份：`/home/liuzh2008/medai/rollback-04-deepseek-20261226-200621/`。

## 4. 回滚/恢复

1. 恢复目标模型：重新启动 NInfer/qwen4；将 04 网关配置恢复为备份中的 qwen4 配置，将 `/etc/medai/dsh-sag-bridge.env` 中 `BRIDGE_SYSTEMD_PROFILE_PATCH`、`DSH_HANDOFF_PROVIDER`、`DSH_HANDOFF_MODEL` 恢复为 ninfer/qwen4，恢复 `/run/medai-dsh/p1-s2.env`、`p1-s3.env` 的 profile，重启 gateway、p1-s2/p1-s3 与 worker。备份见上述路径。
2. 恢复后端：用 `/home/liuzh2008/medai/rollback-05lite-20261226-184256/app.jar.bak` 回 `med-ai-main-server:/app/app.jar` 并重启。
3. 回滚前端：旧镜像 `med-ai-assistant-frontend:20261226-dsh` 仍保留；可重建容器使用旧镜像。
4. 本机意图服务：停止 llama-server，测试服务器停止 `medai-intent-4b-proxy.service`；测试服后端需同时改回 `intent-provider=rule`，否则意图接口不可用。
5. DeepSeek API key 位于 `/etc/medai/dsh-instance.env` 与 `/etc/medai/dsh-model-gateway.env`（root-only）；切回 NInfer 后可移除。

## 5. 已知边界

- 4B、DeepSeek 目标（经 04 网关）及测试服部署均为测试环境联调，不是生产部署。
- DSH QA 当前复用目标 profile；未拆独立的 DSH 路由 profile，意图路由由 Java 4B 承担。
- eGFR 当前由通用 QA Prompt 生成，未接入确定性公式工具；入院记录/首次病程的完整目标 skill 与临床质量验收未完成。
- 本机 llama-server、测试服 TCP 代理、DSH worker 是三个独立运行点；重启/进程退出后必须同时恢复，否则意图或 QA 链路会失败。
