# SAG-Wiki 阶段一 MVP TDD 实施指南

- 日期：2026-12-18
- 依据：[SAG-Wiki 建设方案](<调研/SAG-Wiki建设方案-20261218.md>)、[建设方案审查报告](<调研/SAG-Wiki建设方案审查报告-20261218.md>)、[TDD 审查报告](<TDD实施指南审查报告-SAG-Wiki阶段一MVP-20261218.md>)
- 任务总结：[SAG-Wiki 阶段一 MVP 实施总结-20261219](<SAG-Wiki阶段一MVP实施总结-20261219.md>)
- 范围：**仅 T0 最小任务集**（环境、存量回填/动态导出、版本裁定阶段一、端到端验收）。DSH 冲突裁定、模板来源元数据、页面警示 UI、其他住院历史均不在本指南范围。
- 实测时间：2026-12-18；测试命令、目录和框架以本仓库实测结果为准。
- **开工前必须确认两项范围**：
  1. **M2 实现语言**：本指南按 Java 主服务编写；方案 §4.4/§6.3 的 Node 代码是原型/参考。若最终改用 Node 导出器，M2 的任务和测试命令必须重写。**（2026-12-18 已确认：采用 Java。）**
  2. **“用户提醒”的验收形态**：本指南 T0 只验收接口提醒字段，未包含页面警示组件；如果“给用户提醒”必须指页面可见，需另补 Vue/Cypress 任务并调整 T0 范围。**（2026-12-18 已确认：按本指南默认，T0 只验收接口字段。）**

## 1. 项目概述

- 项目名称：SAG-Wiki 阶段一 MVP
- 项目描述：把 MedAi 主库中的患者临床资料按约定颗粒度导出到 `SAG_WIKI_ROOT`，运行患者/习惯/指南三个隔离 SAG-Wiki 实例；对当前在院患者及近期入院患者做初始回填，并支持同源幂等更新、目录分片和多线程导出；冲突阶段一只实现“默认最后建立 + 提醒”。
- 开发周期：约 2 个半天（10–14 小时，按 AI 编码节奏；含环境、测试、联调与验收，不含生产回填等待时间）。
- 质量目标：T0 新增核心逻辑均有自动化测试；新增核心逻辑单元测试覆盖率目标 ≥80%（JaCoCo 报告观测，不设全库覆盖率门禁）；数据根配置、同源覆盖、版本选择、不拼接多份记录、DSH MCP `fast` 检索等关键路径通过集成/验收测试。
- 模块清单：
  1. **M1 数据根、三实例与 DSH 检索接入**（对应 T0-1、T0-2）
  2. **M2 患者存量回填与动态导出**（对应 T0-3）
  3. **M3 版本裁定阶段一与主链路接入**（对应 T0-4、T0-5）
- T0 边界：
  - 包含：当前在院患者当前住院、近期入院患者最近一次住院的 T0 回填；同源版本覆盖；多来源候选的默认版本 + 接口提醒；目录分片/多线程导出骨架；DSH 通过 MCP 做 `fast` 检索的验证。
  - 不包含：DSH 异步冲突裁定、自动切换版本、HIS 模板/状态元数据接入、窗口内其他住院（`Patient` 表无多住院历史）、前端页面警示 UI、Vue/Cypress 新测试、生产 DSH profile 改动。
- 技术落点（本指南采用）：
  - 患者回填/导出、版本裁定：放在 MedAi 主服务（Java 21 / Spring Boot）；建议包 `com.example.medaiassistant.sag`、`com.example.medaiassistant.recordconflict`。
  - SAG 配置/启动/检索脚本：保持 Node 工具脚本（`scripts/sag-wiki/`）；现有 `node --test` 作为 Node 测试运行器。
  - 如最终决定用 Node 实现导出器，M2 的测试命令需改用 `node --test` 并重估任务；该选择须在开工前确认。

## 2. 用户故事拆分

### 模块一：SAG 数据根、三实例与 DSH 检索接入

#### 用户故事 1-1：部署数据根从环境注入
- **用户角色**：作为主服务器部署工程师
- **需求描述**：我需要用 `SAG_WIKI_ROOT` 指定 SAG 数据根，以便数据落在主服务器 MedAiAssistant 部署目录/持久化卷中，而不是本机硬编码路径。
- **验收标准**：
  - Given 部署未设置 `SAG_WIKI_ROOT`，When 配置加载，Then 启动失败并给出明确错误。
  - Given 设置了 `SAG_WIKI_ROOT`，When 解析配置，Then 患者/指南/习惯三个实例的 store、kb、config 路径都能正确得到。
  - Given 检查新脚本配置，When 搜索硬编码路径，Then 不出现 `D:/medkb/data` 等本机绝对路径。
  - Given Java 导出器使用同一 `SAG_WIKI_ROOT`，When 启动导出配置，Then 使用该根目录且路径含空格仍可正确解析。

#### 用户故事 1-2：三实例可用且 DSH 可检索
- **用户角色**：作为临床/DSH 使用方
- **需求描述**：我需要患者、指南、习惯三个 SAG 实例可用，并能通过 DSH MCP 以 `fast` 模式检索，以便后续文书/诊断任务获取资料。
- **验收标准**：
  - Given 三个实例已启动且各有独立 store/Key/KB，When 分别执行中文 `search`，Then 返回真实命中而非空数组。
  - Given DSH 在隔离环境加载 SAG MCP 客户端，When 调用 `mcp__sag-patient__search` / `mcp__sag-guidelines__search` / `mcp__sag-habits__folders`，Then 工具调用 completed；`search` 必须携带 `mode=fast`。
  - Given 默认不传 `mode`，When 当前实例未配置决策模型，Then 返回 `decision_not_configured`；该行为不纳入 T0 修复范围。

### 模块二：患者存量回填与动态导出

#### 用户故事 2-1：回填当前在院及近期入院患者
- **用户角色**：作为病案/运维人员
- **需求描述**：我需要按已确认范围回填患者资料，以便 SAG 上线后能检索当前在院和近期入院患者，同时不把全院历史数据一次性塞入。
- **验收标准**：
  - Given 主库存在 `isInHospital=true` 的患者，When 生成回填目标，Then 纳入其当前住院（`Patient.visitId`），即使入院时间早于回填窗口。
  - Given 患者 `admissionTime` 在窗口内但当前已出院，When 生成回填目标，Then 纳入其最近一次住院。
  - Given 患者只有窗口前更早的入院记录，When 生成回填目标，Then 不纳入；默认不猜测/不查询其他历史住院。
  - Given 窗口配置为 12 个月，When 使用固定 Clock 在边界日期测试，Then 只纳入窗口内入院患者；窗口和当前时间均为可注入参数，不依赖测试机时区。

