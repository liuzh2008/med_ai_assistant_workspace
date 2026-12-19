# 测试服务器三类任务 wiki+DSH T1 直调 TDD 实施指南

- 日期：2026-12-19
- 状态：T1 TDD v0.2，**三项设计决策已确认；T1 最小任务集已实施并完成测试服验收（2026-12-20）；生产未部署、T1-N 扩展未实施**
- 实施记录：[T1 直调实施记录](<med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T1直调实施记录-20261220.md>)
- 开工前审核：[T1 直调设计与 TDD 审核](<doc/代码审查/2026-12-19-测试服务器三类任务wiki+DSH-T1直调设计与TDD审核.md>)
- 依据：[T1 直调设计](<doc/整体方案/测试服务器三类任务wiki+DSH-T1直调设计-20261219.md>)、[T0 方案 v0.3](<doc/整体方案/测试服务器病历生成-诊断分析-诊疗计划分析切换wiki+DSH-方案-20261219.md>)、[T0 TDD](<doc/TDD实施指南-测试服务器三类任务wiki+DSH-20261219.md>)、[T0 实施记录](<med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T0实施记录-20261219.md>)
- 范围：**仅 T1 最小任务集**：`WIKI_DSH` 下 24 个目标改为 DSH 直调，不创建 Prompt 任务；`WIKI_DSH` 下所有 AI 审查入口都禁用；`DEFAULT` 保持原 Prompt + 审查；5 个直连模板、7 个分析变体未直调；21 个 MCP 目标入口纳入。生产部署、其他模板、5/7 直调、删除旧 Prompt 不在本指南范围。
- 实测时间：2026-12-19；测试框架、命令、目录均为本仓库实测结果。

## 1. 项目概述

- **项目名称**：测试服务器三类任务 wiki+DSH T1 直调
- **项目描述**：在测试服务器 `WIKI_DSH` 下，把 24 个目标（22 个病历/摘要模板 + `诊断分析` + `诊疗计划表`）从“创建 Prompt 任务再由自动调度交给 DSH”改为“创建 DSH 直调任务、直接调用桥接、直接保存结果”；`WIKI_DSH` 下所有 AI 审查入口都禁用，`DEFAULT` 保留现有 Prompt 和全部审查能力。
- **开发周期**：约 4 个半天（约 16 小时，按 AI 编码节奏；含测试服 24 目标/21 MCP/回滚验收，不含生产部署与前端视觉改版）。
- **质量目标**：T1 新增核心逻辑自动化测试目标 ≥80%（JaCoCo 报告观测，不设全库门禁）；`WIKI_DSH` 24 目标不再产生 Prompt、不再产生任何审查 Prompt；`DEFAULT` 原 Prompt/审查回归通过；SAG 审计与 PII 检查通过。
- **模块清单**：
  1. **M1 直调任务与结果域**：`AI_DIRECT_TASK`、`PROMPTRESULT` 解除 Prompt 绑定、DSH 直调执行、并发/失败语义、审查事件隔离。
  2. **M2 入口与默认分支**：通用树/手动诊断/定时/入院流程、21 个 MCP 入口、`DEFAULT` 与 5 直连/7 变体不回归。
  3. **M3 结果展示与测试服验收**：结果列表/详情/待处理状态、诊断/病历/诊疗计划展示、无审查标识、PII 与回滚。

### T1 范围内与范围外

- **包含**：24 目标；21 个 MCP 目标（20 `medai_record_generate` + 1 `medai_diagnosis_analyze`）；手动/定时/入院流程/MCP；结果展示与编辑保存；`WIKI_DSH` 下所有 AI 审查入口禁用；DEFAULT 回归；测试服验收。
- **不包含**：5 个直连/7 个分析变体直调；其他模板；生产；删除旧 Prompt/PromptResult/审查数据；流式输出；新的 DSH 审查机制；默认审查入口重做。
- **口径边界**：不创建诊断分析/病历生成/诊疗计划的 `PROMPTS` 任务；结果保存为 `PROMPTRESULT` 并新增来源字段、允许 `PromptId` 为空（已确认）；直调仍向 DSH 传版本化模板正文/输出契约（已确认）；`WIKI_DSH` 下所有 AI 审查入口都禁用（已确认）。

## 2. 用户故事拆分

### 模块一：直调任务与结果域

#### 用户故事 1-1：WIKI_DSH 目标任务不落 Prompt
- **用户角色**：作为测试服医生/验收人员
- **需求描述**：我需要 `WIKI_DSH` 下 24 目标触发后只创建直调任务，不创建 Prompt，以便执行链真正脱离 Prompt 队列。
- **验收标准**：
  - Given 模式 `WIKI_DSH`，When 触发目标模板，Then 新增 1 条 `AI_DIRECT_TASK`，不新增该模板的 `PROMPTS` 行。
  - Given 模式 `DEFAULT`，When 触发同一目标，Then 仍创建 Prompt，并由现有自动调度/审查处理。
  - Given 5 个直连/7 个变体，When 触发，Then 仍走默认，不创建直调任务。
  - Given 目标缺映射、缺患者或桥接失败，Then 任务明确失败，不创建 Prompt，不回退默认模型。

