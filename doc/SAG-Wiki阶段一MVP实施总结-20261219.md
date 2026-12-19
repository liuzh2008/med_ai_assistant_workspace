# SAG-Wiki 阶段一 MVP 实施总结（2026-12-19）

> 范围：2026-12-18 至 2026-12-19 按用户要求完成的 SAG-Wiki 阶段一 MVP T0 及后续补充。
> 逐条任务、实施细节和原始测试记录见 [TDD 实施指南](<TDD实施指南-SAG-Wiki阶段一MVP-20261218.md>) §8–§12；部署项见 [部署清单](部署清单.md)；长期事实见 [会话记忆](../记忆库/会话记忆.md)。

## 一、结论

- 阶段一 MVP 已完成：SAG 三实例隔离与检索脚本、患者资料回填导出、手动回填入口、检验/检查/医嘱/诊断/手术/病历来源映射、指南/习惯 KB 导入入口、患者资料夜间定时回填、指南/共识/临床规则同步后自动导入。
- 最终定向测试：Java **31 个测试类、201 个用例全绿**；Node 单测 23 pass、SAG 隔离烟测 4 pass。定向执行，未跑全量 `mvn test`。
- 已用本机 Oracle 真实数据进行接口验证：指南 337 页、习惯 22 页、患者 6859 条记录，患者 KB 二次回填 0 写入/6859 跳过；检索均可用。
- 所有改动仅本地提交，**未 push、未部署**；生产 DSH profile 未修改。

## 二、已交付能力

### 2.1 T0 基础设施（2026-12-18）

- Node 脚本：`scripts/sag-wiki/config.mjs`、`setup.mjs`、`search.mjs`、`sag-cli.mjs`，统一读取 `SAG_WIKI_ROOT`，三个实例（patient/guidelines/habits）隔离，禁止回退旧的本机验证根目录。
- Java 侧：`SagWikiPaths`、`PatientSagRecord`、路径解析、Markdown 渲染、原子写入、导出服务、导入分片 Planner。
- 版本裁定：入院记录/首次病程按“患者 + 住院 + 类型”系列裁定，同 `sourceTable + sourceId` 覆盖，默认取最后建立；多候选产生冲突提醒，不拼接多份记录。
- 主链路（生成、Resolver、导出）统一读取单个 active 版本；不调用 DSH 参与 T0 裁定。
- SAG 0.3.11 非 ASCII 路径删除监听缺陷已规避：KB 路径全部使用 ASCII slug，中文业务字段只保留在页面内容/frontmatter。

### 2.2 患者资料回填（2026-12-18）

- 调度范围：当前在院 + 12 个月窗口内患者；默认取本次/最近一次住院。
- 来源：EMR（入院记录、首次病程、其他病历）、检验、检查、长期/临时医嘱、诊断、手术、本系统病历记录；不纳入 AI 生成、摘要、QC、草稿类数据。
- 输出：`SAG_WIKI_ROOT/instances/patient/kb`；`PatientSagImportPlanner` 按 1–8 个写入者分片，同文档不会被分到不同分片；临时文件 + 原子替换，内容 hash 相同跳过。
- 手动入口：`POST /api/admin/sag-wiki/backfill?workers=4`，需 `CONFIG_MANAGE`；同步执行、单并发；运行中 409，缺 `SAG_WIKI_ROOT` 503；响应只含统计、冲突提醒和失败列表，不返回患者正文。
- 说明：手动回填入口只写文件，不主动执行 `sag add`；索引由 SAG 文件监听或定时任务触发。

### 2.3 指南/习惯 KB 导入（2026-12-18）

- 手动入口：
  - `POST /api/admin/sag-wiki/import/guidelines`
  - `POST /api/admin/sag-wiki/import/habits`
  - 均需 `CONFIG_MANAGE`，每实例单并发；运行中 409、非法实例 400、配置缺失 503。