#### 用户故事 2-2：同源更新不产生第二份候选
- **用户角色**：作为病案/运维人员
- **需求描述**：我需要同一来源记录（相同 `sourceTable + sourceId`）的再次同步覆盖原文件，以便定时任务重入不会把“草稿→完成”伪造成冲突。
- **验收标准**：
  - Given 同一 `sourceTable + sourceId` 的内容更新，When 再次导出，Then 覆盖同一路径；内容 hash 未变时跳过写入。
  - Given 来源 ID 改变，When 导出，Then 新文件出现，供版本裁定模块识别为多候选；不能覆盖旧来源文件。
  - Given 导出中断，When 重新运行，Then 不产生半写文件（临时文件 + 原子 rename）；重复执行结果一致。

#### 用户故事 2-3：多线程/目录分片导入不重复
- **用户角色**：作为系统维护人员
- **需求描述**：我需要导出器按患者/就诊/日期/类型分片，并在 4–8 个写入者之间切分任务，以便避免同目录并发写入和无谓的线程竞争。
- **验收标准**：
  - Given 一批患者记录跨多个患者/日期目录，When 生成导入计划，Then 各写入者分到互不重叠的目录；同一文书不会被分给两个 worker。
  - Given 计划使用超过 8 个写入者，When 执行配置校验，Then 进入平台区/给出告警；不得把“线程数”当作 SAG 索引提升依据。
  - Given 使用小批量合成文件跑集成烟测，When 检查结果，Then 只验证目录分片和检索可见性，不把基准绝对耗时作为 T0 单元测试断言。

### 模块三：版本裁定阶段一与主链路接入

#### 用户故事 3-1：多来源候选默认最后建立并提醒
- **用户角色**：作为临床医生
- **需求描述**：我需要在同一患者/就诊出现多份不同来源的入院记录/首次病程时，系统先用最后建立的一份并明确提醒，以便临床流程不被阻塞。
- **验收标准**：
  - Given 同一患者/就诊有两份不同 `sourceId` 的入院记录，When 请求有效版本，Then 默认选 `DOC_TITLE_TIME` 最新者；`DOC_TITLE_TIME` 为空时回退 `RECORD_DATE`；不使用 `MODIFIEDON`。
  - Given 两份记录的时间相同，When 无法确定“最后建立”，Then 返回冲突/待核对提示，不随机挑。
  - Given 系统处于阶段一，When 选择默认版本，Then 不调用 DSH 裁定端口；不产生最终 DSH 裁定结论。

#### 用户故事 3-2：模板来源未知必须可核对
- **用户角色**：作为临床医生/病案复核人
- **需求描述**：我需要在无法判定“内容完整的记录是否为模板副本”时看到明确提醒，以便不把看起来完整的内容误认为正式完成。
- **验收标准**：
  - Given 候选没有 `docStatus`/`templateId`/`createdFromTemplate` 等来源元数据，When 构建提醒，Then `templateOrigin=unknown` 可见，提醒需要人工核对。
  - Given 源元数据明确是模板副本/草稿，When 构建候选，Then 不作为正式 A 类候选进入主 KB（按阶段一规则处理）。
  - Given 提醒返回给调用方，When 检查 DSH 裁定状态，Then 阶段一不把 DSH 结论写成已确认，不阻塞在 DSH 调用上。

#### 用户故事 3-3：主链路不拼接多份记录
- **用户角色**：作为医生/下游生成任务
- **需求描述**：我需要 `PatientDataController`、`AdmissionRecordResolver` 和 SAG 导出使用同一份 active 版本，以便不会把两套入院记录拼接后交给模型。
- **验收标准**：
  - Given 同一患者有多条 EMR 入院记录，When 解析入院记录内容，Then 只返回当前选定版本，不用 `String.join("\n", emrAdmission)` 拼接。
  - Given 原有四级降级顺序场景，When 运行守卫测试，Then “入院记录总结→EMR→AI 入院记录→病历记录”的顺序仍保持。
  - Given 同一患者/就诊的首次病程记录出现多来源候选，When 解析系列，Then 与入院记录使用同样的候选/默认规则。
  - Given 查房、病程、SAG 导出等调用方，When 读取有效版本，Then 返回同一 `selection`/`doc_id`，不各自判断。

## 3. TDD 实施计划

### 3.1 任务分解

**AI 执行纪律**：① 禁止修改或删除测试来让用例通过；② 禁止实现周期表未登记的功能，超范围先补周期；③ 同一问题连续修复 2 次仍未通过，停止并重新规划，不做第三次试错。采用测试先行；绿阶段之前不写生产代码。

#### 任务 A-1：数据根与实例配置解析（M1 / T0-1）
- 红阶段：新增 `scripts/sag-wiki/test/config.test.mjs`，使以下测试先失败：`loadConfig_missingRoot_throws`、`loadConfig_resolvesThreeInstances`、`loadConfig_noLegacyMedkbPath`、`validateInstancePath_usesSagWikiRoot`、`config_rootWithSpaces_resolves`。
- 绿阶段：实现 `scripts/sag-wiki/config.mjs`：`SAG_WIKI_ROOT` 必填、三个实例 store/kb 路径解析、非法的旧路径保护；缺环境变量给出可定位错误。
- 重构阶段：把实例路径解析抽为纯函数；测试只通过环境变量/temp 路径注入；确保路径支持空格。

#### 任务 A-2：三实例初始化与检索封装（M1 / T0-2）
- 红阶段：新增 `scripts/sag-wiki/test/setup.test.mjs`、`search.test.mjs`，覆盖：命令构造使用 argv 数组、Key 不进入日志/共享配置、search body 固定 `mode=fast`、`paths` 作为完整目录传入、缺失 Key 环境变量时不发网络请求。
- 绿阶段：实现/改造 `setup.mjs`、`sag-cli.mjs`、`search.mjs`；可注入 runner/fetch 以便单测；真实 `sag api start`/`sag add` 留给集成测试。
- 重构阶段：抽取 `runSag(store, args)`、`buildSearchRequest(...)`；删除对 `D:/medkb` 的硬编码。