#### 用户故事 1-2：直调结果可作为 AI 结果使用
- **用户角色**：作为医生
- **需求描述**：我需要直调结果像现有 AI 结果一样查看、编辑、保存，并能用于诊断/病历/诊疗计划流程。
- **验收标准**：
  - Given 直调任务完成，Then 生成 `PROMPTRESULT`，`PromptId` 为空、`SourceType=DSH_DIRECT`、`DirectTaskId` 指向任务、`LlmRoute=sag-wiki/dsh`。
  - Given 结果完成，When 打开 AI 结果/诊断页面，Then 可通过 `ResultId` 打开详情；不调用 Prompt 详情接口也能显示模板名。
  - Given 直调诊疗计划表结果，When 保存结构化诊疗计划项目，Then 项目仍以该 `ResultId` 关联并可再次读取。
  - Given 直调诊断/病历结果，When 通过病历摘要、患者数据、资料收集建议、入院记录解析或入院流程状态读取，Then 能识别直调结果，不因缺少 Prompt 行而漏读。
  - Given 医生编辑并保存直调 AI 结果，Then 保存成功，不因缺少 `PromptId` 失败。

#### 用户故事 1-3：DSH 结果不做 AI 审查
- **用户角色**：作为医生/验收人员
- **需求描述**：我需要直调结果直接展示，不再生成诊断审查/病历审查，避免多一轮不必要的审查。
- **验收标准**：
  - Given 直调诊断分析完成，Then 不创建 `诊断审查` Prompt，不显示 Gate 2/审查状态；诊断分析正文可直接查看和采纳。
  - Given 直调病历生成完成，Then 不创建 `病历审查-*` Prompt，不显示 AI 审查面板。
  - Given `DEFAULT` 模式的 Prompt 诊断/病历结果完成，Then 原有诊断审查/病历审查行为保持不变。
  - Given 对 DSH 直调结果调用诊断审查工具，Then 返回不适用，不创建审查任务；`DEFAULT` 模式结果仍按原能力处理。
  - Given `WIKI_DSH` 下医生从模板树或 MCP 手动发起任意 AI 审查模板，Then 入口不可用/请求被拒绝，不创建审查 Prompt；`DEFAULT` 下同类手动审查仍可用。
  - Given `WIKI_DSH` 下 5 个直连或 7 个变体产生默认模型结果，Then 其 AI 审查入口同样禁用；`DEFAULT` 恢复其原审查可用性。

### 模块二：入口与默认分支

#### 用户故事 2-1：手动入口统一分流
- **用户角色**：作为测试服医生
- **需求描述**：我需要通用模板树和 AI 诊断页的手动操作在 `WIKI_DSH` 下也走直调，并且不需要在前端知道 DSH 协议。
- **验收标准**：
  - Given 在通用模板树选择 24 目标之一，When `WIKI_DSH`，Then 服务端创建直调任务，不写 Prompt。
  - Given 在患者 AI 诊断页点击“诊断分析”，When `WIKI_DSH`，Then 直调诊断分析，不写 Prompt，不自动触发诊断审查。
  - Given 在通用模板树选择非目标模板，When `WIKI_DSH`，Then 保持非目标默认行为；若选择审查类模板，Then 入口不可用/请求被拒绝，不创建 Prompt。
  - Given 在通用模板树选择审查类模板，When `DEFAULT`，Then 仍可按原能力发起审查。

#### 用户故事 2-2：自动入口统一分流
- **用户角色**：作为测试服运维/自动化使用方
- **需求描述**：我需要每日定时、入院流程和 MCP 不绕过直调，也不重复创建 Prompt/任务。
- **验收标准**：
  - Given 每日定时任务生成 24 目标之一，When `WIKI_DSH`，Then 只创建一条直调任务，不创建 Prompt。
  - Given 入院流程阶段需要诊断分析或入院流程目标文书，When `WIKI_DSH`，Then 直调并可在流程页读取状态/结果。
  - Given 调用的 MCP 目标为 20 个记录/诊疗计划之一，Then 返回直调任务标识；调用的目标为 `诊断分析`，Then 返回直调任务标识；非目标仍走默认。
  - Given 同一患者同日重复触发且业务规则应去重，Then 不产生重复直调任务/结果（强制重跑按原语义）。

### 模块三：结果展示与测试服验收

