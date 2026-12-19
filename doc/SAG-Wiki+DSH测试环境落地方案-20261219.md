# SAG-Wiki + DSH 测试环境落地方案（2026-12-19）

> 状态：用户已确认按本方案实施。
> 实施进度（2026-12-19）：第一阶段已完成，见 [实施记录](<SAG-Wiki+DSH测试环境落地实施记录-20261219.md>)；第二阶段未执行（测试服后端需跨版本部署，待单独确认）。
> 范围：测试服务器 `100.66.1.4`。分两阶段：第一阶段部署 SAG-Wiki 数据根、三实例、验证 KB，并接入测试环境 DSH 的 SAG MCP；第二阶段在部署阶段一 Java 能力后，用测试库真实数据重建 KB 并复验。
> 不做：生产部署、DSH 冲突版本裁定、病历/诊疗计划产品化、修改本机 3081/3083、触碰 24681/24682。

## 1. 已确认决策

| 项 | 决策 |
|---|---|
| 数据根 | 测试服务器宿主机 `/srv/sag-wiki`（位于源码仓库之外） |
| SAG 版本 | `@zleap-ai/sag@0.3.11`，使用 `/opt/node22` |
| 实例 | 患者 `24683`、习惯 `24684`、指南 `24685`，仅监听 `127.0.0.1` |
| 服务管理 | 三个独立 systemd 服务 |
| Key | 测试服务器新生成三把 Key，`/etc/sag-wiki/keys.env`（0600），不写入数据根、不入库 |
| 首步数据 | 先复制本机验证 KB（患者 249 文件、指南 337 文件、习惯 22 文件）跑通检索 |
| DSH | 测试环境 DSH（`100.66.1.4:3200`，u1/u2）接入三个 SAG MCP；DSH 自身的开发/测试统一使用该测试环境；日常写代码/写文档仍走 `http://100.66.1.3:3081/` |
| 范围 | 优先诊断分析已验收口径；检索必须显式 `mode=fast`；暂不做 DSH 冲突裁定 |

## 2. 现状（2026-12-19 核对）

- 测试服务器：磁盘可用约 264GB；Node `22.23.2`、npm `10.9.8`（`/opt/node22`）；**无 SAG CLI、无 2468x 监听、无 SAG 数据目录**。
- 测试服务器主后端容器 `med-ai-main-server` 当前没有 SAG 数据挂载；DSH 平台在宿主机运行（`/srv/dsh-platform`，u1/u2，DSH `0.1.2-rc.1`）。
- 本机验证资产（仅作第一阶段种子）：
  - 患者：`D:\medkb\data\patient-sag\kb`（249 文件）；
  - 指南：`D:\medkb\data\guideline-wiki\kb`（337 文件）；
  - 习惯：`D:\medkb\data\diagnosis-sag\habits`（22 文件）。
- 用 `sag api start` 启动 API 会自动后台驻留并返回；systemd 单元需带监督循环，`ExecStop` 执行 `sag api stop`。
- `sag api key create` 返回 JSON，字段含 `id`、`key` 等；Key 不得打印到日志/文档。

## 3. 目标形态

```text
/srv/sag-wiki/
  config/{patient,guidelines,habits}.json     # 不含明文 Key
  instances/{patient,guidelines,habits}/store/
  instances/{patient,guidelines,habits}/kb/
  staging/
  archive/
  logs/
```

- `/etc/sag-wiki/keys.env`（0600）：`SAG_PATIENT_KEY`、`SAG_HABITS_KEY`、`SAG_GUIDELINES_KEY`。
- `/usr/local/bin/sag-wiki-supervisor.sh`：按实例启动 `sag api start`，每 15s 检查 `sag api status --json`，异常重拉；停止时 `sag api stop`。
- `/etc/systemd/system/sag-wiki-{patient,guidelines,habits}.service`：分别设置 `SAG_DATA_DIR` 与端口，运行监督脚本。
- 测试环境 DSH：`/etc/systemd/system/dsh-platform.service.d/sag-mcp.conf` 注入 Key 环境变量；u1/u2 的 `profiles/web/cordis.patch.yml` 增加三个 `@deepseek-ai/dsh-mcp-client` 条目。
- 数据根先放验证 KB；第二阶段由 Java 阶段一能力写入测试库数据，需要时给 `med-ai-main-server` 加挂载与 `SAG_WIKI_ROOT`。

## 4. 第一阶段实施步骤

### 4.1 预检与备份

- 记录测试服务器内存、磁盘、端口、进程；确认 24683–24685 未被占用。
- 备份 u1/u2 的 `cordis.patch.yml`、`dsh-platform.service` 相关内容，备份名带 `20261219` 日期。
- 确认本机 24681/24682 不被触碰；不操作本机 3081/3083。

### 4.2 安装 SAG 与创建数据根

- `/opt/node22/bin/npm install -g @zleap-ai/sag@0.3.11`，确认 `sag --version`。
- 创建 `/srv/sag-wiki` 目录布局，属主 `liuzh2008`。
- 安装监督脚本、三个 systemd 单元；先不加入任何 Key。

### 4.3 生成 Key 与启动实例