#### 任务 B-1：回填患者范围（M2 / T0-3）
- 红阶段：新增 `PatientSagBackfillScopeTest`：`selectCohort_inHospital_true_includesCurrentAdmission`、`selectCohort_admissionWithinWindow_includesLatestVisit`、`selectCohort_olderAdmissionWithoutCurrent_excluded`、`selectCohort_neverIncludesAdditionalVisits`、`selectCohort_windowBoundary_exact12Months`、`selectCohort_windowBoundary_fixedClock`。
- 绿阶段：实现回填范围计算：当前在院取 `Patient.isInHospital=true`，近期取 `admissionTime` 在窗口内；只输出当前/最近 `visitId`；不读取/承诺其他住院。
- 重构阶段：把窗口截止日期和 `Clock` 作为参数；把患者筛选与住院范围拆成纯函数；测试使用合成 `Patient` 数据和固定时间，不依赖测试机时区。

#### 任务 B-2：Markdown 导出与同源覆盖（M2 / T0-3）
- 红阶段：新增 `PatientSagExportServiceTest`：`export_sameSourceUnchanged_skipsWrite`、`export_sameSourceChanged_overwritesSamePath`、`export_newSourceId_createsNewFile`、`renderMarkdown_stableFrontmatter`、`export_usesAtomicRename`、`export_candidatesNotInIndexRoot`、`export_usesConfiguredSagWikiRoot`、`export_withoutSagWikiRoot_throws`、`export_configuredRootWithSpaces_writesUnderRoot`、`export_neverUsesLegacyMedkbPath`。
- 绿阶段：实现 `PatientSagExportService` 的最小导出：从 `SAG_WIKI_ROOT`/配置解析根目录；稳定 `doc_id=sourceTable:sourceId`、路径 `<患者>/<就诊>/<日期>/<类型>/<safeSourceId>.md`、内容 hash 跳过、临时文件+原子 rename、文档元数据写入 frontmatter；不允许回退旧路径。
- 重构阶段：抽取 Markdown renderer 与文件写入 adapter；把日期字段（`event_time`/`available_at`）做成参数配置，不写死待定口径；把根目录解析抽成共享配置组件。

#### 任务 B-3：分片与多线程导入计划（M2 / T0-3）
- 红阶段：新增 `PatientSagImportPlannerTest`：`plan_sameDirectoryNeverAssignedToTwoWorkers`、`plan_sameDocId_neverSplit`、`plan_4to8Shards_balanced`、`plan_workerCountValidation_outOfRangeWarnings`。
- 绿阶段：按 patient/visit/date/type 生成分片计划；同一 `doc_id` 幂等串行；限制/校验写入者数量，不把线程数当索引性能保证。
- 重构阶段：把分片规则、worker 数配置、任务划分与 SAG CLI 调用解耦；测试不依赖绝对耗时。

#### 任务 C-1：系列检测与默认版本（M3 / T0-4）
- 红阶段：新增 `DocumentConflictServiceTest`：`detectSeries_twoDifferentSourceIds_areCandidates`、`detectSeries_sameSourceTableAndId_isVersionUpdate`、`detectSeries_firstProgressRecord_groupedByVisit`、`selectProvisional_latestDocTitleTime`、`selectProvisional_fallbackRecordDate`、`selectProvisional_ignoresModifiedOn`、`selectProvisional_deletedRecordsExcluded`。
- 绿阶段：实现系列键、候选过滤（`deleteMark`/作废）、最后建立选择；DSH 端口阶段一 no-op，不调用模型。
- 重构阶段：把选择规则独立为纯函数；候选模型携带 `sourceTable/sourceId/docTitleTime/recordDate/modifiedOn/status/templateOrigin`；不读患者隐私字段。

#### 任务 C-2：冲突提醒与模板来源未知（M3 / T0-4）
- 红阶段：新增 `DocumentConflictNoticeTest`：`notice_multipleCandidates_listsCountAndSelected`、`notice_templateOriginUnknown_marksManualReview`、`notice_noDshCall`。
- 绿阶段：返回阶段一提醒（候选数量、暂用版本时间、`template_origin`、缺省说明）；不返回 DSH 裁定结果；`needsHumanReview` 仅按阶段一规则。
- 重构阶段：把提醒文案和状态字段抽为纯 DTO；界面展示不在 T0，调用方只依赖接口字段。

#### 任务 C-3：实体元数据查询与主链路接入（M3 / T0-4/T0-5）
- 红阶段：新增 `EmrContentCandidateQueryTest`（H2 `datajpa-test`）：`query_returnsDocumentIdentityAndTimeMetadata`、`query_excludesDeleted`；新增守卫/集成测试：`resolveAdmission_doesNotJoinMultipleRecords`、`resolveAdmission_usesActiveSelection`、`resolveAdmission_fourLevelOrderUnchanged`、`resolver_usesSameActiveSelection`。
- 绿阶段：新增返回实体的候选查询；`PatientDataController.resolveAdmissionRecordContent` 与 `AdmissionRecordResolver` 读版本裁定模块；保留四级顺序；不拼接多条 EMR 入院记录。
- 重构阶段：把“候选查询/选择/消费”边界固定在模块接口；让生成链路与 SAG 导出读取同一 selection。不要在此周期实现 DSH 裁定。

#### 任务 D-1：SAG 端到端烟测（M3 / T0-5）
- 红阶段：新增 `scripts/sag-wiki/test/sag-smoke.test.mjs`（或等价的隔离验收脚本），先验证：新 SAG 实例的 `add`、单文件更新可见、删除不可见、`search` 只返回 active；当前实例端口/生产目录未被触碰。
- 绿阶段：用临时 `SAG_DATA_DIR`、临时 KB、独立端口跑 `sag add`/`/v1/search`；按需复用现有 headless DSH MCP 隔离测试验证三工具 `mode=fast`。
- 重构阶段：把 SAG 启动/停止/清理封装为 fixture；不依赖 `D:\medkb\data`，不写入生产 root；失败时保留诊断日志但脱敏。

### 3.2 红-绿-重构周期表