#### 用户故事 3-1：结果列表与待处理状态完整
- **用户角色**：作为医生
- **需求描述**：我需要在结果列表中看到直调任务的处理中、完成、失败状态，不能因为无 Prompt 而消失。
- **验收标准**：
  - Given 直调任务处于 `PENDING/PROCESSING`，Then 结果列表展示处理中状态，不重复创建任务。
  - Given 直调任务完成/失败，Then 列表显示对应结果/失败状态，可按 `ResultId` 打开结果。
  - Given `DEFAULT` 的 Prompt 待处理/已完成结果，Then 原列表行为保持不变。

#### 用户故事 3-2：诊断/病历/诊疗计划界面无 DSH 审查
- **用户角色**：作为医生
- **需求描述**：我需要 DSH 结果页面不再出现审查等待、未审查、审查意见等噪声，同时保留人工审核/采纳。
- **验收标准**：
  - Given 直调诊断结果，Then 不展示“AI审查进行中/通过/未审查”，不触发 Gate 2 加载。
  - Given 直调病历结果，Then 不展示病历审查，不因空审查记录报错。
  - Given 直调诊疗计划表，Then 仍可按原交互读取/保存结构化项目。
  - Given 默认 Prompt 诊断/病历结果，Then 原审查状态和审查面板仍显示。

#### 用户故事 3-3：测试服验收、PII 与回滚
- **用户角色**：作为验收负责人/运维
- **需求描述**：我需要用真实测试服验证直调结果、入口、无 Prompt/无审查、PII 和回滚。
- **验收标准**：
  - Given 24 目标各 2 条可用病例，Then 目标成功且无新增 Prompt/审查；结果无患者 ID/患者根路径/内部路径。
  - Given 21 个 MCP 目标入口，Then 目标和结果路由正确；非目标不受影响。
  - Given 切换 `DEFAULT`，Then 原 Prompt + 审查链路恢复；切回 `WIKI_DSH` 后直调恢复。
  - Given 验收完成，Then 测试服保持 `WIKI_DSH`，主后端/自动调度/桥接健康。

## 3. TDD 实施计划

### 3.1 任务分解

**AI 执行纪律**：① 禁止修改/删除测试来让用例通过；② 禁止实现周期表未登记的功能，超范围需求先补周期；③ 同一问题连续修复 2 次仍未通过，停止并重新规划，不做第三次试错。测试先行；红阶段前不写生产代码。

#### T1 最小任务集（本次）

**任务 A-1：直调任务模型与结果载体**
- **前置实查（只读，不写生产）**：核对测试服 Oracle `PROMPTRESULT.PromptId` 约束、现有列、索引和旧结果数量；确认迁移“加列→回填→允许空 PromptId→切换读取”的顺序与回滚条件。该步骤不通过不得进入后续红绿周期。
- 红阶段：新增 `AiDirectTaskModelTest`：`directTask_saveAndFindByPatient`、`promptResult_directResult_promptIdNull`、`promptResult_sourceFields_queryByPatientAndTemplate`、`treatmentPlanItem_directResult_stillResolves`。验证 schema/实体迁移前后的旧 PromptResult 读取。
- 绿阶段：新增 `AI_DIRECT_TASK`；`PROMPTRESULT` 增加来源字段/允许空 PromptId；实现直调结果保存与按患者/模板查询；旧 Prompt 结果兜底。
- 重构阶段：将“结果来源判定”和“患者/模板结果查询”收敛到结果域服务，避免散落 `JOIN Prompt`。

**任务 A-2：DSH 直调执行与并发**
- 红阶段：新增 `DshSagDirectTaskServiceTest`：`submit_target_createsTaskWithoutPrompt`、`execute_usesDirectBridgeWithoutPatientData`、`execute_i1_passesMinimalContext`、`execute_bridgeFailure_marksFailedNoFallback`、`execute_concurrency_respectsBoundedWorker`、`execute_duplicate_respectsDedupe`。
- 绿阶段：实现直调任务服务/worker，复用桥接的 24 目标映射和 SAG 审计；按 `DshSagBridgeClient` 直调重载发送患者 ID、目标 taskKind/docSlug、模板正文和 I1 最小上下文；结果保存到结果域。
- 重构阶段：将模板正文解析、桥接请求构造、任务 claim 与结果保存拆为可测组件；worker 与 Prompt 自动调度隔离。

**任务 A-3：保存结果时不发布审查**
- 红阶段：新增 `DshDirectNoReviewTest`：`diagnosisDirect_doesNotPublishDiagnosisReview`、`recordDirect_doesNotPublishRecordReview`、`defaultDiagnosis_stillPublishesReview`、`defaultRecord_stillPublishesReview`、`diagnosisReviewTool_forDirectResult_notApplicable`、`reviewTemplate_modeWIKI_DSH_blocked`、`reviewTemplate_modeDEFAULT_allowed`、`reviewTool_modeWIKI_DSH_notApplicable`、`reviewTool_modeDEFAULT_works`。
- 绿阶段：新增直调结果保存路径，绕过会发布诊断/病历审查事件的 `PromptPollingService` 保存逻辑；结果页面/审查工具识别 `SourceType=DSH_DIRECT`；`WIKI_DSH` 下统一拒绝审查模板/工具，`DEFAULT` 保留。
- 重构阶段：把“模式/结果来源 → 是否可审查”集中为一个策略组件；默认路径的事件发布原样保留。