- 指南来源：`QC_DISEASE_CONFIG`（启用病种）+ `QC_INDICATOR_CONFIG`（启用指标）+ `QC_INDICATOR_DETAIL`；生成 `<diseaseId>/<knowledgeSource>/<safeCode>.md`、病种索引、根索引。
- 习惯来源：优先 `clinical-rules/manifest.json + rules/*.json`（可用 `SAG_HABITS_SOURCE_DIR` 指定）；生产 Docker 镜像无该目录时回退运行表 `DIAGNOSIS_CLINICAL_RULES`。页面明确“院内诊断习惯，不是诊断标准”。
- 写入：`SagKnowledgeKbWriter` 使用 hash 跳过、原子写，并在页面非空时清理该实例 KB 下不再需要的 `.md`；页面为空时保留现有 KB。
- 索引：`SagCliIndexTrigger` 调用 `SAG_CLI add <instance kb>`，并通过 `SAG_DATA_DIR=<instance store>` 隔离；`SAG_CLI` 为 `.cjs` 时用 `SAG_NODE`/`node` 执行。
- 指南页面是**数据库知识条目（评估规则）**，不是指南/共识全文；索引页不替代原文。

### 2.4 患者资料夜间定时回填（2026-12-18）

- `PatientSagWikiBackfillScheduler`，仅 `prod`/`main` profile 生效。
- 默认每天 `02:00`（`Asia/Shanghai`），排在 01:00 夜间 HIS/LIS/EMR/医嘱同步之后；默认开启、workers=4。
- 调用 `PatientSagBackfillRunner` 后执行 `SagIndexTrigger.add("patient", paths)`；与手动回填共用单并发锁，运行中跳过。
- 配置：`sag.wiki.backfill.enabled/cron/zone/workers`，可用 `SAG_WIKI_BACKFILL_ENABLED/CRON/ZONE/WORKERS` 覆盖。
- 失败、运行中、索引异常只记录日志，不阻塞应用；日志不输出患者 PII/正文。

### 2.5 指南/共识/临床规则同步后自动导入（2026-12-18）

- `SagKnowledgeSyncHook` 已注入主服务器同步服务：
  - `QcStandardUpdateService` 两个入口（定时/手动 `/api/qc-standards/sync`）同步后导入 guidelines；
  - `ClinicalRuleUpdateService.updateFromExecutionServer(String)`（诊断规则）同步后导入 habits。
- 版本一致跳过、Redis 路径也触发导入，确保 KB 与数据库当前版本一致；诊疗规则当前无 KB loader，不导入。
- 导入失败/并发冲突只记录日志，不改变上游同步结果。
- 执行服务器侧 GitHub 缓存同步不直接写 Wiki；主服务器从执行服务器拉取并更新数据库后，再导入 KB。

## 三、关键设计口径

| 项目 | 口径 |
|---|---|
| 三实例路径 | `instances/{patient,guidelines,habits}/kb`，store 独立 |
| 患者范围 | 当前在院 + 12 个月入院窗口；当前/最近一次住院 |
| 时间字段 | EMR `event_time` 取 `DOC_TITLE_TIME`，回退 `RECORD_DATE`；不取 `MODIFIEDON` 作为事件时间 |
| 版本裁定 | 系列 = 患者 + 住院 + 类型；同源覆盖；平局/冲突产生提醒 |
| 文件写入 | 内容 hash 跳过；临时文件 + 原子替换；路径 ASCII |
| 并发 | 患者回填全局单并发；指南/习惯每实例单并发；同一实例导入运行中跳过 |
| 权限 | 管理员入口 `CONFIG_MANAGE`，并做应用层权限复核 |
| 索引 | 指南/习惯导入、定时患者回填显式 `sag add`；手动患者回填依赖 SAG 监听 |
| 安全 | Key 仅环境变量；接口/日志不返回患者正文、姓名、证件号等 PII |

## 四、真实数据验证

环境：本机 Oracle、本地后端 8099、临时 `SAG_WIKI_ROOT`、真实 `clinical-rules` 文件、真实 SAG CLI。测试临时服务/数据已清理，未触碰 24683–24685 验证实例。

| 验证项 | 结果 |
|---|---|
| 指南导入 | 337 页，2.4s，`indexTriggered=true`；`sag check` 337；fast 检索返回 2 条 |
| 习惯导入 | 22 页（21 条规则 + 索引），0.7s，`indexTriggered=true`；`sag check` 22；fast 检索返回 2 条 |
| 患者回填 | 64 名目标患者、6859 条记录、1758 个分片、1 条冲突提醒、0 失败；5.5s |
| 患者回填二次运行 | 0 写入 / 6859 跳过 |
| 患者 KB 手动索引 | `sag add` 22.3s；fast 检索返回 3 条 |
| 鉴权/校验 | 无 token 401；无 `CONFIG_MANAGE` 403；非法实例 400 |