| 周期 | 红（失败测试） | 绿（最小实现） | 重构 | 预估耗时（分钟） | 状态 |
|------|--------------|--------------|------|---------|------|
| 1 | `config.test.mjs` 的根目录/三实例/空格路径测试 | `config.mjs` 从环境解析 root/instances | 抽纯路径解析函数 | 20（红5/绿10/重构5） | 完成 |
| 2 | `setup.test.mjs`/`search.test.mjs` 的命令/安全/检索 body 测试 | `sag-cli.mjs`、setup/search 最小实现 | 注入 runner/fetch，去掉 shell 拼接 | 30（红10/绿15/重构5） | 完成 |
| 3 | `PatientSagBackfillScopeTest`（含固定 Clock 边界） | Patient 队列选择/窗口边界/只取当前或最近住院 | 抽窗口参数与 cohort 纯函数 | 25（红5/绿15/重构5） | 完成 |
| 4 | `PatientSagExportServiceTest`（含 root 配置/空格路径） | 稳定 doc_id/path、hash 跳过、原子写、同源覆盖、必须使用 SAG_WIKI_ROOT | 抽出 renderer、root resolver 与文件 adapter | 30（红10/绿15/重构5） | 完成 |
| 5 | `PatientSagImportPlannerTest` | 分片/worker 划分/同 doc 不拆分 | 将 shard 规则与执行器解耦 | 30（红10/绿15/重构5） | 完成 |
| 6 | `DocumentConflictServiceTest` 的系列/默认选择测试 | 系列检测、候选过滤、最后建立选择 | 选择规则纯函数化，DSH 端口 no-op | 30（红10/绿15/重构5） | 完成 |
| 7 | `DocumentConflictNoticeTest` | 提醒字段、模板 unknown、不调用 DSH | 提醒 DTO/文案抽离 | 25（红5/绿15/重构5） | 完成 |
| 8 | `EmrContentCandidateQueryTest` + 主链路守卫测试 | 返回实体的候选查询；Controller/Resolver 改读模块；不拼接 | 固定查询/选择/消费边界 | 30（红10/绿15/重构5） | 完成 |
| 9 | `sag-smoke.test.mjs`（隔离实例） | 临时 SAG 实例 add/search/watcher 验证 | fixture 化启动/清理 | 30（红5/绿20/重构5） | 完成 |

> 周期 1–9 的红绿重构代码纯耗时约 4.5 小时；加上环境准备、SAG 实机联调、DSH MCP 隔离验证和最终验收，整体预计 10–14 小时（2 个半天）。若实施中发现某周期明显超过 30 分钟，应评估拆分，而不是把完整任务随意切碎。

## 4. 测试策略

### 4.1 测试金字塔配置

- **单元测试（70%）**：Java 21 + JUnit 5 + Mockito；Node 24 内置 `node:test` + `node:assert/strict`。重点覆盖纯逻辑：数据根解析、检索 body、患者筛选、同源覆盖、导入计划、系列检测、默认选择、提醒字段、主链路去拼接。
- **集成测试（20%）**：Spring Data JPA 的 H2 `datajpa-test` profile 验证新增候选查询；Java 临时目录验证导出/原子写；Node 用临时 KB/独立端口验证 SAG add/search/watcher。不得使用生产患者数据或生产实例。
- **E2E 验收（10%）**：隔离 SAG 0.3.11 实例的 `sag add` → `search` 到可检索；按现有隔离方法验证 DSH headless MCP 三个工具以 `mode=fast` 调用。T0 不新增 Vue 页面/Cypress 任务。

### 4.2 测试环境配置

- **后端实测栈**：Maven 3.9.10、Java 21.0.4、Spring Boot 3.5.8；Surefire 3.2.5、Failsafe 3.2.5；JaCoCo 0.8.12。`src/test/java` 下现有 537 个 `*Test.java`、6 个 `*IT.java`。
- **后端命令**：从 `med_ai_assistant_1.0_bs_backend/` 执行定向单测，例如：

```bash
mvn test -Dtest=PatientSagBackfillScopeTest
```

  禁止运行 `mvn test` 全量（项目 `.qoder/rules/06-testing.md` 明确要求）。已实测 `mvn test -Dtest=AdmissionRecordFallbackGuardTest`：7 个测试通过，约 5.4 秒；输出有 `Tests run: 7`，不是只看 `BUILD SUCCESS`。

- **集成配置**：`src/test/resources/application-datajpa-test.properties` 使用 H2（MODE=Oracle）；新候选查询测试使用 `@DataJpaTest` + `@ActiveProfiles("datajpa-test")`。`application-test.properties` 连接本机 Oracle，T0 不依赖该库。
- **Failsafe**：pom 中 Surefire 排除 `**/*IT.java`、`**/*ITCase.java`；Failsafe 承接它们。T0 不新增 `*IT`；如必须新增，须确认 failsafe 规则并执行 `mvn verify`。
- **Mock 约定**：使用 `@MockitoBean`（当前测试中 62 处），不使用已弃用的 `@MockBean`（当前 0 处）。测试方法名按 `{方法}_{场景}_{期望}`，并配 `@DisplayName`。
- **Node 实测栈**：Node v24.11.1；仓库现有 Node 测试使用 `node --test`，示例位于 `med_ai_assistant_1.0_bs_vue/test/*.test.mjs`。T0 新增 SAG 脚本测试放 `scripts/sag-wiki/test/`，无现成测试目录，因此这是新增测试位置；不修改现有生产 `package.json`。
- **Node 命令**：

```bash
node --test scripts/sag-wiki/test/config.test.mjs
node --test scripts/sag-wiki/test/setup.test.mjs
node --test scripts/sag-wiki/test/search.test.mjs
node --test scripts/sag-wiki/test/sag-smoke.test.mjs
```

  已实测现有 Node 测试 `node --test test/auth-context.test.mjs`：5 个通过、0 失败。
- **SAG/DSH 环境**：SAG 0.3.11 已安装；现有 24683/24684/24685 是验证实例，T0 不得停用或改写其数据。集成/验收使用临时 `SAG_DATA_DIR`、临时 KB、独立端口；DSH MCP 验证使用隔离 `DSH_HOME`，不修改生产 profile（3081 永不动）。
- **CI 现状**：未发现主后端测试 CI 流水线；`medcomm-core-ci.yml` 只覆盖 `医患沟通AI助手/impl/**`。因此标注：**CI 测试门禁：待建设（现状：无）**。T0 不把新增 CI 作为完成条件，执行本地定向命令。
- **测试数据**：只用合成/脱敏数据或原验证集（6 例/249 文件仅回归）；测试不得把患者 PII、API Key 写入文件/日志/仓库。SAG Key 单元测试使用假值，真实集成使用部署测试 Key。