**任务 A-4：结果派生读取器兼容**
- 红阶段：新增 `PromptResultConsumerCompatibilityTest`：`medicalSummary_directResultIncluded`、`patientDataDiagnosisResult_directIncluded`、`dataCollectionAdvice_directDiagnosisIncluded`、`admissionRecordResolver_directResultVisible`、`flowCompletion_directTaskRecognized`、`timerTodayPatientIds_directResultIncluded`。
- 绿阶段：改造病历摘要、患者数据、资料收集建议、入院记录解析、流程完成判定、定时患者清单等读取器，使其识别 `SourceType=DSH_DIRECT` 结果或直调任务；旧 Prompt 结果仍可读。
- 重构阶段：统一“按患者+模板取最新结果”和“任务/结果是否完成”的查询入口，避免各消费者自行写 `JOIN Prompt`。

**任务 B-1：手动入口分流**
- 红阶段：新增 `AiGenerationRouterTest`：`savePrompt_modeWIKI_DSH_24Target_routesDirect`、`savePrompt_modeWIKI_DSH_nonTarget_keepsPrompt`、`savePrompt_modeDEFAULT_keepsPrompt`、`savePrompt_direct5AndVariants7_keepPrompt`、`savePrompt_reviewTemplate_WIKI_DSH_rejected`、`savePrompt_reviewTemplate_DEFAULT_allowed`、`manualDiagnosis_WIKI_DSH_noDiagnosisReview`。
- 绿阶段：在 `savePrompt`/手动诊断服务中接入路由；`WIKI_DSH` 目标不写 Prompt；审查模板在 `WIKI_DSH` 拒绝、`DEFAULT` 保留；返回直调任务标识；其他路径不变。
- 重构阶段：路由只做一次；避免在前端判断目标/模式；审查入口策略与目标路由分开判定。

**任务 B-2：自动入口分流**
- 红阶段：新增 `TimerPromptGeneratorDirectTest`、`AdmissionFlowDirectTest`：`dailyTarget_routesDirect`、`dailyNonTarget_keepsPrompt`、`flowDiagnosis_WIKI_DSH_direct`、`flowAdmissionDoc_WIKI_DSH_direct`、`flowNonTarget_keepsPrompt`。
- 绿阶段：每日定时、入院流程诊断/文书接入直调；保留既有去重、强制重跑、诊断前置门禁和入院资料校验。
- 重构阶段：抽出自动入口的公共提交方法，复用同一路由策略；非目标不感知新域。

**任务 B-3：21 个 MCP 入口及状态工具**
- 红阶段：新增 `RecordGenerateToolDirectTest`、`DiagnosisAnalysisToolDirectTest`、`McpDirectStatusTest`：`recordGenerate_20Targets_direct`、`diagnosisAnalyze_target_direct`、`recordGenerate_nonTarget_keepsPrompt`、`diagnosisAnalyze_default_keepsPrompt`、`statusTool_readsDirectTask`、`reviewTool_directNotApplicable`、`reviewTool_modeWIKI_DSH_notAvailable`、`reviewTool_modeDEFAULT_works`。
- 绿阶段：20 个记录/诊疗计划 + 1 个诊断目标在 `WIKI_DSH` 直调；状态工具读直调任务/结果；`WIKI_DSH` 下审查工具不可用，`DEFAULT` 保留；默认/非目标不回归。
- 重构阶段：统一 MCP 提交/状态适配层；保留默认字段兼容；不复制 21 套分支。

**任务 C-1：结果列表、详情与编辑适配**
- 红阶段：新增 `PromptResultControllerDirectTest`、前端 `test/ai/direct-result-adapter.test.mjs`：`patientPromptDetails_includesDirectCompleted`、`patientPromptDetails_includesDirectPending`、`patientPromptDetails_keepsPendingPrompt`、`detail_byResultId_direct_doesNotRequirePromptId`、`saveResult_direct_updatesByResultId`、`adapter_direct_hidesReviewStatus`。
- 绿阶段：结果列表/详情/保存接口按 `SourceType`/`DirectTaskId` 适配；待处理直调任务进入列表；`AIResults` 对直调结果不再调用 Prompt 详情接口；`DEFAULT` 字段保持。
- 重构阶段：统一结果 DTO/来源元数据；避免 UI 多个组件各自判断审查。

