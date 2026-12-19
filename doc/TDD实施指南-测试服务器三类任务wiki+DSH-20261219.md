# 测试服务器三类任务 wiki+DSH TDD 实施指南

- 日期：2026-12-19
- 依据：[方案 v0.3](<doc/整体方案/测试服务器病历生成-诊断分析-诊疗计划分析切换wiki+DSH-方案-20261219.md>)、[T0 模板入口病例矩阵](<doc/整体方案/测试服务器三类任务wiki+DSH-T0模板入口病例矩阵-20261219.md>)、[T0 病例输入补充](<doc/整体方案/测试服务器三类任务wiki+DSH-T0病例输入补充-20261219.md>)
- 测试夹具：[T0 输入夹具 JSON](<doc/整体方案/测试服务器三类任务wiki+DSH-T0输入夹具-20261219.json>)
- 实施记录：[测试服务器三类任务wiki+DSH-T0实施记录-20261219.md](<med_ai_assistant_1.0_bs_backend/doc/迭代/测试服务器三类任务wiki+DSH-T0实施记录-20261219.md>)
- 验收状态（2026-12-19）：24 目标×2 病例 48/48、核心 30 30/30、21 个 MCP 目标 21/21、5 直连/7 变体默认 12/12、审查类默认 3/3、失败语义、回滚与 PII 扫描完成；测试服保持 `WIKI_DSH`。
- 范围：**仅 T0 最小任务集**：24 个目标模板、21 个 MCP 目标入口、病例/输入夹具、目标/非目标路由与回滚。5 个直连模板、7 个分析变体、生产部署不在本指南范围。
- 实测时间：2026-12-19；本文测试框架、命令、目录均为本仓库实测结果。

## 1. 项目概述

- **项目名称**：测试服务器三类任务 wiki+DSH 路由
- **项目描述**：在测试服务器上，将 T0 冻结的 24 个目标模板（22 个病历模板 + 诊断分析/诊疗计划表）在通用 Prompt 模板树、21 个 MCP 入口和既有自动调度中路由到 SAG-Wiki + DSH；5 个直连模板、7 个分析变体和其他自动模板继续默认；验证后保持 `AI_GENERATION_MODE=WIKI_DSH`。
- **开发周期**：约 2 个半天（12–16 小时，按 AI 编码节奏；含测试服 24 目标/核心 30 任务/21 MCP 验收等待，不含生产部署）。
- **质量目标**：T0 新增核心逻辑均有自动化测试；新增核心逻辑单元测试覆盖率目标 ≥80%（JaCoCo 报告观测，不设全库覆盖率门禁）；24 目标路由、21 MCP 入口、5 个直连模板/7 个分析变体默认、目标失败不回落默认、回滚与 PII/审计均须有证据。
- **模块清单**：
  1. **M1 目标范围路由与 MCP 入口**（24 目标、21 MCP、5 直连/7 变体排除、帮助文案）
  2. **M2 桥接、canonical catalog 与 I1 输入**（24 个映射、9 个合成夹具、SAG 审计）
  3. **M3 测试服覆盖、回归与回滚**（24 目标、核心 30 任务、21 MCP、回滚）

### T0 边界

- 包含：24 目标的目标范围 DSH；20 个 `medai_record_generate` + 1 个 `medai_diagnosis_analyze` 的即时提交路由；`PromptExecutionController`/`PromptSubmissionService`/旧 `PromptService`；24 目标 canonical catalog；I1 夹具；测试服验收。
- **T0 实测补充**：测试服执行服务器自身也运行 `PromptSubmissionService` 定时扫描待处理 Prompt，会在主自动调度前默认提交目标；T0 测试服执行服务器配置增加 `prompt.submission.enabled=false`（仅测试服配置），确保目标只由主自动调度接管、非目标默认提交由主服务器承担。此配置不改变生产默认。
- 不包含：5 个直连模板的专用入口改造；7 个分析变体；真实术前访视/MDT/转科/沟通/原始语音数据；24 目标 ×5 例全量；生产部署；本地 Qwen/Strata；逐模板开关。

## 2. 用户故事拆分

### 模块一：目标范围路由与 MCP 入口