### 4.3 测试栈实测核对与假绿排查

| 核对项 | 实测位置 | 结论 |
|---|---|---|
| 单元测试框架/命令 | `pom.xml` surefire 3.2.5；`.qoder/rules/06-testing.md` | JUnit 5 + Mockito；`mvn test -Dtest=XxxTest`；禁止全量 `mvn test` |
| 集成测试承接 | `pom.xml` failsafe 3.2.5；可选 H2 `datajpa-test` | Failsafe 承接 `*IT.java`/`*ITCase.java`；T0 不新增 IT |
| E2E 载体 | 前端 `package.json` 的 Cypress 脚本 + 现有 SAG/DSH 隔离脚本 | 前端 Cypress 存在；T0 不改页面；SAG E2E 用 Node 临时实例 |
| 覆盖率/门禁 | `pom.xml` JaCoCo 0.8.12 | `prepare-agent` + `report`，无 `check`；只能写目标/观测，不能称门禁 |
| 测试 CI | `.github/workflows/` | 没有主后端测试流水线；测试 CI 待建设 |
| 测试文件/glob | Surefire 默认 `*Test.java`；Failsafe `*IT.java`；Node `*.test.mjs` | 新增测试必须落在对应 glob；不要新增不被扫描的文件名 |
| Mockito 约定 | 现有测试 grep | `@MockitoBean` 62 处、`@MockBean` 0 处；新增不用 `@MockBean` |
| 已实测命令 | `mvn test -Dtest=AdmissionRecordFallbackGuardTest`；`node --test test/auth-context.test.mjs` | 7 测全绿（约 5.4s）；Node 5 测全绿；输出含测试计数 |

**假绿排查**：

- 每次定向测试必须看到 `Tests run: N`（N>0）或 Node 的 `pass/fail` 计数；仅 `BUILD SUCCESS` 不算通过。
- 新增 `*Test.java` 必须落在 Surefire 默认命名内；若写 `*IT.java` 必须走 Failsafe；T0 不应新增未被执行的 IT。
- Node 新测试必须放 `scripts/sag-wiki/test/*.test.mjs`，用明确命令运行；避免放在未被 Node 清理机制扫描的目录。
- 不要用修改/删除测试、硬编码期望值或跳过测试绕过失败；发现问题停下来报告。
- 集成测试必须使用临时 root/端口，不得以 24683/24684/24685 或生产数据做测试；清理测试实例。

## 5. 质量保障体系

### 5.1 代码质量门禁

| 质量指标 | 目标值 | 检查工具 | 执行机制现状（实测） | 执行时机 |
|---|---|---|---|---|
| 单元测试覆盖率 | 新增 T0 核心逻辑目标 ≥80%；不设全库覆盖率门禁 | JaCoCo 0.8.12 | `prepare-agent`+`report`，无 `check`；项目规则不强制数字，当前不可写成门禁 | 周期结束查看报告 |
| 圈复杂度 | ≤15（目标） | SonarQube/PMD 未发现配置 | 目标（待接入）；当前无本地强制门禁 | 未执行 |
| 测试通过率 | 100% | Surefire / Node test | 本地定向命令（实测）；CI 测试门禁待建设 | 每个周期/提交 |
| 代码规范 | 0 阻塞问题；遵循项目现有风格 | 未发现后端 Checkstyle 强制配置 | 人工评审；不声称已有自动门禁 | 每周期评审 |
| 重复代码率 | 新增代码尽量 <3%（目标） | 未发现 SonarQube/PMD 强制配置 | 目标（待接入）；当前无自动门禁 | 未执行 |

> 执行机制一栏按实测填写：JaCoCo 只有观测，没有 check；主后端没有测试 CI；覆盖率不能写成“已启用门禁”。

### 5.2 验收测试驱动开发（ATDD）

**Feature: 数据根与三实例**

```gherkin
Feature: SAG-Wiki 数据根与三实例接入
  As a 主服务器部署工程师
  I want 通过 SAG_WIKI_ROOT 注入数据根并运行三实例
  So that 数据落在部署指定的持久化目录且 DSH 可检索

  Scenario: 缺少数据根时快速失败
    Given 部署环境没有设置 SAG_WIKI_ROOT
    When 启动配置解析
    Then 启动失败并给出 SAG_WIKI_ROOT 缺失提示

  Scenario: 三个实例建立并可通过 fast 检索
    Given 患者/指南/习惯三个隔离实例和测试 KB 已准备
    When DSH 通过 MCP 调用患者/指南的 search 并传 mode=fast
    Then 返回患者/指南内容，工具状态为 completed
```

**Feature: 患者存量回填与同源覆盖**

```gherkin
Feature: 当前在院与近期入院的患者回填
  As a 病案/运维人员
  I want 回填当前/最近一次住院并让同源更新覆盖旧文件
  So that SAG 有可用资料且草稿完成不会变成第二份候选

  Scenario: 当前在院患者当前住院即使早于窗口也回填
    Given 患者 isInHospital=true 且当前入院时间早于 12 个月窗口
    When 生成回填目标
    Then 患者当前住院被纳入

  Scenario: 同一 sourceId 完成版覆盖草稿
    Given 源记录 sourceTable+sourceId 已入 KB 且内容 hash 改变
    When 再次导出
    Then 同一路径被原子替换且不出现第二份候选
    And 内容 hash 未变时跳过写入
```

**Feature: 版本裁定阶段一**

```gherkin
Feature: 多来源入院记录默认最后建立并提醒
  As a 临床医生
  I want 在同系列多来源候选时使用最后建立的一份并看到提醒
  So that 临床流程不被冲突阻塞，同时可人工核对

  Scenario: 两份不同来源Id的入院记录
    Given 同一患者/就诊有两份不同 sourceId 的入院记录
    And 两份记录的 DOC_TITLE_TIME 不同
    When 请求当前有效版本
    Then 选择 DOC_TITLE_TIME 更晚的一份
    And 返回提醒，且不调用 DSH 裁定端口

  Scenario: 模板来源未知
    Given 候选没有 docStatus/templateId 等元数据
    When 构建提醒
    Then template_origin=unknown 可见
    And 需要人工核对，不把“字段齐全”当作已完成

  Scenario: 多条入院记录不拼接
    Given 同一患者有多条 EMR 入院记录
    When resolveAdmissionRecordContent / AdmissionRecordResolver 读取
    Then 只返回当前 selected 版本
    And 保留原有四级降级顺序
```