**任务 C-2：诊断/病历/诊疗计划页面与审查抑制**
- 红阶段：新增/扩展 `test/diagnosis/*`、`test/ai/*`、`test/dsh/*` 及必要的 Cypress 场景：`diagnosisDirect_noGate2Request`、`recordDirect_noReviewPanel`、`treatmentPlan_directResult_saveAndReload`、`defaultDiagnosis_reviewPanelStillVisible`、`defaultRecord_reviewStillVisible`、`modeWIKI_DSH_reviewEntriesHidden`、`modeWIKI_DSH_manualReviewBlocked`、`modeDEFAULT_manualReviewStillAvailable`。
- 绿阶段：`AIDiagnosisAnalysisTab`、`AIResults`、`PromptList`、`TreatmentPlanTable` 按模式/来源工作；`WIKI_DSH` 不请求/不显示审查、不提供手动审查入口；`DEFAULT` 保持审查；诊疗计划表继续按 ResultId 保存。
- 重构阶段：把审查显示/入口条件统一为一个策略，不让各页面重复拼条件。

**任务 C-3：测试服覆盖、PII 与回滚**
- 红阶段：新增/扩展测试服验收脚本：24 目标 ×2 病例、21 MCP、手动/定时/入院流程各至少 1 条、DEFAULT 回归、直调失败、回滚、PII/内部路径扫描。断言 24 目标执行后不新增目标 Prompt/审查 Prompt。
- 绿阶段：通过实际测试服脚本验证；核对 LlmRoute、SAG 审计、结果页面、任务状态、无患者 ID/路径；保持 `WIKI_DSH`。
- 重构阶段：把可复用的验收检查脚本收敛为明确命名的测试服脚本；不把患者数据写入仓库/文档。

#### T1-N 扩展任务集（未经确认不得纳入）

| 扩展 | 状态 | 不纳入原因 |
|---|---|---|
| 5 个直连模板/7 个分析变体直调 | 未确认 | 用户明确保持默认 |
| 其他模板/审查类模板直调 | 未确认 | 超出 24 目标 |
| 再用一张独立结果表替代 PromptResult | 已否决 | 用户确认复用 PromptResult |
| DSH 内置全部模板契约（不传模板正文） | 已否决 | 用户确认仍传版本化模板正文 |
| 移除旧 Prompt/PromptResult/自动调度 | 未确认 | 回滚与历史兼容所需 |
| 流式直调、多模态、生产部署 | 未确认 | 不在 T1 最小闭环 |

### 3.2 红-绿-重构周期表

| 周期 | 红（失败测试） | 绿（最小实现） | 重构 | 预估耗时（分钟） | 状态 |
|---|---|---|---|---|---|
| 1 | A-1 模型/结果查询测试 | 新增直调任务表、结果来源字段、空 PromptId 兼容 | 结果域查询收敛 | 40 | 已完成 |
| 2 | A-2 直调执行/并发/失败测试 | 直调服务与 worker、桥接直调重载 | 拆 task/execute/result | 60 | 已完成 |
| 3 | A-3 审查事件隔离测试 | 直调保存绕开审查事件；来源策略 | 审查资格策略单一入口 | 35 | 已完成 |
| 4 | A-4 派生读取器兼容测试 | 结果派生读取器识别直调结果/任务 | 统一结果完成/最新查询入口 | 40 | 已完成 |
| 5 | B-1 手动入口/诊断路由测试 | `savePrompt`/手动诊断路由 | 路由只判一次 | 60 | 已完成 |
| 6 | B-2 定时/入院流程测试 | 定时/流程接入直调，保留前置校验 | 公共自动提交方法 | 45 | 已完成 |
| 7 | B-3 MCP 21 入口/状态测试 | MCP 直调与状态适配 | 统一 MCP 提交/状态层 | 45 | 已完成 |
| 8 | C-1 结果列表/详情/编辑测试 | 列表/详情/保存按来源适配 | 统一结果 DTO | 75 | 已完成 |
| 9 | C-2 诊断/病历/诊疗计划 UI 测试 | 结果页面/计划表/审查显示适配 | 审查显示策略单一入口 | 50 | 已完成 |
| 10 | C-3 测试服验收/回滚脚本 | 测试服直调验收、PII/回滚 | 验收脚本命名/收敛 | 90 | 已完成 |

> 预估主要用于排期，不等于最终工期；如某周期超过 30 分钟，先评估是否任务本身应拆分，不把完整任务硬拆成无意义小步。

## 4. 测试策略

### 4.1 测试金字塔配置

- **单元测试（70%）**：Java 21 + JUnit 5 + Mockito；覆盖任务保存、路由、去重、结果来源、审查资格、直调失败、审查事件隔离。Bridge 使用 Node 24 内置 `node:test` + `node:assert/strict`。
- **集成测试（20%）**：Spring Boot 测试/Mockito 边界验证结果查询、`savePrompt`/MCP/Flow 路由、结果列表/详情、`TreatmentPlanItem` 兼容；数据层优先使用 H2 `datajpa-test` 或 mock repository，不依赖生产 Oracle。
- **E2E 验收（10%）**：测试服真实模式/桥接/DSH 调用；24 目标 ×2 病例、21 MCP、手动/定时/入院流程、DEFAULT 回归、回滚、PII。前端页面如改动影响 AI 结果/诊断/诊疗计划交互，使用现有 Cypress 场景；本 T1 不新增 Vue 单测框架。

