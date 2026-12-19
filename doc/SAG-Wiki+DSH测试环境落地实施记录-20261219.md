# SAG-Wiki + DSH 测试环境落地实施记录（2026-12-19）

> 对应方案：[SAG-Wiki+DSH测试环境落地方案-20261219.md](<SAG-Wiki+DSH测试环境落地方案-20261219.md>)
> 范围：测试服务器 `100.66.1.4` 第一阶段已实施；第二阶段（测试库真实数据）未执行，原因见 §5。
> 结论：`/srv/sag-wiki` 三实例已上线，验证 KB 可检索；测试环境 DSH（u1/u2）已接入三套 SAG MCP，并在测试服务器内用 DSH headless 实测调用成功。

## 1. 已完成内容

### 1.1 SAG-Wiki 数据根与三实例

- 安装 `@zleap-ai/sag@0.3.11`（Node `22.23.2`、npm `10.9.8`）。
- 数据根 `/srv/sag-wiki`（属主 `liuzh2008`，750）：
  - `instances/{patient,guidelines,habits}/{store,kb}`；
  - `config/{patient,guidelines,habits}.json`（不含明文 Key）；
  - `staging/`、`archive/`、`logs/`。
- 三把新 Key（分别限定到对应 KB 目录）写入 `/etc/sag-wiki/keys.env`（0600），不进入数据根、不入库、未打印。
- 三个独立 systemd 服务：`sag-wiki-patient`（24683）、`sag-wiki-habits`（24684）、`sag-wiki-guidelines`（24685），均 enabled/active，仅监听 `127.0.0.1`。
  - `sag api start` 会自动后台驻留并返回，因此用 `/usr/local/bin/sag-wiki-supervisor.sh` 每 15s 检查状态并拉起；`ExecStop` 执行 `sag api stop`。
  - 已实测 `systemctl restart sag-wiki-habits` 后 API 自动恢复。
- 验证 KB 播种（仅用于检索通路验证，不代表测试库真实数据）：
  - patient 249 文件、guidelines 337 文件、habits 22 文件；
  - `sag add` 三实例均为 `index_status: ready`；`sag check` 为 `index_ready: true`，数量与文件数一致；
  - `POST /v1/search`（`mode=fast`，limit=2）三实例均 HTTP 200、各返回 2 条，耗时约 3–31ms。
- 内存实测：三个 SAG service 进程 RSS 约 59–77MB（合计约 200MB）；测试服可用内存约 7.4GB。

### 1.2 测试环境 DSH 接入 SAG MCP

- 测试环境 DSH：`100.66.1.4:3200`，DSH `0.1.2-rc.1`，u1/u2 两实例。
- 备份后修改 u1/u2 的 `profiles/web/cordis.patch.yml`，各增加三个 `@deepseek-ai/dsh-mcp-client` 条目：
  - `sag-patient` → `http://127.0.0.1:24683/mcp`
  - `sag-guidelines` → `http://127.0.0.1:24685/mcp`
  - `sag-habits` → `http://127.0.0.1:24684/mcp`
  - 均为 `streamable-http`，`Authorization: Bearer ${SAG_*_KEY}`，`toolCallTimeoutMs: 60000`。
- 新增 systemd drop-in `/etc/systemd/system/dsh-platform.service.d/sag-mcp.conf`，加载 `/etc/sag-wiki/keys.env`；重启 `dsh-platform` 后网关与 u1/u2 正常。
- 验证：
  - u1/u2 的 `dsh web --dump-config` 均 exit 0，三套 MCP 条目/服务器名/URL 数量均为 3；
  - u1/u2 DSH 进程环境变量名包含 `SAG_PATIENT_KEY`、`SAG_GUIDELINES_KEY`、`SAG_HABITS_KEY`（未输出值）；
  - `100.66.1.4` 内隔离 DSH headless（同一 `0.1.2-rc.1`，独立 `DSH_HOME`，u1 模型配置）实测调用成功：
    - `mcp__sag-guidelines__search`（心力衰竭 利尿 监测，mode=fast，limit=2）→ 2 条；
    - `mcp__sag-habits__search`（高血压 分级 危险分层，mode=fast，limit=2）→ 2 条；
    - `mcp__sag-patient__folders` → `/srv/sag-wiki/instances/patient/kb`。
  - DSH 侧日志未检出 `sag_` Key 泄漏。

### 1.3 新增检索技能

- 新增 [sag-wiki-retrieval/SKILL.md](<../.qoder/skills/sag-wiki-retrieval/SKILL.md>)，并部署到测试环境 u1/u2 工作区的 `.dsh/skills/sag-wiki-retrieval/SKILL.md`。
- 技能约束：`search` 必须 `mode: "fast"`；诊断分析只查患者库 + 习惯库（指南/诊断标准不检索）；患者检索按病例 `paths` 限定；不得编造或输出 PII。

### 1.4 顺带修复：测试服 llmproxy 注册路径漂移