#### 用户故事 1-1：目标走 DSH、非目标走默认
- **用户角色**：作为测试服使用医生/运维
- **需求描述**：我需要 `WIKI_DSH` 仅对 24 个目标生效，其他自动模板保持默认，以便只切换确认范围。
- **验收标准**：
  - Given 模式为 `WIKI_DSH`，When 投递 24 个目标之一的待处理 Prompt，Then 主自动调度将其交给 DSH，结果 `LlmRoute=sag-wiki/dsh`。
  - Given 模式为 `WIKI_DSH`，When 投递非目标自动模板（含 5 个直连模板、7 个分析变体、`诊断审查`、`病历审查-*`、`资料收集建议`），Then 继续默认执行，不因本次切换失败。
  - Given 目标模板缺映射/缺输入/桥接失败，When 执行，Then Prompt 明确执行失败，不静默回退默认模型。
  - Given `DEFAULT` 模式，When 执行同一目标模板，Then 恢复原默认链路。

#### 用户故事 1-2：21 个 MCP 目标入口不绕过目标路由
- **用户角色**：作为通过 MCP 调用 MedAi 的 DSH/自动化使用方
- **需求描述**：我需要 `medai_record_generate`（20 个）和 `medai_diagnosis_analyze`（1 个）的即时提交也遵循目标/非目标路由，以便 MCP 不绕过 `WIKI_DSH`。
- **验收标准**：
  - Given 目标是 20 个记录/诊疗计划模板，When 调用 `medai_record_generate`，Then 该 Prompt 最终走 DSH 目标路由。
  - Given 目标是 `诊断分析`，When 调用 `medai_diagnosis_analyze`，Then 该 Prompt 最终走 DSH 目标路由。
  - Given 目标 Prompt 经 MCP 立即提交，When 路由生效，Then 不得把它标成普通默认“已提交”后绕过 `PromptExecutionController`。
  - Given 非目标模板经 `medai_record_generate` 或 `medai_diagnosis_review` 提交，When 执行，Then 保留默认路径。

#### 用户故事 1-3：帮助/API 说明与实际范围一致
- **用户角色**：作为测试服操作者
- **需求描述**：我需要页面帮助和 API 说明明确写出目标 24 个、5 个直连不纳入、7 个变体暂缓、其他自动模板默认，以免误以为全部病历模板已切换。
- **验收标准**：
  - Given 用户查看“服务器参数设置”的 AI 生成方式说明，Then 能看到目标范围而非“其他模板一律失败”的旧描述。
  - Given 查看 API/帮助，Then 不把 5 个直连模板或 7 个分析变体写成已切换。
  - Given 测试断言检查帮助文案，Then 新语义可被静态测试检出。

### 模块二：桥接、canonical catalog 与 I1 输入

#### 用户故事 2-1：24 目标登记为单一目录
- **用户角色**：作为实现/测试人员
- **需求描述**：我需要 24 个目标在 Java 主后端与桥接使用同一份 canonical catalog（或双向一致性校验），以便扩模板时不漂移。
- **验收标准**：
  - Given 读取 canonical catalog，Then 恰有 24 个目标、21 个 MCP 目标、无 5 个直连/7 个分析变体。
  - Given Java 侧与桥接侧读取同一目录或做双向校验，When 任一侧多/少一个模板，Then 测试失败。
  - Given 目标模板缺 taskKind/docSlug，Then 不得进入 DSH。

#### 用户故事 2-2：I1 输入最小化、可追溯、可审计
- **用户角色**：作为临床/质控使用方
- **需求描述**：我需要 `病史语音识别校正`、`请会诊记录`、`转科记录`、`会诊意见`、`多学科讨论记录`、`四级手术术前多学科讨论记录`、`医患沟通记录` 等 I1 目标接收最小上下文，以便生成结果不缺关键输入。
- **验收标准**：
  - Given 使用 `FX-VOICE-HISTORY`/`FX-CONSULT-PURPOSE`/`FX-TRANSFER-REASON`/`FX-MDT*`/`FX-COMM-*`/`FX-PREOP-VISIT`，When 构造目标请求，Then 仅传该模板需要的最小上下文。
  - Given I0 模板，When 构造请求，Then 不传旧 `objectiveContent`/`dailyRecords`。
  - Given I1 输入，When 生成，Then 患者 SAG 检索仍执行、SAG 审计通过、输出无患者 ID/患者根路径/内部路径。
  - Given 夹具缺失或字段非法，Then 目标明确失败，不静默使用默认上下文。