**Feature: DSH MCP 检索（T0 验收）**

```gherkin
Feature: DSH 通过 MCP 检索 SAG
  As a DSH 使用者
  I want 用隔离配置调用三个 SAG 实例的检索工具
  So that 检索链路在接入 DSH 前已验证

  Scenario: fast 模式三次工具调用
    Given SAG 0.3.11 的三个隔离实例可用
    When DSH headless 调用患者/指南 search 与习惯 folders
    Then 每个工具调用 completed
    And search 请求显式带 mode=fast
```

## 6. 风险管理

### 6.1 风险识别与缓解

- 技术风险：主库 `Patient` 一人一行、无多住院历史；HIS 模板/状态元数据未提供；Oracle 与 H2 的查询差异；SAG 路径/Windows shell 转义；`DOC_TITLE_TIME` 缺失时回退。
- 需求变更风险：回填窗口 12 个月、其他住院是否纳入、页面警示是否纳入 T0 尚未完全冻结。
- 集成风险：DSH MCP 生产 profile 不能直接改；SAG 实例端口冲突；上游同步仍为每日 01:00。

| 风险类型 | 影响程度 | 发生概率 | 缓解措施 |
|---|---|---|---|
| 技术风险：`Patient` 无多住院历史，其他住院需求可能放入 | 高 | 中 | 默认当前/最近一次住院；其他住院列扩展，不擅自查 HIS 或猜测 |
| 技术风险：Oracle/H2 差异导致候选查询测试与生产不一致 | 中 | 中 | 新查询仅用简单 JPA；H2 datajpa 测试 + 生产前人工/集成验证；不在 T0 依赖 Oracle IT |
| 技术风险：含空格路径/Windows `shell:true` 导致 SAG CLI 参数错误 | 中 | 中 | `SAG_CLI` + argv 数组 + 不用 shell；Node 单测覆盖命令构造；实机另验 |
| 需求风险：回填窗口/其他住院/页面警示未经最终冻结 | 高 | 中 | 窗口参数化；其他住院/UI 明确不在 T0；开工前再确认 |
| 集成风险：DSH 生产 profile 尚未配置 SAG MCP，误改会触发插件事故 | 高 | 中 | 仅隔离 DSH_HOME 验证；不改生产 profile；不动 3081；生产上线另行审批 |
| 集成风险：SAG 验证实例端口/数据被测试干扰 | 高 | 低 | 测试使用临时 root/独立端口；不停止 24683-24685；清理测试进程 |
| 数据风险：测试引入真实患者 PII/API Key | 高 | 低 | 只用合成/脱敏数据；Key 仅环境变量/临时假值；测试 LOG 不输出 key/PII |
| 流程风险：主后端没有测试 CI，回归依赖人工 | 中 | 高 | 每个周期执行定向测试；结果写回指南/提交；CI 测试门禁列为待建设 |

## 7. 交付与验收

### 7.1 迭代交付计划

| 时间点 | 交付物 | 验收标准 | 负责人 |
|---|---|---|---|
| 第 1 个半天 09:00–12:00 | `scripts/sag-wiki` 数据根/实例初始化/检索脚本 + Node 单测 | 周期 1–2 绿；缺 env/旧路径/`fast`/paths/缺 Key 等测试通过；隔离 SAG 实例可启动并索引 | AI 编码执行者 + 复核人 |
| 第 1 个半天 13:00–17:00 | Java 患者回填范围、导出器、导入计划器 + 单测 | 周期 3–5 绿；只回填当前/最近一次住院；同源覆盖不产生第二份；原子写；分片不重复 | AI 编码执行者 + 复核人 |
| 第 2 个半天 09:00–12:00 | 版本裁定模块、提醒/模板 unknown、实体元数据查询、主链路接入 + 单测 | 周期 6–8 绿；默认最后建立；不拼接；四级顺序不变；DSH 不参与 T0 | AI 编码执行者 + 复核人 |
| 第 2 个半天 13:00–17:00 | SAG E2E/隔离 MCP 验证、修复与验收报告 | 周期 9 绿；T0-1..T0-5 验收通过；所有临时资源清理；无生产污染 | AI 编码执行者 + 临床/运行复核 |

> T0 只做单次可验证闭环；未完成事项进入 T1 候选（DSH 异步裁定、模板元数据、通知 UI、其他住院、分钟级同步）。

### 7.2 验收检查清单

- 功能验收：
  - T0-1：数据根由主服务器部署注入；缺 env 失败；无 `D:\medkb` 硬编码。
  - T0-2：三个 SAG 实例隔离、可检索；DSH MCP 检索 `mode=fast`；生产 profile 未改动。
  - T0-3：回填目标仅当前在院/近期入院患者的当前或最近一次住院；同源更新不生成第二份；多线程/分片不重复。
  - T0-4：入院记录/首次病程多来源候选默认最后建立；接口提醒；模板来源未知提示；无 DSH 裁定调用；不拼接。
  - T0-5：生成、Resolver、SAG 导出读同一 active；四级顺序守卫通过；端到端检索可用。
- 测试验收：
  - 周期 1–9 的失败测试先红后绿；所有 T0 新测试通过；测试输出有 `Tests run`/Node pass 计数；未改/删测试。
  - 使用 `mvn test -Dtest=...` 定向执行，不运行全量 `mvn test`；Node 用明确 `node --test` 命令。
  - 新增核心逻辑覆盖率目标 ≥80%（报告观测，不设全库门禁）。
- 代码质量：无多份入院记录 `String.join` 拼接；无 DSH 裁定调用；无 Key/患者 PII 日志；Node/Java 两端都使用 `SAG_WIKI_ROOT` 且无旧路径硬编码；不新增不受控的后台线程写入同一目录。
- 文档验收：本指南、测试命令、测试结果和 T0 验收证据与实现一致；未完成项/风险更新到方案/记忆库。

## 附：T0 明确不做