- 现象：DSH headless 首次调用模型返回 `AUTH: 401`。
- 根因：`sync-machines.sh` 仍写入工作区旧路径，而测试服 `med-ai-execution-server` 实际挂载 `/opt/medai/execution-linux-test/config/execution` 到容器 `/app/config`；u1–u8 均未在有效配置中注册。
- 处理：
  - 备份并更新测试服 `/srv/dsh-platform/gateway/sync-machines.sh`（同时更新仓库副本 `DSH-custom/gateway-prototype/sync-machines.sh`），默认路径改为 `/opt/medai/execution-linux-test/config/execution/application-execution.properties`，支持 `EXEC_PROP` 覆盖；
  - 补注册 u1–u8，重启 `med-ai-execution-server`，健康检查 200；
  - 验证 u1–u8 的 `/api/dsh-llm/chat/completions` 均 HTTP 200。
- 影响：测试环境 DSH 的模型调用恢复；注册后 u3–u8 的 token 仍在 `.llmproxy-tokens` 中，但对应实例未启用。

### 1.5 备份位置

- 集中备份：`/srv/dsh-platform/backups/20261219-sag-mcp/`（u1/u2 原始 profile、package.json、systemd unit、drop-in、sync-machines.sh 原文件、预检状态）。
- u1/u2 的 profile 同目录备份：`cordis.patch.yml.bak-20261219-sag-mcp`。

## 2. 验收清单

| 项 | 结果 |
|---|---|
| 三套 SAG systemd active/enabled | ✅ |
| 三端口仅回环监听 24683/24684/24685 | ✅ |
| `sag check` 数量 249/337/22、index_ready | ✅ |
| `/v1/search` mode=fast 三实例 200 | ✅ |
| 测试环境 DSH u1/u2 profile 含三套 SAG MCP | ✅ |
| DSH headless（0.1.2-rc.1）三工具调用成功 | ✅ |
| Key 未进日志/仓库，权限 600 | ✅ |
| 本机 3081/3083、24681/24682 未改动 | ✅ |
| 测试服无 OOM | ✅（可用约 7.4GB） |

## 3. 运维速查

```bash
# 服务
systemctl status sag-wiki-patient sag-wiki-guidelines sag-wiki-habits dsh-platform

# 单实例检索状态（不要打印 Key）
SAG_DATA_DIR=/srv/sag-wiki/instances/patient/store \
  /opt/node22/bin/node /opt/node22/lib/node_modules/@zleap-ai/sag/bin/sag.cjs api status --json

# 入口
# 测试 DSH：http://100.66.1.4:3200
# SAG MCP：127.0.0.1:24683/24684/24685/mcp
```

## 4. 变更文件（仓库）

- 方案：`doc/SAG-Wiki+DSH测试环境落地方案-20261219.md`
- 本记录：`doc/SAG-Wiki+DSH测试环境落地实施记录-20261219.md`
- 技能：`.qoder/skills/sag-wiki-retrieval/SKILL.md`
- 修复：`DSH-custom/gateway-prototype/sync-machines.sh`
- 记忆库：`记忆库/决策与设计.md`、`记忆库/环境与配置.md`

## 5. 未完成：第二阶段（测试库真实数据）

- 测试服务器当前后端源码停在 `2026-11-05`，没有 `com.example.medaiassistant.sag` 包；当前运行的测试服主服务镜像是 `0.9.338`（构建于 `2026-11-25`），也不包含 `2026-12-18` 的 6 个 SAG 提交。SAG-Wiki 阶段一提交为 `2026-12-18`，中间跨一个月代码与可能的 SQL/镜像差异。
- 因此未在本次执行“部署阶段一后端 + 测试库回填”。当前 `/srv/sag-wiki` 中是验证 KB（6 例/249 文件、指南 337、习惯 22），不是测试库全量数据。
- 第二阶段建议单独立项：核对测试服主服务版本、SQL、镜像构建/回滚链，再部署并用测试库重建 KB；不得把跨版本部署混入本记录。
- 浏览器内真实会话尚未人工逐条走查；当前证据为 profile 校验、进程环境变量与测试服 headless 实测。

## 6. 回滚

1. `sudo systemctl disable --now sag-wiki-patient sag-wiki-guidelines sag-wiki-habits`
2. 恢复 `/srv/dsh-platform/users/u1|u2/dsh-home/profiles/web/cordis.patch.yml`（从 `20261219-sag-mcp` 备份），删除 `/etc/systemd/system/dsh-platform.service.d/sag-mcp.conf`。
3. 删除 `/etc/systemd/system/sag-wiki-*.service`、`/usr/local/bin/sag-wiki-supervisor.sh`；`systemctl daemon-reload`；重启 `dsh-platform`。
4. 停止并删除 `/srv/sag-wiki` 与 `/etc/sag-wiki/keys.env`。
5. 恢复 `sync-machines.sh`（如需回退 llmproxy 修复）；注意测试服执行服配置的备份在 `application-execution.properties.bak-*`。

## 7. 注意

- 验证 KB 含非 ASCII 路径，属于本地验证资产；第二阶段重建 KB 时应从空 store 开始，避免 SAG 0.3.11 非 ASCII 删除监听缺陷留下旧索引。
- 日志会打印 DSH bootstrap token（含 token 的 URL），不要外传。
- Key 只在 `/etc/sag-wiki/keys.env` 和测试服环境变量中；不要复制到仓库或聊天记录。