### 模块三：测试服覆盖、回归与回滚

#### 用户故事 3-1：24 目标与案例证据齐全
- **用户角色**：作为验收负责人
- **需求描述**：我需要用 C1–C6、E1/E2 和夹具验证 24 个目标至少各 2 条病例，同时保留核心 30 任务回归。
- **验收标准**：
  - Given 24 目标逐一执行 2 条可用病例，Then 每个目标有成功结果、路由/审计/PII 检查通过。
  - Given 5 例 × 诊断分析、诊疗计划表、首次病程、查房、术前讨论、术前小结，Then 30/30 结构完整，与上一期口径一致。
  - Given 21 个 MCP 入口，Then 20 记录 + 1 诊断分析目标/非目标路由正确。

#### 用户故事 3-2：不误伤与回滚
- **用户角色**：作为测试服运维
- **需求描述**：我需要 5 个直连模板、7 个分析变体和其他非目标自动模板保持默认，并可切回 `DEFAULT`。
- **验收标准**：
  - Given `WIKI_DSH`，When 5 个直连模板/7 个分析变体/`诊断审查`/`病历审查-*`/`资料收集建议` 执行，Then 仍默认，不被误报为 DSH。
  - Given 切换 `DEFAULT`，When 自动化任务执行，Then 原默认链路恢复，健康检查通过。
  - Given 验证完成，Then 测试服保持 `WIKI_DSH` 且主后端/自动调度/桥接健康。

## 3. TDD 实施计划

### 3.1 任务分解

**AI 执行纪律**：① 禁止修改/删除测试来让用例通过；② 禁止实现周期表未登记的功能，超范围先补周期；③ 同一问题连续修复 2 次仍未通过，停止并重新规划，不做第三次试错。测试先行；红阶段前不写生产代码。

#### T0 最小任务集（本次）

**任务 A-1：目标策略与 24 目标 canonical catalog**
- 红阶段：新增 `AiGenerationTargetPolicyTest`：`isTarget_modeWIKI_DSH_24TargetsTrue`、`isTarget_fiveDirectFalse`、`isTarget_sevenVariantsFalse`、`isTarget_nonTargetAutoFalse`、`catalog_matchesCanonical24`、`catalog_has21McpTargets`。
- 绿阶段：实现目标策略与 canonical catalog 读取/校验；24 目标来自 T0，5 个直连/7 个变体不进入目标；缺少映射不得进入 DSH。
- 重构阶段：把目标判定抽为单一纯函数/组件，供 `PromptExecutionController`、`PromptSubmissionService`、旧 `PromptService` 和 MCP 共用。

**任务 A-2：主自动调度目标路由**
- 红阶段：新增 `PromptExecutionControllerTargetRoutingTest`：`executePendingPrompts_modeWIKI_DSH_target_usesDsh`、`executePendingPrompts_nonTarget_usesDefault`、`executePendingPrompts_targetMissingMapping_failsNoFallback`、`executePendingPrompts_direct5AndVariants7_useDefault`。
- 绿阶段：`PromptExecutionController` 只在目标集合上走 DSH；非目标走现有默认路径；目标失败明确失败。
- 重构阶段：移除“全局 wikiMode 即全部 DSH”的旧分支；保留默认路径代码可测。

**任务 A-3：提交服务与旧入口目标范围**
- 红阶段：新增 `PromptSubmissionServiceTargetScopeTest`：`submitPendingPrompts_modeWIKI_DSH_targetSkips`、`submitPendingPrompts_nonTargetSubmitsDefault`、`submitPrompt_modeWIKI_DSH_targetDoesNotBypass`、`legacyPromptService_targetUsesDsh`、`legacyPromptService_nonTargetUsesDefault`。
- 绿阶段：定时提交只跳过目标；非目标仍走默认；旧 `PromptService` 按目标/非目标判定；立即提交路径不得让目标绕过 DSH。
- 重构阶段：把“是否目标”的决策统一到目标策略，不重复散落在多处判断。