### 4.2 测试环境配置（实测）

- **后端实测栈**：Maven 3.9.x、Java 21、Spring Boot 3.5.8；Surefire 3.2.5、Failsafe 3.2.5、JaCoCo 0.8.12。`src/test/java` 当前 **566 个 `*Test.java`、6 个 `*IT.java`**（2026-12-19 实测）。
- **后端命令**（从 `med_ai_assistant_1.0_bs_backend/`）：
  - 测试独立执行：`mvn test -Dtest=AiDirectTaskModelTest`
  - 路由/执行组合：`mvn test -Dtest=AiGenerationRouterTest,DshSagDirectTaskServiceTest,DshDirectNoReviewTest`
  - MCP/入口组合：`mvn test -Dtest=RecordGenerateToolDirectTest,DiagnosisAnalysisToolDirectTest,TimerPromptGeneratorDirectTest,AdmissionFlowDirectTest`
  - 结果接口组合：`mvn test -Dtest=PromptResultControllerDirectTest,PromptResultConsumerCompatibilityTest`
  - 项目规则禁止 `mvn test` 全量（`.qoder/rules/06-testing.md`）；必须定向执行并核对输出 `Tests run: N`。
- **集成承接**：Surefire 排除 `**/*IT.java`/`**/*ITCase.java`；Failsafe 承接它们。本 T1 不新增 `*IT`；如确需新增，必须用 `mvn verify` 并确认 Failsafe 实际执行。
- **Mock 约定**：使用 `@MockitoBean`，不使用 `@MockBean`；测试命名 `{方法}_{场景}_{期望}`，并配 `@DisplayName`。
- **Bridge 实测栈**：Node 24 `node:test`；现有测试 `scripts/dsh-sag-bridge/test/prompt-builder.test.mjs`，命令：
  `node --test scripts/dsh-sag-bridge/test/prompt-builder.test.mjs`
  新增桥接相关测试放 `scripts/dsh-sag-bridge/test/*.test.mjs`；本 T1 优先复用桥接契约测试，不改变 DSH 技能/SAG 协议。
- **前端实测栈**：Node 24 内置 `node:test`；**没有 Vitest/Jest 依赖**，不要新增未实测框架。现有脚本包括 `npm run test:ai`、`npm run test:dsh`、`npm run test:diagnosis`、`npm run test:flow`、`npm run test:software-help`、`npm run test:e2e`（Cypress）。纯适配逻辑放 `test/ai/*.test.mjs` 并用 `npm run test:ai`；页面级回归使用现有 Cypress。
- **CI 现状**：主项目未发现运行本仓库测试的测试流水线；**CI 测试门禁：待建设（现状：无）**。T1 不把新增 CI 作为完成条件。
- **测试数据**：沿用 T0 的 C1–C6、E1/E2 和夹具；不写入患者姓名/证件号/联系方式/患者根路径；测试服验收只记录病例标签和结果元数据。

### 4.3 测试栈实测核对与假绿排查

| 核对项 | 实测位置 | 结论 |
|---|---|---|
| 单元测试框架/命令 | `pom.xml` surefire 3.2.5；`.qoder/rules/06-testing.md` | JUnit 5 + Mockito；`mvn test -Dtest=XxxTest`；禁止全量 |
| 集成测试承接 | `pom.xml` failsafe 3.2.5 | Failsafe 承接 `*IT.java`/`*ITCase.java`；本 T1 不新增 IT |
| E2E 载体 | 前端 `package.json` Cypress；测试服 API/DSH 脚本 | Cypress 存在；T1 仍以测试服 API/DSH 为主，页面改动才跑页面场景 |
| 覆盖率/门禁 | `pom.xml` JaCoCo 0.8.12 | `prepare-agent` + `report`，无 `check`；只能观测 |
| 前端测试框架 | `package.json` 无 Vitest/Jest；有 `node --test` 与 Cypress | 不新增 Vitest；结果适配用 Node test，页面用 Cypress |
| Bridge 测试 | `scripts/dsh-sag-bridge/test/prompt-builder.test.mjs` | Node `node:test` |
| 测试 CI | `.github/workflows/` | 主项目无测试流水线；测试 CI 待建设 |
| 测试文件/glob | Surefire 默认 `*Test.java`；前端 `test/ai/*.test.mjs`；Bridge `*.test.mjs` | 新测试必须落在对应 glob；不写不被扫描的文件名 |
| Mockito 约定 | `.qoder/rules/06-testing.md` | 使用 `@MockitoBean`，不用 `@MockBean` |