- 分别以各实例 `SAG_DATA_DIR` 调用 `sag api key create --name ... --path <对应 kb> --json`，提取 `key` 写入 `/etc/sag-wiki/keys.env`（0600），不输出到终端日志。
- 写入三实例配置（不含 Key）。
- 启动三个 systemd 服务；确认仅监听 `127.0.0.1:24683/24684/24685`，`sag api status --json` 正常。

### 4.4 验证 KB 导入与索引

- 将本机验证 KB 分别复制到 `instances/<name>/kb`（只复制 KB，不复制旧 store/Key）。
- 以各实例 `SAG_DATA_DIR` 执行 `sag add <kb>`，执行 `sag check`、`sag api status`。
- 各实例做一次中文检索冒烟（`mode=fast`）；核对文件数 249/337/22、检索返回真实内容。

### 4.5 测试环境 DSH 接入 SAG MCP

- 在 `dsh-platform.service` 增加 drop-in，加载 `/etc/sag-wiki/keys.env`。
- u1/u2 的 web profile 各增加三个 MCP client：
  - `serverName`：`sag-patient` / `sag-guidelines` / `sag-habits`
  - `transport: streamable-http`
  - `url`：`http://127.0.0.1:<port>/mcp`
  - `Authorization: Bearer ${SAG_*_KEY}`
  - `toolCallTimeoutMs: 60000`
- 先执行 `dsh --profile web --dump-config` 验证配置；再重启 `dsh-platform.service`，检查 u1/u2 实例与网关日志。
- 验证三个 MCP server 的工具发现与调用；`search` 必须传 `mode: "fast"`。若 `0.1.2-rc.1` 不支持该配置，停止并另案评估升级，不硬改。
- 考虑在测试环境 DSH 中加入最小检索约定（skill 或提示词）：`mode=fast`、患者检索按病例路径限定、诊断标准不检索。检索约定不得包含患者数据/Key。

### 4.6 第一阶段验收

- 三个 SAG systemd 服务 active/enabled；端口只在回环监听；`sag api status --json` 与 `sag check` 正常。
- 中文检索患者/指南/习惯 KB 均返回真实内容；`mode=fast` 生效。
- 测试环境 DSH（u1/u2）工具列表可见 `mcp__sag-*`；至少一次 `folders`/`search(mode=fast)` 调用成功；无 Key/PII 进入日志。
- u1/u2 备份文件存在；本机 3081/3083、24681/24682 未被改动；测试服务器内存未触发 OOM。

## 5. 第二阶段（测试库真实数据）

- 部署 SAG-Wiki 阶段一 Java 能力到测试服务器（当前后端 0.9.338 之后的 SAG 提交未部署）；先核对部署链与测试服版本，避免影响现有测试容器。
- 给 `med-ai-main-server` 增加 `/srv/sag-wiki` 挂载与 `SAG_WIKI_ROOT`、Key 环境变量。
- 患者资料按阶段一口径回填测试库；指南、习惯从测试库/仓库重新导入；清理验证种子后重建 ASCII 路径 KB 与索引（旧验证 KB 含非 ASCII 路径，SAG 0.3.11 存在删除监听缺陷，重建时从空 store 开始）。
- 复验患者/指南/习惯检索与 DSH MCP，记录检索轨迹与验收证据。
- 若部署后端需要版本升级或重启测试容器，单独登记 [部署清单](<部署清单.md>)。

## 6. 回滚

- 停用并删除三个 `sag-wiki-*.service`、`/usr/local/bin/sag-wiki-supervisor.sh` 和 `/srv/sag-wiki`（先 `sag api stop`、确认无进程）。
- 删除 `/etc/sag-wiki/keys.env`；恢复 u1/u2 的 `cordis.patch.yml` 备份并移除 DSH drop-in；重启 `dsh-platform.service`。
- DSH 仅恢复配置，不动用户 `sessions`/工作区数据；不触碰本机 3081/3083。

## 7. 风险与注意

- **版本兼容**：测试环境 DSH 是 `0.1.2-rc.1`，MCP 能力此前在 `0.2.1-rc.2` 验证；以 `--dump-config` 和实际调用为准，不支持时不擅自升级。
- **内存**：测试服务器内存是硬约束（当前可用约 7.8GB）；先启动一个实例观察，再全部启动；SAG 实际占用需记录，必要时给服务加限制。
- **Key**：只放 0600 环境文件，不打印、不入库；DSH 环境变量注入需同样保证权限。
- **非 ASCII 路径**：第一阶段验证 KB 是旧验证资产，仅作种子；第二阶段重建 store 以避免旧索引残留。
- **PII**：SAG KB 含患者内容；检索验证只使用必要的最少查询，不把正文/检索结果打印到记录或日志。

## 8. 关联文档

- [SAG-Wiki 阶段一 MVP 实施总结](<SAG-Wiki阶段一MVP实施总结-20261219.md>)
- [SAG-Wiki 建设方案](<调研/SAG-Wiki建设方案-20261218.md>)
- [SAG-Wiki MCP 接入 DSH 调用测试](<调研/SAG-Wiki-MCP接入DSH调用测试-20261218.md>)
- [SAG-Wiki + DSH 最终确认结果](<调研/SAG-Wiki+DSH最终确认结果-20261218.md>)
- 另见项目根 `AGENTS.md` 的「DSH 使用环境」与铁律。