- DSH 异步裁定、自动切换、二次提醒、AI 总结失效重生成；
- HIS/EMR 模板来源/流程状态元数据接入；
- 前端页面警示条/生成正文提示（T0 只验收接口字段；若需同轮上线，必须先补 Vue/Cypress 任务并调整范围）；
- 同一患者窗口内其他住院回填（需先确认 visit history 来源）；
- 分钟级上游同步、历史版本 `as_of` 回溯、跨来源 DSH 重排；
- 生产 DSH profile 修改、生产 SAG 实例迁移。

## 8. 实施结果（2026-12-18）

> 开工确认：M2 采用 Java；T0“用户提醒”按默认只验收接口字段（无页面 UI）。

- 周期 1–9 全部完成（§3.2 状态均为“完成”）；T0 未新增 SQL/表。
- Node 单测（均为明确文件命令）：
  - `node --test scripts/sag-wiki/test/config.test.mjs`：6 pass / 0 fail。
  - `node --test scripts/sag-wiki/test/setup.test.mjs scripts/sag-wiki/test/search.test.mjs`：17 pass / 0 fail。
  - 合计 23 pass / 0 fail。
- Java 定向测试（新增 T0 核心测试 + 既有相关回归，共 14 个测试类）：
  - 新增 T0 核心测试 45 个：PatientSagBackfillScopeTest(7)、PatientSagExportServiceTest(11)、PatientSagImportPlannerTest(5)、DocumentConflictServiceTest(9)、DocumentConflictNoticeTest(5)、EmrContentCandidateQueryTest(3)、AdmissionRecordSelectionGuardTest(5)。
  - 相关回归 88 个：AdmissionRecordFallbackGuardTest、PatientDataControllerTest、AdmissionRecordResolverTest、PatientDataCompositionServiceTest、EmrRecordServiceTest、TimerPromptGeneratorWardRoundTask6Test、TimerPromptGeneratorWardRoundTask7Test。
  - 命令：`mvn test -Dtest=...`（上述 14 类，不运行全量）；结果 `Tests run: 133, Failures: 0, Errors: 0, Skipped: 0`，BUILD SUCCESS。
- SAG 隔离烟测：`node --test scripts/sag-wiki/test/sag-smoke.test.mjs` → 4 pass / 0 fail；使用临时 SAG_DATA_DIR、临时 KB、随机端口，未触碰 24683/24684/24685；测试后清理临时实例与数据根。
- DSH MCP 证据复用：`D:\medkb\data\dsh-home-sag-mcp-test\out-headless.jsonl` 中 3 个 MCP 工具调用均为 completed，两个 search 请求显式 `mode=fast`，exit 0、8.2s；使用隔离 DSH_HOME，生产 profile 未改。
- **实施中发现的 SAG 0.3.11 缺陷与处理**：Windows 文件监听的“删除”事件对路径中含非 ASCII 字符的文件不移除索引——实测 `root.md`、`a/b/nested.md` 删除后不可检索；`入院记录/101.md`、`note/中文.md` 删除后仍命中，且 `sag add` 不会清除。T0 将导出路径段统一为 ASCII slug（如 `admission-record`；患者/ID 非 ASCII 用稳定哈希段），中文 `doc_type` 仅保留在 frontmatter；调整后烟测 4/4 通过。该约定由 `PatientSagPathResolver` 强制执行；后续升级 SAG 并验证修复后，再评估是否恢复中文目录。
- 仍按范围不包含：页面警示 UI、DSH 异步裁定、HIS 模板/流程元数据、同患者其他住院回填、分钟级同步与 `as_of` 回溯。

## 9. 后续补充：手动回填入口（2026-12-18）

> T0 之外的编排入口，按用户追加要求实现；原 T0 任务范围不变。

- 入口：`POST /api/admin/sag-wiki/backfill?workers=4`，需 `CONFIG_MANAGE` 权限；同步执行，同一时刻只允许一个回填（运行中返回 409，`SAG_WIKI_ROOT` 缺失返回 503）。
- 链路：窗口选患者（当前在院 + 12 个月）→ 读取患者未删除 EMR（限定目标 `visitId`）→ 入院记录/首次病程走版本裁定，其他类型逐条导出 → 读取其他临床来源表（见下）→ 转 `PatientSagRecord` → `PatientSagImportPlanner` 1–8 写入者分片 → 按 worker 分片导出。
- 临床来源表（`PatientSagClinicalRecordLoader`，sourceTable 常量）：`LABRESULTS`（检验，按 `labType` + 报告时间聚合，一个报告/套餐一份文件）、`EXAMINATIONRESULTS`（检查，一报告一份）、`LONGTERMORDERS`（医嘱，按事件；`repeatIndicator` 1/0 标记长期/临时；按目标 `visitId` 过滤）、`DIAGNOSIS`（诊断，每条记录一份）、`SURGERYNAME`（手术名称/代码/日期，每台一份）、`MEDICAL_RECORDS`（本系统病历记录，每条一份）。不纳入 AI 生成/摘要/QC/草稿类数据。
- 时间映射（当前口径）：EMR 的 `event_time` 取 `DOC_TITLE_TIME`，为空回退 `RECORD_DATE`；`available_at` 取 `MODIFIEDON`，为空回退同一时间。其他来源按各自报告/执行/开立时间回退；目录日期沿用 `PatientSagPathResolver` 的 `EVENT_TIME` 默认值。
- 返回只含统计、冲突提醒和失败列表，不返回患者正文；EMR 模板来源仍为 `unknown`。检验/检查/诊断/手术/病历表无 visitId 或已无历史住院，均按患者读取（不额外按住院切分）；医嘱按目标 visitId 过滤。
- 测试：新增 `PatientSagBackfillRunnerTest`(6)、`SagWikiBackfillControllerTest`(5)、`PatientSagBackfillPatientQueryTest`(2)、`PatientSagClinicalRecordLoaderTest`(2)，`EmrContentCandidateQueryTest` 增加全量候选用例；与 T0 及回归 18 个测试类合计 `Tests run: 149` 全绿（定向执行，未跑全量）。
- 未接入：其他历史住院、自动定时触发、患者基本信息专项文件。

## 10. 后续补充：指南/习惯导入入口（2026-12-18）

> 按用户追加要求，把 clinical-rules 与数据库指南条目生成、写入各自 KB、触发索引串联；不触碰患者 KB。