**假绿排查**：

- 定向测试必须看到 `Tests run: N`（N>0）或 Node 的 pass/fail 计数；只有 `BUILD SUCCESS` 不算通过。
- 新增 Java 测试必须命名 `*Test.java`；若写 `*IT.java` 必须确认 Failsafe 实际执行，本 T1 不新增。
- 新增前端适配测试必须放 `test/ai/*.test.mjs` 并由 `npm run test:ai` 实际执行；不得写未被脚本扫描的文件。
- 不使用修改/删除测试、硬编码期望值、跳过测试来绕过失败；同一问题连续修复 2 次仍失败就停下重新规划。
- 测试服验收必须核对“无 Prompt 行、无审查 Prompt、直调结果 ResultId、LlmRoute、SAG 审计、PII 扫描”，不能只看界面提示。

## 5. 质量保障体系

### 5.1 代码质量门禁

| 质量指标 | 目标值 | 检查工具 | 执行机制现状（实测） | 执行时机 |
|---|---|---|---|---|
| 单元测试覆盖率 | T1 新增核心逻辑目标 ≥80%；不设全库覆盖率门禁 | JaCoCo 0.8.12 | `prepare-agent`+`report`，无 `check`；只能观测 | 周期结束查看报告 |
| 圈复杂度 | ≤15（目标） | 未发现 SonarQube/PMD 强制配置 | 目标（待接入）；当前无本地强制门禁 | 未执行 |
| 测试通过率 | 100% | Surefire / Node test | 本地定向测试命令，核对 `Tests run` / pass 计数 | 每次完成一个周期 |
| 代码规范 | 0 阻塞性错误 | 现有项目编译/测试基线 | 编译+定向测试；无新增静态门禁 | 每周期 |
| 重复代码率 | 不新增明显复制分支 | 人工评审 | 当前无强制门禁 | 代码评审 |
| 审查事件隔离 | DSH 直调结果 0 审查 Prompt | 自动化断言 + 测试服日志 | 由 C-3 验收检查 | 测试服验收 |
| 无 Prompt 断言 | 24 目标在 WIKI_DSH 下 0 新 Prompt | 自动化/测试服查询 | 由 C-3 验收检查 | 测试服验收 |

**门禁撰写规则**：没有执行机制的目标标注“目标（待接入）”，不得写成既成事实；全局覆盖率不设不可达门禁。

### 5.2 验收测试驱动开发（ATDD）

```gherkin
Feature: WIKI_DSH 下 24 目标直调且不做 AI 审查
  As a 测试服医生
  I want 目标模板触发后直接由 DSH+SAG 生成结果
  So that 不需要创建 Prompt 任务，也不需要额外的诊断/病历审查

  Scenario: 手动诊断分析直调且不审查
    Given AI 生成方式为 WIKI_DSH
    And 患者资料可由 SAG 检索
    When 医生在患者 AI 诊断页点击“诊断分析”
    Then 系统创建一条诊断分析直调任务
    And 不创建诊断分析 Prompt 任务
    And 完成后不创建诊断审查 Prompt
    And 医生可直接查看诊断分析结果

  Scenario: 病历目标直调且不触发病历审查
    Given AI 生成方式为 WIKI_DSH
    When 医生从模板树生成一个目标病历模板
    Then 系统创建直调任务并返回结果
    And 不创建该病历的 Prompt 任务
    And 不创建“病历审查-{类型}” Prompt

  Scenario: DEFAULT 模式保留原有 Prompt 与审查
    Given AI 生成方式为 DEFAULT
    When 医生生成诊断分析或目标病历
    Then 系统仍创建 Prompt 任务
    And 完成后的自动诊断审查/病历审查行为保持不变
```

## 6. 风险管理

### 6.1 风险识别与缓解

- **技术风险**：`PROMPTRESULT` 被多个查询/UI/诊疗计划项目依赖，解除 Prompt 绑定可能引入默认路径回归。
- **需求变更风险**：T1 从“24 目标路由”升级为“结果域、入口、UI、审查整体改造”，若范围再扩大（5/7、其他模板）会失控。
- **集成风险**：MCP 目标/状态接口、前端结果选择、诊断审查事件、旧 Prompt 历史之间接口面多。
- **安全/合规风险**：直调不得把完整患者资料带入请求；仍需 SAG 审计、PII 扫描、无内部路径。
- **容量风险**：T0 批量并发曾触发 DSH 超时；直调 worker 与桥接并发需限流。
- **数据风险**：`PROMPTRESULT.PromptId` 可能受数据库非空约束；迁移须实测，不得假设。

