# SAG-Wiki + DSH 测试环境落地实施记录（2026-12-19）

> 对应方案：[SAG-Wiki+DSH测试环境落地方案-20261219.md](<SAG-Wiki+DSH测试环境落地方案-20261219.md>)
> 范围：测试服务器 `100.66.1.4`；第一阶段（数据根/三实例/验证 KB + DSH MCP）与第二阶段（测试库真实数据）均已完成。
> 结论：`/srv/sag-wiki` 三实例在线，测试环境 DSH（u1/u2）已接入三套 SAG MCP；测试库数据已回填并重建索引（患者 6802 文件、指南 337、习惯 22），DSH headless 复验成功。

## 1. 第一阶段：数据根、三实例与验证 KB

- 安装 `@zleap-ai/sag@0.3.11`（Node `22.23.2`、npm `10.9.8`）。
- 数据根 `/srv/sag-wiki`（属主 `liuzh2008`，750）：
  - `instances/{patient,guidelines,habits}/{store,kb}`；
  - `config/{patient,guidelines,habits}.json`（不含明文 Key）；
  - `staging/`、`archive/`、`logs/`。
- 三把新 Key（分别限定到对应 KB 目录）写入 `/etc/sag-wiki/keys.env`（0600），不进入数据根、不入库、未打印。
- 三个独立 systemd 服务：`sag-wiki-patient`（24683）、`sag-wiki-habits`（24684）、`sag-wiki-guidelines`（24685），均 enabled/active，仅监听 `127.0.0.1`。
  - `sag api start` 会自动后台驻留并返回，因此用 `/usr/local/bin/sag-wiki-supervisor.sh` 每 15s 检查状态并拉起；`ExecStop` 执行 `sag api stop`。已实测 restart 后 API 恢复。
- 先用本机验证 KB 播种：患者 249 文件、指南 337 文件、习惯 22 文件；三实例 `sag add` 均为 ready、`sag check` 数量一致、`/v1/search`（`mode=fast`）HTTP 200。
  - 验证 KB 已作为历史种子；患者验证 KB 备份在 `/srv/sag-wiki/backup/patient-validation-kb-20261219.tgz`。当前 KB 已由测试库数据替换（见 §3）。
- 内存实测：三个 SAG service 进程 RSS 约 59–77MB（合计约 200MB）；测试服可用内存约 7.4GB。

## 2. 测试环境 DSH 接入 SAG MCP

- 测试环境 DSH：`100.66.1.4:3200`，DSH `0.1.2-rc.1`，u1/u2 两实例。
- 备份后修改 u1/u2 的 `profiles/web/cordis.patch.yml`，各增加三个 `@deepseek-ai/dsh-mcp-client` 条目：
  - `sag-patient` → `http://127.0.0.1:24683/mcp`
  - `sag-guidelines` → `http://127.0.0.1:24685/mcp`
  - `sag-habits` → `http://127.0.0.1:24684/mcp`
  - 均为 `streamable-http`，`Authorization: Bearer ${SAG_*_KEY}`，`toolCallTimeoutMs: 60000`。
- 新增 systemd drop-in `/etc/systemd/system/dsh-platform.service.d/sag-mcp.conf`，加载 `/etc/sag-wiki/keys.env`；重启 `dsh-platform` 后网关与 u1/u2 正常。
- u1/u2 的 `dsh web --dump-config` 均 exit 0，三套 MCP 条目/服务器名/URL 数量均为 3；DSH 进程环境变量包含三个 `SAG_*_KEY` 名称（未输出值）；DSH 日志未检出 Key 泄漏。
- 新增 [sag-wiki-retrieval/SKILL.md](<../.qoder/skills/sag-wiki-retrieval/SKILL.md>)，并部署到 u1/u2 工作区的 `.dsh/skills/sag-wiki-retrieval/SKILL.md`：`search` 必须 `mode: "fast"`；诊断分析只查患者库 + 习惯库；患者检索按病例 `paths` 限定；不得编造或输出 PII。

### 2.1 顺带修复：测试服 llmproxy 注册路径漂移

- 现象：DSH headless 首次调用模型返回 `AUTH: 401`。
- 根因：`sync-machines.sh` 仍写入工作区旧路径，而测试服 `med-ai-execution-server` 实际挂载 `/opt/medai/execution-linux-test/config/execution` 到容器 `/app/config`；u1–u8 均未在有效配置中注册。
- 处理：备份并更新测试服 `/srv/dsh-platform/gateway/sync-machines.sh`（同时更新仓库副本 `DSH-custom/gateway-prototype/sync-machines.sh`），默认路径改为实际执行配置文件，支持 `EXEC_PROP` 覆盖；补注册 u1–u8，重启 `med-ai-execution-server`，健康检查 200；验证 u1–u8 的 `/api/dsh-llm/chat/completions` 均 HTTP 200。

## 3. 第二阶段：部署阶段一后端并用测试库真实数据回填