**任务 A-4：21 个 MCP 目标入口**
- 红阶段：新增 `RecordGenerateToolTargetRoutingTest`、`DiagnosisAnalysisToolTargetRoutingTest`：`generate_target20_usesTargetRoute`、`generate_nonTarget_usesDefault`、`generate_targetNotMarkedDefaultSubmitted`、`analyze_targetDiagnosis_usesTargetRoute`、`analyze_nonTargetReviewUsesDefault`。
- 绿阶段：20 个 `medai_record_generate` 目标与 `诊断分析` 的 `medai_diagnosis_analyze` 不绕过目标路由；非目标保留默认；5 个直连/7 个变体不进入目标。
- 重构阶段：把 MCP 即时提交与主调度/提交服务的目标判定统一；记录与诊断工具复用同一路由策略。

**任务 B-1：桥接 24 目标映射与 canonical 一致性**
- 红阶段：扩展 `scripts/dsh-sag-bridge/test/prompt-builder.test.mjs`/新增 `catalog.test.mjs`：`resolveTask_supports24Targets`、`resolveTask_rejectsDirect5AndVariants7`、`resolveTask_targetDiagnosisUsesHabitsOnly`、`resolveTask_targetTreatmentUsesGuidelinesOnly`、`resolveTask_targetRecordUsesPatientOnly`、`catalog_matchesJavaCatalog`。
- 绿阶段：桥接按 24 目标 + 21 MCP 目标映射；诊断/诊疗/病历的 SAG 库范围保持；未知目标拒绝。
- 重构阶段：将映射表抽为单一 canonical 目录读取/校验，消除 Java 与 JS 双份硬编码。

**任务 B-2：I1 上下文与审计**
- 红阶段：新增 `DshSagBridgeClientI1Test` 与桥接 Node 测试：`generate_i1Voice_sendsVoiceOnly`、`generate_i1Consultation_sendsPurposeOnly`、`generate_i1Mdt_sendsDiscussionOnly`、`generate_i1Communication_sendsCommunicationOnly`、`generate_i0_neverSendsObjectiveContent`、`generate_missingContext_failsExplicitly`、`audit_requiresPatientSearch`。
- 绿阶段：扩展请求 DTO/桥接请求与提示构造，按夹具 key 传最小上下文；仍执行患者 SAG 检索；审计保留；缺上下文明确失败。
- 重构阶段：把 I1 字段、来源、脱敏、长度和版本元数据做成显式契约，避免 `objectiveContent` 全量注入。

**任务 C-1：帮助/API 说明语义**
- 红阶段：新增前端 `test/software-help/ai-generation-mode.test.mjs`（命令 `npm run test:software-help`）：`help_targetScope_is24`、`help_excludesDirect5AndVariants7`、`help_otherAutoDefaults`、`help_noOldAllFailMessage`。
- 绿阶段：更新设置帮助/API 说明，写清 24 目标、21 MCP、5 直连不纳入、7 变体暂缓、其他自动默认。
- 重构阶段：把目标数量/排除列表作为单一来源注入文案，避免与目标策略漂移。

**任务 C-2：测试服验收与回滚**
- 红阶段：按测试服验收脚本/证据先记录当前失败：目标 24 未全走 DSH；MCP 目标绕过；5 直连/7 变体或非目标自动可能误纳入。
- 绿阶段：部署验证版，逐项跑 24 目标 ×2 病例、核心 30、21 MCP、5 直连/7 变体/审查类默认、失败语义、回滚。
- 测试服运行时前置：执行服务器已禁用 `prompt.submission.enabled`（避免竞争），主服务器提交服务仅跳过目标；该项作为测试服验收与回滚前置。
- 重构阶段：把验收命令/夹具/结果模板固定，保证可重复；清除临时映射、日志中的 PII/Key。
- 验收命令/数据：使用测试服现有 5 例 + E1/E2；夹具使用 [T0 输入夹具 JSON](<doc/整体方案/测试服务器三类任务wiki+DSH-T0输入夹具-20261219.json>)；病例标签映射使用测试服 `supplement-cases.json`。

### 3.2 红-绿-重构周期表