| 风险类型 | 影响程度 | 发生概率 | 缓解措施 |
|---|---|---|---|
| 技术风险（结果域耦合/默认回归） | 高 | 中 | 先做 A-1/A-3，保留 Prompt 路径回归；定向执行 566 个现有测试中的相关测试 |
| 需求变更风险（范围扩大） | 高 | 中 | 以 §1 的 MVP 边界为准；5/7、删除旧 Prompt/PromptResult、其他模板另行审核 |
| 集成风险（MCP/UI/审查接口） | 高 | 中 | B-3/C-1/C-2 分别测试，保留 DEFAULT 双验；不一次性清理旧链 |
| 技术风险（并发/超时） | 中 | 中 | 独立有界 worker；按桥接并发 2 限流；失败明确不重试风暴 |
| 数据风险（PromptId 非空/迁移） | 中 | 中 | 先查 Oracle 约束；迁移前备份；迁移后核对旧 Prompt/Result 查询 |
| 合规风险（PII/路径） | 高 | 低 | 复用 T0 SAG 审计与 PII 扫描；测试数据标签化 |
| 运维风险（回滚） | 中 | 低 | `DEFAULT` 切换验证；直调任务与 Prompt 分开；旧历史不删除 |

### 6.2 范围控制

- 审核通过后按 **T1 最小任务集**做；任何扩展（尤其是 5/7 直调、删除旧 Prompt）先补任务并确认。
- 三项设计决策已确认（结果载体、模板正文契约、`WIKI_DSH` 审查入口禁用）；开工前只剩 Oracle `PromptId` 约束/迁移前置实查（A-1）。若实查要求改结果载体迁移方案，先停下重规划，不边做边改。

## 7. 交付与验收

### 7.1 迭代交付计划

| 时间点 | 交付物 | 验收标准 | 负责人 |
|---|---|---|---|
| 第 1 个半天 | A-1/A-2/A-3 完成 | 直调任务/结果域测试通过；直调执行不产生 Prompt/审查事件；旧结果查询回归 | 开发/测试 |
| 第 2 个半天 | B-1/B-2/B-3 完成 | 手动、定时、入院流程、21 MCP 路由通过；DEFAULT 回归 | 开发/测试 |
| 第 3 个半天 | C-1/C-2 完成 | 结果列表/详情/编辑、诊断/病历/诊疗计划 UI 通过；直调结果无审查标识 | 开发/测试 |
| 第 4 个半天 | C-3 测试服验收 | 24 目标 ×2、21 MCP、手动/自动入口、PII、失败/回滚通过；保持 WIKI_DSH | 验收负责人 |

> 实际耗时会受 Oracle 迁移和测试服 DSH 队列影响；以实际测试输出为准。

### 7.2 验收检查清单

- **功能验收**：
  - 24 目标在 `WIKI_DSH` 下走直调，不新增 Prompt；结果 `LlmRoute=sag-wiki/dsh`；
  - `WIKI_DSH` 下所有 AI 审查入口都禁用（含自动/手动诊断审查、病历审查、MCP 审查工具），不产生审查 Prompt，结果界面无审查状态；DEFAULT 原有自动/手动审查通过；
  - 21 MCP 目标入口、手动/定时/入院流程均通过；非目标/5 直连/7 变体执行保持默认（`WIKI_DSH` 审查入口同样禁用）；
  - 结果可查看、编辑、保存；诊疗计划项目仍能按 ResultId 读取/保存。
- **测试验收**：
  - 周期 1–10 的失败测试先红后绿；新增测试通过；输出有 `Tests run`/Node pass 计数；未改/删测试；
  - 后端用 `mvn test -Dtest=...` 定向执行，不运行全量；Bridge/前端脚本按实测命令执行；无未被扫描的 `*IT`；
  - 新增核心逻辑覆盖率目标 ≥80%（报告观测，不设全库门禁）。
- **代码质量**：
  - 24 目标、21 MCP、DEFAULT/5 直连/7 变体路由不误伤；SAG 审计保留；无 PII/内部路径；直调失败不回退默认；
  - 直调 worker 并发受控；无重复 Prompt/审查任务。
- **文档验收**：
  - T1 设计、TDD、结果载体/入口/审查边界与实际一致；测试服验收记录可复现；未完成项进入扩展/待办列表。

## 附：T1 明确不做与开工确认

- 不做：5 个直连/7 个变体直调；其他模板；生产部署；删除旧 Prompt/PromptResult；独立结果表（已否决）；DSH 技能/模型升级；新审查机制。
- 需先审核确认：无；结果载体、模板正文契约、`WIKI_DSH` 审查入口禁用三项已确认。开工前仅需完成 Oracle `PromptId` 约束/迁移前置实查。
- 开工确认：本次按 **T1 最小任务集** 做，范围为 24 目标直调 + 21 MCP + DEFAULT 保留 + 结果/UI/无审查；验收为 §7.2。若会中新增扩展，先补周期并确认，不直接实现。