- 测试服原主服务镜像 `0.9.338`（2026-11-25 构建）不含 2026-12-18 的 6 个 SAG 提交；测试服后端源码仓库停在 2026-11-05 且有未提交改动。
- 本次未 push；采用**测试服务器内独立源码构建**：
  - 将当前后端工作树中构建所需文件打成快照，在 `/home/liuzh2008/sag-build-20261219/src` 构建；
  - 测试服 Maven 3.8.7 + JDK 21.0.13 构建 JAR；Docker 构建新镜像 `main-linux-testserver-med-ai-main:sag-20261219` 与 `:latest`；
  - 原镜像保留为 `:pre-sag-20261219`。
  - 注意：本地后端 `.git` 存在损坏的松散对象（`git bundle`/`git archive` 均失败，如 `9aacfde…`、`10563d1d…`），故本次使用工作树源码快照而非 git bundle；测试服源码仓库在当时也未同步到新版本（部署后已同步，见 §3.3）。
- 测试服主服 compose 增加：
  - 环境变量 `SAG_WIKI_ROOT=/srv/sag-wiki`；
  - 绑定挂载 `/srv/sag-wiki:/srv/sag-wiki:rw`；
  - 容器重建后 `/api/health` 200，镜像 version.txt 仍为 `0.9.338`。
- 测试库数据回填（`POST /api/admin/sag-wiki/backfill?workers=4`，账号 0001）：
  - `target=64`、`records=6802`、`written=6802`、`shards=1745`、`failures=0`、`notices=1`；
  - 指南、习惯导入结果：`guidelines pages=337 written=0 skipped=337 deleted=0`；`habits pages=22 written=0 skipped=22 deleted=0`（应用启动时的同步钩子已完成首次导入）；
  - 容器内未配置 `SAG_CLI`，因此导入/启动时的显式 `sag add` 触发失败（`SAG_CLI 未配置`）；已在宿主机手工执行 `sag add` 建立索引，后续文件变更依赖 SAG 文件监听。

### 3.1 文件权限问题与修复

- 容器内以 root 写入 KB，`AtomicSagFileWriter` 使用 `Files.createTempFile`，文件默认 `0600`；SAG 服务以 `liuzh2008` 运行，无法读取（首次回填后患者/习惯文件出现 root:600）。
- 修复：`AtomicSagFileWriter` 原子替换后设置 POSIX `0644`（非 POSIX 忽略）；新增 `AtomicSagFileWriterTest` 在 Linux 下断言 `rw-r--r--`，测试通过。仓库提交：`b8d8f818`（权限修复与测试）、`93bc5a86`（compose 挂载）。
- 对已存在的 root:600 KB 文件执行了只读权限修正；重建镜像后再次回填，患者 6802 文件均为 root:644、`unreadable=0`。

### 3.2 复验结果

- SAG 索引：患者 **6802**、指南 **337**、习惯 **22**；`sag check` 均 `index_ready=true`。
- `mode=fast` 检索：三实例均 HTTP 200；患者“诊断”查询约 2.5s（宽泛查询），指南 33ms、习惯 3ms。
- 测试服隔离 DSH headless 使用测试库数据复验成功：
  - guidelines 2 条、首条 heading 为“心力衰竭 · 专家共识 · EC-HF-11 · 电解质监测与补充 / 指标明细”；
  - habits 2 条、首条 heading 为“高血压分级及危险分层规范”；
  - patient folders 返回 `/srv/sag-wiki/instances/patient/kb`。
- 尚未在浏览器中人工逐条走查真实会话；证据为 profile 校验、进程环境变量、API 检索与 headless 实测。

### 3.3 测试服后端源码仓库同步（部署后）

- 部署时测试服后端 `main` 停在 `70ba955d`（2026-11-05），有 18 个已跟踪修改、89 个未跟踪文件。
- 先 `git fetch origin main` 取到 `704d174a`（origin/main）；再通过本地 `704d174a..93bc5a86` 的 8 个提交 bundle 在测试服 fetch，随后 `git merge --ff-only`：测试服 `main` 已从 `70ba955d` 快进到 **`93bc5a86`**，与本地 HEAD 一致（6 个 SAG 提交 + `b8d8f818` 权限修复 + `93bc5a86` compose 挂载）。
- 为保留测试服原有部署配置：
  - 与新提交重叠的 9 个已跟踪改动保存在 `stash@{0}: pre-source-sync-20261219`；
  - 会被新树覆盖的未跟踪文件（`memory` 包 78 个文件、`scripts/verify-patient-memory-real-data.java`、`deploy/execution-linux/exec-trigger-consumer.sh`，共 80 个）已移至 `/home/liuzh2008/backups/backend-local-changes-20261219/untracked/`；
  - 全部已跟踪本地改动另存 `all-tracked-20261219.patch`；修改/未跟踪清单和同步前状态也已保存；
  - 其余 9 个已跟踪修改与 9 个未跟踪备份文件保留在工作区（非冲突的测试环境部署配置/备份），因此工作区不是完全 clean，但 HEAD 已对齐本地提交。
- 本地后端 `.git` 仍有 2 个损坏对象，未随本次同步修复；测试服源码仓库现在拥有完整、可读的本地 HEAD 对象。