| 周期 | 红（失败测试） | 绿（最小实现） | 重构 | 预估耗时（分钟） | 状态 |
|---|---|---|---|---|---|
| 1 | A-1 目标策略/24 目录/21 MCP 测试 | 目标策略与 canonical 目标目录 | 统一目标判定纯函数 | 20（红5/绿10/重构5） | 实现+单测 |
| 2 | A-2 主调度目标/非目标路由测试 | 目标 DSH、非目标默认、目标失败 | 移除全局 wikiMode 旧分支 | 30（红10/绿15/重构5） | 实现+主链路证据 |
| 3 | A-3 提交服务/立即提交/旧入口测试 | 仅目标跳过定时，非目标默认，立即提交不绕过 | 复用目标策略 | 30（红10/绿15/重构5） | 实现+单测 |
| 4 | A-4 20 记录 + 1 诊断 MCP 路由测试 | MCP 目标路由，非目标默认 | MCP 与主调度共用判定 | 30（红10/绿15/重构5） | 完成（21/21 测试服） |
| 5 | B-1 24 映射/21 MCP/拒绝 5+7 测试 | 桥接 24 目标映射 | 抽取 canonical 目录 | 30（红10/绿15/重构5） | 实现+单测 |
| 6 | B-2 I1 夹具/审计/无全量注入测试 | 请求上下文与患者检索保留 | I1 契约化 | 30（红10/绿15/重构5） | 实现+单测 |
| 7 | C-1 帮助/API 语义测试 | 更新帮助与说明 | 文案读取目录 | 15（红5/绿5/重构5） | 实现+单测 |
| 8 | C-2 测试服 24 目标/核心 30/21 MCP/回滚 | 部署验证与证据 | 固化验收脚本与数据 | 60（红10/绿40/重构10） | 完成（48/48、30/30、21/21、12/12+审查默认、回滚/失败/PII） |

> 周期 1–8 纯开发约 4–5 小时；加上测试服 24 目标 ×2 病例、核心 30 任务、21 MCP 调用与 DSH 队列等待，整体约 2 个半天（12–16 小时）。单周期明显超过 30 分钟时应评估拆分，不为凑时长拆碎完整任务。

### 3.3 T1–N 扩展任务集（未经确认不得纳入）

| 扩展项 | 不纳入理由 |
|---|---|
| 5 个直连模板的专用入口改造 | 用户已确认本轮不纳入；专用入口继续默认 |
| 7 个分析变体 | 用户已确认暂缓；其中诊断/诊疗变体需另补入口与验收 |
| 真实术前访视/MDT/转科/沟通/原始语音数据 | 当前使用合成夹具；后续有真实脱敏数据时替换 |
| 24 目标 ×5 例全量 | 成本高；本轮最小验收为每目标 2 例 + 核心 30 |
| 生产部署、本地 Qwen/Strata、逐模板开关 | 不在本轮测试服范围 |

## 4. 测试策略

### 4.1 测试金字塔配置

- **单元测试（70%）**：Java 21 + JUnit 5 + Mockito；Bridge 使用 Node 24 内置 `node:test` + `node:assert/strict`。覆盖目标判定、路由归属、MCP 即时提交、canonical 目录、I1 上下文、失败语义。
- **集成测试（20%）**：Spring Boot 测试/Mockito 边界验证 `PromptExecutionController`、`PromptSubmissionService`、`RecordGenerateTool`、`DiagnosisAnalysisTool` 与桥接客户端；数据层测试优先使用 H2 `datajpa-test` 或 mock repository，不依赖生产 Oracle。
- **E2E 验收（10%）**：测试服真实模式/桥接/DSH 调用；24 目标 ×2 用例、核心 30、21 MCP、5 直连/7 变体/审查类默认、回滚。前端帮助文案通过 Node 静态测试；如改动页面/帮助渲染，再使用现有 Cypress。

### 4.2 测试环境配置（实测）

- **后端实测栈**：Maven 3.9.x、Java 21、Spring Boot 3.5.8；Surefire 3.2.5、Failsafe 3.2.5、JaCoCo 0.8.12。`src/test/java` 当前 **564 个 `*Test.java`、6 个 `*IT.java`**。
- **后端命令**（从 `med_ai_assistant_1.0_bs_backend/`）：

```bash
mvn test -Dtest=AiGenerationTargetPolicyTest
mvn test -Dtest=PromptExecutionControllerTargetRoutingTest,PromptSubmissionServiceTargetScopeTest
mvn test -Dtest=RecordGenerateToolTargetRoutingTest,DiagnosisAnalysisToolTargetRoutingTest
```

  项目规则禁止运行 `mvn test` 全量（`.qoder/rules/06-testing.md`）；必须使用 `mvn test -Dtest=...` 定向执行，并核对输出 `Tests run: N`。