## 五、测试与验证

- Node：单测 23 pass / 0 fail；SAG 隔离烟测 4 pass / 0 fail。
- Java：最终 SAG 相关 28 个测试类 185 用例，加既有同步服务/控制器回归 3 个测试类 16 用例，合计 **31 类 201 用例，Failures/Errors 均为 0**。
- 覆盖：范围选择、路径解析、版本裁定、冲突提醒、多来源表映射、分片导出、原子写入、指南/习惯生成、旧页清理、CLI 索引触发、并发锁、权限入口、定时调度、同步后导入钩子。
- 执行方式：`mvn test -Dtest=...` 定向执行；Node 使用明确文件命令；未运行全量 `mvn test`。

## 六、提交与部署状态

后端提交（本地，未 push）：

| 提交 | 内容 |
|---|---|
| `cdf9931c` | T0 患者回填导出、版本裁定阶段一、主链路不拼接 |
| `eada771d` | 手动回填 runner 与管理员入口 |
| `59f94302` | 检验/检查/医嘱/诊断/手术/病历来源映射 |
| `44c32d24` | 指南/习惯导入入口与索引触发 |
| `ed982097` | 患者资料夜间定时回填 |
| `eaa384fc` | 指南/临床规则同步后自动导入 |

根仓库提交（本地，未 push）：`8c474cd`、`b4c07b6`、`5188286`、`ea6a9f6`、`1869d2f`、`eec8a9b`、`517e5b9`。

部署状态：**未构建发布、未部署**。上线前需按 [部署清单](部署清单.md) 配置主服务器的 `SAG_WIKI_ROOT`、`SAG_CLI`（触发索引）、可选 `SAG_NODE`；三实例需先初始化，Key 只通过环境变量注入；患者定时任务按需配置 `SAG_WIKI_BACKFILL_*`。本次无 SQL 变更。

## 七、未包含与风险提示

- 未包含：前端提醒 UI、同一患者其他住院回填、分钟级增量同步、历史版本 `as_of` 回溯、DSH 异步裁定、生产 DSH MCP profile 改动。
- SAG 0.3.11 非 ASCII 路径删除监听缺陷：后续若迁移旧中文文件名 KB，需评估旧索引残留；新生成路径已统一 ASCII。
- `clinical-rules` 目录不随后端 Docker 镜像构建，生产习惯来源默认走 `DIAGNOSIS_CLINICAL_RULES`；如需文件来源需挂载目录并设置 `SAG_HABITS_SOURCE_DIR`。
- 患者定时回填默认 02:00；若生产夜间同步耗时超过一小时，应调整 `SAG_WIKI_BACKFILL_CRON`。
- 指南/习惯 KB 是同步后的知识快照；上游同步失败时保留旧 KB，不静默清空。
- 真实数据验证仅在本机临时环境完成，生产部署后需复验实例 Key、路径、索引与检索。

## 八、复核入口

- [TDD 实施指南（§8–§12 为逐项实施与测试记录）](<TDD实施指南-SAG-Wiki阶段一MVP-20261218.md>)
- [部署清单](部署清单.md)
- [SAG 脚本目录](../scripts/sag-wiki/)
- [患者回填 Runner](../med_ai_assistant_1.0_bs_backend/src/main/java/com/example/medaiassistant/sag/PatientSagBackfillRunner.java)
- [临床来源 Loader](../med_ai_assistant_1.0_bs_backend/src/main/java/com/example/medaiassistant/sag/PatientSagClinicalRecordLoader.java)
- [指南/习惯导入 Runner](../med_ai_assistant_1.0_bs_backend/src/main/java/com/example/medaiassistant/sag/SagKnowledgeImportRunner.java)
- [同步后导入钩子](../med_ai_assistant_1.0_bs_backend/src/main/java/com/example/medaiassistant/sag/SagKnowledgeSyncHook.java)
- [患者定时回填调度器](../med_ai_assistant_1.0_bs_backend/src/main/java/com/example/medaiassistant/sag/PatientSagWikiBackfillScheduler.java)
- [长期记忆-会话记忆](../记忆库/会话记忆.md)