## 4. 验收清单

## 4. 验收清单

| 项 | 结果 |
|---|---|
| 三套 SAG systemd active/enabled | ✅ |
| 三端口仅回环监听 24683/24684/24685 | ✅ |
| 测试库患者回填 target=64 / records=6802 / failures=0 | ✅ |
| `sag check` 数量 6802/337/22、index_ready | ✅ |
| `/v1/search` mode=fast 三实例 200 | ✅ |
| 测试环境 DSH u1/u2 含三套 SAG MCP | ✅ |
| 测试库数据下 DSH headless 三工具调用成功 | ✅ |
| KB 文件权限可读（unreadable=0） | ✅ |
| Key 未进日志/仓库，权限 600 | ✅ |
| 本机 3081/3083、24681/24682 未改动 | ✅ |
| 测试服主服 `/api/health` 200 | ✅ |

## 5. 运维速查

```bash
# 服务
systemctl status sag-wiki-patient sag-wiki-guidelines sag-wiki-habits dsh-platform

# 单实例检索状态（不要打印 Key）
SAG_DATA_DIR=/srv/sag-wiki/instances/patient/store \
  /opt/node22/bin/node /opt/node22/lib/node_modules/@zleap-ai/sag/bin/sag.cjs api status --json

# 主服（测试服）
curl -s http://100.66.1.4:8081/api/health
```

- 测试 DSH：`http://100.66.1.4:3200`；SAG MCP：`127.0.0.1:24683/24684/24685/mcp`。
- 容器内显式索引触发当前不可用（`SAG_CLI` 未配置）；需要立即重建索引时，在宿主机对三个 KB 执行 `sag add`。

## 6. 备份与回滚

- 测试服主服旧镜像：`main-linux-testserver-med-ai-main:pre-sag-20261219`（0.9.338，原始）；中间 SAG 镜像：`sag-20261219-pre-perm-fix`。
- compose 备份：`deploy/main-linux-testServer/docker-compose-main.yml.bak-20261219-sag`。
- 患者验证 KB：`/srv/sag-wiki/backup/patient-validation-kb-20261219.tgz`。
- 回滚主服：`docker tag main-linux-testserver-med-ai-main:pre-sag-20261219 main-linux-testserver-med-ai-main:latest`，再按原 compose 重建主服容器；回滚镜像后需恢复对应 compose 与容器挂载。
- 回滚 SAG 集成：停止三个 SAG 服务、恢复 u1/u2 profile 备份、删除 `dsh-platform.service.d/sag-mcp.conf` 并重启 DSH；备份在 `/srv/dsh-platform/backups/20261219-sag-mcp/`。
- 回滚 `sync-machines.sh` 路径修复：恢复 `/srv/dsh-platform/backups/20261219-sag-mcp/sync-machines.sh.bak-20261219`。

## 7. 变更文件

- 根仓库：`doc/SAG-Wiki+DSH测试环境落地方案-20261219.md`、本记录、`.qoder/skills/sag-wiki-retrieval/SKILL.md`、`DSH-custom/gateway-prototype/sync-machines.sh`、`DSH-custom/gateway-prototype/README.md`、`记忆库/`；测试服部署清单在 `doc/部署清单.md`。
- 后端仓库：`src/main/java/com/example/medaiassistant/sag/AtomicSagFileWriter.java`、`src/test/java/com/example/medaiassistant/sag/AtomicSagFileWriterTest.java`（`b8d8f818`）；`deploy/main-linux-testServer/docker-compose-main.yml`（`93bc5a86`）；SAG 阶段一提交 `cdf9931c`…`eaa384fc`。
- 测试服务器侧：`/srv/sag-wiki`、`/etc/sag-wiki/keys.env`、三个 systemd 单元与监督脚本、u1/u2 profile 与 DSH drop-in、`/srv/dsh-platform/gateway/sync-machines.sh`、主服 compose/镜像；构建临时目录 `/home/liuzh2008/sag-build-20261219` 保留作复核/回滚源。

## 8. 注意

- 测试服运行镜像版本仍为 `0.9.338` 标签；源码仓库已同步到本地 `93bc5a86`，与本地代码对齐；正式环境发布前仍应走标准发布链。
- 本地后端 `.git` 仍有 2 个损坏对象（blob `10563d1d…`、tree `9aacfde…`），本次未修复；测试服工作区保留 9 个非冲突部署配置修改、9 个未跟踪备份文件，冲突项在 `stash@{0}` 和备份目录，后续部署前需复核/按需恢复。
- 容器内未配置 `SAG_CLI`，显式索引触发日志会报 `SAG_CLI 未配置`；当前依靠宿主机 SAG 文件监听与手工 `sag add` 完成索引。
- SAG 0.3.11 对非 ASCII 路径的删除监听存在缺陷；新 KB 已改为 ASCII 路径，历史验证文件清理时需从空 store 重建。
- 日志会打印 DSH bootstrap token（含 token 的 URL），不要外传；Key 只在 `/etc/sag-wiki/keys.env` 和测试服环境变量中。