- **集成承接**：Surefire 排除 `**/*IT.java`/`**/*ITCase.java`；Failsafe 承接它们。T0 不新增 `*IT`；如确需新增，必须用 `mvn verify` 并确认 Failsafe 实际执行。
- **Mock 约定**：使用 `@MockitoBean`，不使用 `@MockBean`；测试命名 `{方法}_{场景}_{期望}`，并配 `@DisplayName`。
- **Bridge 实测栈**：Node 24 `node:test`；现有测试 `scripts/dsh-sag-bridge/test/prompt-builder.test.mjs`，命令：

```bash
node --test scripts/dsh-sag-bridge/test/prompt-builder.test.mjs
```

  新增桥接测试放 `scripts/dsh-sag-bridge/test/*.test.mjs`；失败必须核对 pass/fail 计数。

- **前端实测栈**：Node 24 内置 `node:test`；**没有 Vitest/Jest 依赖**，不要新增未实测框架。现有脚本包含 `npm run test:software-help`、`npm run test:ai`、`npm run test:dsh`、`npm run test:e2e`（Cypress）。T0 帮助语义用 `npm run test:software-help`；页面级回归按现有 Cypress 执行，不默认新增 Vue 单测。
- **CI 现状**：主项目未发现运行本仓库测试的测试流水线；`.github/workflows/medcomm-core-ci.yml` 只覆盖医患沟通模块。**CI 测试门禁：待建设（现状：无）**。T0 不把新增 CI 作为完成条件。
- **测试数据**：C1–C6、E1/E2、9 个合成夹具；不使用患者姓名/证件号/联系方式/患者根路径；E1/E2 映射仅在测试服 `supplement-cases.json`，文档和日志只出现病例标签。测试服模式验证前保持 `DEFAULT`。

### 4.3 测试栈实测核对与假绿排查

| 核对项 | 实测位置 | 结论 |
|---|---|---|
| 单元测试框架/命令 | `pom.xml` surefire 3.2.5；`.qoder/rules/06-testing.md` | JUnit 5 + Mockito；`mvn test -Dtest=XxxTest`；禁止全量 |
| 集成测试承接 | `pom.xml` failsafe 3.2.5 | Failsafe 承接 `*IT.java`/`*ITCase.java`；T0 不新增 IT |
| E2E 载体 | 前端 `package.json` Cypress；测试服 DSH 验收脚本 | Cypress 存在；本 T0 以测试服 API/DSH 验收为主 |
| 覆盖率/门禁 | `pom.xml` JaCoCo 0.8.12 | `prepare-agent` + `report`，无 `check`；只能写观测 |
| 前端测试框架 | `package.json` 无 Vitest/Jest；有 `node --test` 与 Cypress | 不新增 Vitest；帮助语义用 Node 测试，页面用 Cypress |
| Bridge 测试 | `scripts/dsh-sag-bridge/test/prompt-builder.test.mjs` | Node `node:test`；命令已实测 |
| 测试 CI | `.github/workflows/` | 主项目无测试流水线；测试 CI 待建设 |
| 测试文件/glob | Surefire 默认 `*Test.java`；Bridge `*.test.mjs`；前端 `test/**/*.test.mjs` | 新测试必须落在对应 glob；不写不被扫描的文件名 |
| Mockito 约定 | `.qoder/rules/06-testing.md` | 使用 `@MockitoBean`，不用 `@MockBean` |

**假绿排查**：

- 定向测试必须看到 `Tests run: N`（N>0）或 Node 的 pass/fail 计数；只有 `BUILD SUCCESS` 不算通过。
- 新增 Java 测试必须命名 `*Test.java`；若写 `*IT.java` 必须确认 Failsafe 实际执行，T0 不新增。
- 新 Bridge 测试必须放 `scripts/dsh-sag-bridge/test/*.test.mjs`；帮助测试必须在 `test/software-help/*.test.mjs` 且由 `npm run test:software-help` 执行。
- 不使用修改/删除测试、硬编码期望值、跳过测试来绕过失败；同一问题连续修复 2 次仍失败就停下重新规划。
- 测试服验收必须核对 `LlmRoute`、目标/非目标路由、SAG 审计、PII 扫描；不能只看界面提示。

## 5. 质量保障体系

### 5.1 代码质量门禁