- 入口：`POST /api/admin/sag-wiki/import/guidelines`、`POST /api/admin/sag-wiki/import/habits`；`CONFIG_MANAGE` 权限；同步执行，每实例单并发（运行中 409）；无效实例 400；`SAG_WIKI_ROOT`/`SAG_CLI` 缺失或配置非法 503。
- 指南（`GuidelineKnowledgeLoader`）：读 `QC_DISEASE_CONFIG`（启用病种）+ `QC_INDICATOR_CONFIG`（启用指标）+ `QC_INDICATOR_DETAIL`，按指标生成 `<diseaseId>/<knowledgeSource>/<safeCode>.md` + `<diseaseId>/00-index.md` + 根 `00-index.md`；页面是数据库知识条目（评估规则），不是指南/共识全文。
- 习惯（`HabitKnowledgeLoader`）：优先读取 `sag.wiki.habits.source-dir` / `SAG_HABITS_SOURCE_DIR` / 默认 `clinical-rules`（`manifest.json` + `rules/*.json`，跳过 `isActive=false`）；生产部署无该目录时回退运行表 `DIAGNOSIS_CLINICAL_RULES`。生成 ASCII 路径 `rules/rule-<hash>.md` + `00-index.md`。
- 写入（`SagKnowledgeKbWriter`）：内容 hash 跳过、临时文件 + 原子替换；页面非空时清理该实例 KB 下不再需要的 `.md`（页面为空保留现有 KB）；路径统一 ASCII。
- 索引（`SagCliIndexTrigger`）：用 `SAG_CLI`（`.cjs` 由 `SAG_NODE`/`node` 执行）执行 `sag add <instance kb>`，`SAG_DATA_DIR=<instance store>`；索引失败在结果中返回 `indexTriggered=false` 与 `indexError`。
- 配置：`SAG_WIKI_ROOT`（复用）、`SAG_CLI`、可选 `SAG_NODE`、可选 `SAG_HABITS_SOURCE_DIR`；Key 仍由各自实例环境变量提供。
- 测试：新增 `GuidelineKnowledgeLoaderTest`(2)、`HabitKnowledgeLoaderTest`(2)、`SagKnowledgeKbWriterTest`(2)、`SagCliIndexTriggerTest`(4)、`SagKnowledgeImportRunnerTest`(5)、`SagKnowledgeImportControllerTest`(6)；与既有相关测试合计 24 个测试类、170 个用例全绿（定向执行，未跑全量）。
- 说明：`clinical-rules` 目录未随后端 Docker 镜像构建，生产走数据库运行表；如后续挂载该目录，可优先使用文件来源。
- **真实数据验证（2026-12-18，本机 Oracle + 临时 `SAG_WIKI_ROOT` + 本地后端 8099）**：指南生成 337 页、`indexTriggered=true`（2.4s），`sag check` 337、fast 检索返回 2 条；习惯使用真实 `clinical-rules` 生成 22 页、`indexTriggered=true`（0.7s），`sag check` 22、fast 检索返回 2 条；患者回填 64 名目标患者、6859 条记录、1758 个分片、1 条冲突提醒、0 警告/失败（5.5s），第二次运行 0 写入/6859 跳过；手动 `sag add` 患者 KB 后 fast 检索返回 3 条。验证使用临时 SAG 根与临时实例，未触碰 24683–24685 验证实例；临时服务与数据已清理。

## 11. 后续补充：患者资料定时回填（2026-12-18）

- 调度类 `PatientSagWikiBackfillScheduler`，仅在 `prod`/`main` profile 生效；默认 `0 0 2 * * ?`（`Asia/Shanghai`），排在 01:00 夜间同步之后；`sag.wiki.backfill.enabled` 默认开启、`workers` 默认 4。
- 执行链路：调用 `PatientSagBackfillRunner.run(workers)`（与手动回填共用单并发锁，运行中跳过）→ 记录统计日志 → 调 `SagIndexTrigger.add("patient", paths)` 执行患者 KB 的 `sag add`。
- 容错：回填运行中、`SAG_WIKI_ROOT` 缺失、索引触发失败等均只记录日志，不阻塞应用；不输出患者 PII/正文。
- 配置：`sag.wiki.backfill.enabled/cron/zone/workers`，可用环境变量 `SAG_WIKI_BACKFILL_ENABLED/CRON/ZONE/WORKERS` 覆盖；依赖既有 `SAG_WIKI_ROOT`、`SAG_CLI`、可选 `SAG_NODE`。
- 测试：新增 `PatientSagWikiBackfillSchedulerTest`(6)；与既有相关测试合计 25 个测试类、176 用例全绿（定向执行，未跑全量）。
- 注意：仅 prod/main 运行，避免 dev/execution 误跑；手动接口 `/api/admin/sag-wiki/backfill` 仍只写文件，索引由 SAG 监听或定时任务触发。

## 12. 后续补充：指南/共识/临床规则同步后自动导入 Wiki（2026-12-18）

- 主服务器 QC 标准更新服务 `QcStandardUpdateService` 的两个入口（带/不带 taskId，定时更新和手动 `/api/qc-standards/sync` 共用）在同步返回后调用 `SagKnowledgeSyncHook.importGuidelines("质控标准同步")`；版本一致跳过和 Redis 路径也会触发，保证 KB 与数据库当前版本一致。
- 主服务器诊断临床规则更新服务 `ClinicalRuleUpdateService.updateFromExecutionServer(String)` 在同步返回后调用 `SagKnowledgeSyncHook.importHabits("临床规则同步")`；诊疗规则表不导入（当前无对应 KB loader）。
- 导入钩子 `SagKnowledgeSyncHook` 捕获 `AlreadyRunningException` 和其他异常，只记录日志，不改变上游同步结果；导入正在运行时跳过，不影响同步任务。
- 生效范围：主服务器启动时首次同步、每日定时同步、手动同步接口都会触发；执行服务器侧的 GitHub 缓存同步不直接导入（Wiki 在主服务器，需等主服务器从执行服务器拉取并更新 DB 后导入）。
- 测试：新增 `SagKnowledgeSyncHookTest`(4)、`QcStandardUpdateServiceSagHookTest`(3)、`ClinicalRuleUpdateServiceSagHookTest`(2)；与 SAG 相关测试合计 28 个测试类 185 用例，加上既有同步服务/控制器回归 3 类 16 用例，共 31 类 201 用例全绿（定向执行，未跑全量）。