| 质量指标 | 目标值 | 检查工具 | 执行机制现状（实测） | 执行时机 |
|---|---|---|---|---|
| 单元测试覆盖率 | 新增 T0 核心逻辑目标 ≥80%；不设全库覆盖率门禁 | JaCoCo 0.8.12 | `prepare-agent`+`report`，无 `check`；只能观测 | 周期结束查看报告 |
| 圈复杂度 | ≤15（目标） | 未发现 SonarQube/PMD 强制配置 | 目标（待接入）；当前无本地强制门禁 | 未执行 |
| 测试通过率 | 100% | Surefire / Node test | 本地定向命令；主项目无测试 CI | 每个周期/提交 |
| 代码规范 | 0 阻塞问题；遵循项目现有风格 | 未发现后端 Checkstyle 强制配置 | 人工评审；不声称已有自动门禁 | 每周期评审 |
| 重复代码率 | 新增代码尽量 <3%（目标） | 未发现 SonarQube/PMD 强制配置 | 目标（待接入）；当前无自动门禁 | 未执行 |

> JaCoCo 只有观测，没有 `check`；主后端无测试 CI；覆盖率不能写成“已启用门禁”。

### 5.2 验收测试驱动开发（ATDD）

```gherkin
Feature: 目标范围路由
  As a 测试服医生/运维
  I want 24 个目标走 SAG-Wiki + DSH，其他自动模板保持默认
  So that 只切换经确认的范围

  Scenario: 目标模板走 DSH
    Given 模式为 WIKI_DSH 且目标为 24 个之一
    When 自动调度或 MCP 提交该模板
    Then 结果路由为 sag-wiki/dsh

  Scenario: 5 个直连模板和 7 个变体保持默认
    Given 模式为 WIKI_DSH
    When 运行 5 个直连模板或 7 个分析变体
    Then 仍走默认模型

  Scenario: 目标失败明确
    Given 目标是 24 个之一但缺映射/缺 I1 输入
    When 执行
    Then Prompt 明确失败且不产生默认模型结果
```

```gherkin
Feature: MCP 即时提交不绕过
  As a DSH/自动化使用方
  I want medai_record_generate 和 medai_diagnosis_analyze 遵守目标/非目标路由
  So that MCP 不会绕过 WIKI_DSH

  Scenario: 记录 MCP 目标
    Given 目标是 20 个记录/诊疗计划模板之一
    When 调用 medai_record_generate
    Then 该 Prompt 最终走 DSH 目标路由

  Scenario: 诊断 MCP 目标
    Given 患者需要诊断分析
    When 调用 medai_diagnosis_analyze
    Then 该 Prompt 最终走 DSH 目标路由

  Scenario: 非目标 MCP
    Given 模板为非目标
    When 调用 MCP
    Then 保留默认路径
```

```gherkin
Feature: I1 输入最小化与审计
  As a 临床/质控使用方
  I want I1 模板接收最小、可追溯上下文
  So that 生成有足够信息且不泄露患者标识

  Scenario: 病史语音校正
    Given 使用 FX-VOICE-HISTORY 夹具
    When 构造病史语音校正请求
    Then 只传原始语音文本
    And 仍执行患者 SAG 检索
    And 输出不含患者 ID/患者根路径

  Scenario: 缺失夹具
    Given I1 目标的夹具缺失
    When 执行
    Then 明确失败，不静默回退默认
```

## 6. 风险管理

### 6.1 风险识别与缓解

- **技术风险**：MCP 即时提交路径与定时提交不同，可能绕过 `WIKI_DSH`；目标 24/21 MCP 与 5 直连/7 变体易混淆；I1 夹具可能只覆盖合成数据。
- **需求变更风险**：5 个直连模板、7 个分析变体的排除范围若变化，必须重新确认并更新目标目录与帮助文案。
- **集成风险**：测试服自动调度/桥接/DSH 队列状态、模式开关、MCP 网关、SAG 审计；生产不可改。
- **测试风险**：主项目无测试 CI、无覆盖率门禁；24 目标 ×2 病例和核心 30 任务的执行失败可能来自夹具而非路由，必须分开定位。

| 风险类型 | 影响程度 | 发生概率 | 缓解措施 |
|---|---|---|---|
| 技术风险：MCP 目标绕过 DSH | 高 | 中 | A-4 先写失败测试；20 记录 + 1 诊断入口纳入；非目标保留默认；测试服验证 |
| 技术风险：目标/非目标范围漂移 | 高 | 中 | 24 目标 canonical catalog + 5 直连/7 变体排除测试；Java/Bridge 双向校验 |
| 需求风险：直连/变体范围被误解为“全部病历” | 高 | 中 | 帮助/API 文案写明 24 目标与排除项；验收逐项断言 |
| 数据风险：合成夹具不代表真实内容 | 中 | 高 | 标记 synthetic；真实脱敏数据到位后替换；不把夹具当患者数据 |
| 集成风险：DSH 队列/模式切换影响非目标 | 高 | 中 | 先 DEFAULT 验证、再切 WIKI_DSH；非目标回归与回滚；观察日志 |
| 测试风险：测试未真正执行 | 中 | 高 | 核对 Tests run/Node pass 计数；不新增无 Failsafe 的 IT；禁止全量 mvn test |
| 数据风险：PII/路径泄漏 | 高 | 低 | SAG 审计、输出扫描、日志脱敏；夹具不含真实 PII |

## 7. 交付与验收

### 7.1 迭代交付计划

| 时间点 | 交付物 | 验收标准 | 负责人 |
|---|---|---|---|
| 第 1 个半天 09:00–12:00 | 目标策略/24 目录 + 主调度/提交服务目标路由 + 单测 | 周期 1–3 绿；目标/非目标/失败语义路由断言通过 | AI 编码执行者 + 复核人 |
| 第 1 个半天 13:00–17:00 | MCP 21 入口路由 + 桥接 24 映射/I1 夹具 + 单测 | 周期 4–6 绿；MCP 不绕过；I1 审计/失败语义通过 | AI 编码执行者 + 复核人 |
| 第 2 个半天 09:00–12:00 | 帮助/API 文案 + 测试服验收 + 回滚 | 周期 7–8 绿；24 目标 ×2、核心 30、21 MCP、5/7 默认、回滚 | AI 编码执行者 + 测试服复核 |
| 第 2 个半天 13:00–17:00 | 证据整理、问题修复、验收报告 | 所有 T0 验收项通过；无 PII；测试服保持 WIKI_DSH | AI 编码执行者 + 验收负责人 |

> T0 只做本指南 §3.1 的最小任务；T1–N 扩展不顺手实现。

### 7.2 验收检查清单

- **功能验收**：
  - 24 目标经通用树/定时/21 MCP 路由到 DSH，结果 `LlmRoute=sag-wiki/dsh`；
  - 5 个直连模板、7 个分析变体、`诊断审查`/`病历审查-*`/`资料收集建议` 仍默认；
  - 目标缺映射/缺 I1 输入/桥接失败明确失败，不回落默认；
  - 24 目标各至少 2 条可用病例，核心 30/30；21 MCP 目标/非目标路由通过。
- **测试验收**：
  - 周期 1–8 的失败测试先红后绿；新增测试通过；输出有 `Tests run`/Node pass 计数；未改/删测试。
  - 后端用 `mvn test -Dtest=...` 定向执行，不运行全量；Bridge/帮助使用明确命令；无不被扫描的 `*IT`。
  - 新增核心逻辑覆盖率目标 ≥80%（报告观测，不设全库门禁）。
- **代码质量**：
  - 5 个直连/7 个变体不被误纳入；MCP 不绕过；患者 SAG 检索/审计保留；I1 不注入旧 `objectiveContent` 全量；无患者 PII/Key 日志。
  - 自动调度/桥接/DSH 健康；验证后按用户确认保持 `WIKI_DSH`。
- **文档验收**：
  - 方案/T0/病例输入补充/夹具/本指南与实际一致；测试结果与证据可复现；未完成项更新到记忆库/扩展候选。

## 附：T0 明确不做与开工确认

- 不做：5 个直连模板专用入口改造；7 个分析变体；真实数据替换合成夹具；24 目标 ×5 全量；生产部署；本地 Qwen/Strata；逐模板开关。
- 开工确认：本次按 **T0 最小任务集** 做，范围为 24 目标 + 21 MCP + 5 直连/7 变体保持默认 + E1/E2/夹具；验收为 §7.2。若会中新增上述扩展，先补周期/确认，不直接实现。
