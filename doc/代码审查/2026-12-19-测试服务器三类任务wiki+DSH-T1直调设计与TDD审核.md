# 2026-12-19-测试服务器三类任务wiki+DSH-T1直调设计与TDD审核

> 决策更新（2026-12-19）：用户已确认三项——①复用 `PROMPTRESULT` 并新增来源字段、允许 `PromptId` 为空；②直调仍传版本化模板正文；③`WIKI_DSH` 下所有 AI 审查入口都禁用、`DEFAULT` 保留全部审查。设计/TDD 已升 v0.2。以下保留审查时点的分析与风险，不再把这三项列为待确认；开工前仍需实查 Oracle 约束并完成迁移前置。

## 审查结论（grill-with-docs，开工前设计审核）

- **审查对象**：[T1 直调设计 v0.1→v0.2](<doc/整体方案/测试服务器三类任务wiki+DSH-T1直调设计-20261219.md>)、[T1 TDD 实施指南 v0.1→v0.2](<doc/TDD实施指南-测试服务器三类任务wiki+DSH-T1直调-20261219.md>)
- **对照基线**：T0 方案/TDD/实施记录；当前后端/前端代码；当前测试服 `WIKI_DSH` 运行事实。
- **性质**：**设计/TDD 开工前审核**，不是 T1 实现验收。T1 目标行为尚未实现，设计中的目标项按“📝 计划”记录，不误记为现状代码漂移。
- **结论**：范围口径（`WIKI_DSH` 24 目标直调、不创建 Prompt、`WIKI_DSH` 所有 AI 审查入口禁用；`DEFAULT` 保留原流程）已明确，目标架构与现有 DSH 桥接能力可衔接。**但 T1 已从“路由改造”升级为结果域/任务域/前端结果适配的重构**：最大的风险是 `PromptResult` 与 `Prompt` 的耦合，而不是 DSH 调用本身。结果载体、模板正文契约、审查入口三项已由用户确认；开工前剩余门槛是 Oracle 约束实查与迁移前置。

### 主张核对

| # | 文档主张 | 文档出处 | 当前代码/运行位置 | 状态 | 差异/结论 |
|---|---|---|---|---|---|
| 1 | 当前 24 目标仍是 Prompt 驱动，DSH 分支在 Prompt 自动调度内执行 | 设计 §2.1 | `DshSagPromptAutoExecutionService`、`PromptExecutionController`、`PromptSubmissionService` | ✅ | 现状一致；T1 要替换的是这条链 |
| 2 | 当前桥接只接收患者 ID、模板名、模板正文、taskKind/docSlug、I1 taskContext，不接完整患者资料 | 设计 §2.1 | `DshSagGenerationRequest`、`DshSagBridgeClient` | ✅ | 一致；直调可复用此契约 |
| 3 | 当前桥接要求模板正文 | 设计 §3.5 | `DshSagBridgeClient` 对空模板正文抛错；`DshSagGenerationRequest.templateContent` | ✅ | “不生成 Prompt 任务”不等于“DSH 不需要任务契约”，需明确 |
| 4 | 24 目标目录存在；5 直连/7 变体不在目录 | 设计 §1.1、TDD §1 | `DshSagTemplateCatalog` 24 条；T0 路由测试 | ✅ | 基线一致 |
| 5 | T0 已有 21 个 MCP 目标入口（20 记录 + 1 诊断） | 设计 §1.2、TDD §2.2 | T0 路由实现/验收；MCP 工具与 T0 记录 | ✅ | 沿用 T0 口径 |
| 6 | 当前 `PromptResult` 患者/模板查询依赖 `JOIN Prompt` | 设计 §2.2 | `PromptResultRepository.findPromptSimpleDetailsByPatientId`、`findLatestByPatientIdAndPromptName` 等 | ✅ | 结果载体决策的核心约束 |
| 7 | `TreatmentPlanItem.PROMPT_RESULT_ID` 指向 PromptResult | 设计 §2.2、§3.3 | `TreatmentPlanItem`、`TreatmentPlanTable` | ✅ | 支持已确认复用 PromptResult 作为结果表 |
| 8 | `AIResults` 依赖非空 `promptId` 取 Prompt 元数据 | 设计 §2.2、§3.4 | `AIResults` 的 `promptId`、`getPromptById`、`saveAIResult` 调用 | ✅ | 直调结果必须有来源/元数据适配，不能只改后端 |
| 9 | `PromptList` 合并“已完成 PromptResult + 待处理 Prompt” | 设计 §2.2、§3.4 | `PromptResultController.getPatientPromptDetails`、`PromptList` | ✅ | 直调待处理任务还需进入列表 |
| 10 | 当前诊断/病历结果完成会发布 AI 审查事件 | 设计 §2.2、§3.6 | `PromptPollingService` 发布 `DiagnosisResultReadyEvent`/`RecordGeneratedEvent` | ✅ | 直调保存不能复用会发布审查事件的保存路径 |
| 11 | 当前 `AIDiagnosisAnalysisTab` 会加载 Gate 2 审查 | 设计 §2.2、§3.4 | `AIDiagnosisAnalysisTab.runQualityGates`、`fetchQualityGateData` | ✅ | 直调诊断需来源感知，跳过诊断审查 |
| 12 | 当前 `TemplateCompletionAdapter`/`RecordFactQuery` 通过 Prompt 判断流程完成/诊断已提交 | 设计新增 §2.2 | `TemplateCompletionAdapter.isTemplateCompleted` 使用 `PromptRepository`；`RecordFactQuery.hasDiagnosisAnalysisPrompt` 使用 Prompt | ✅ | 直调任务/结果必须接入流程状态 |
| 13 | 病历摘要/患者数据/资料收集建议/入院记录解析等读取器通过 PromptResult 查询 | 设计新增 §2.2 | `PromptResultRepository.findMedicalSummaryByPatientId`、`findPatientIdsWithDiagnosisAnalysisToday`；`MedicalRecordController`、`PatientDataController`、`DataCollectionAdviceService`、`PatientDataCompositionService`、`AdmissionRecordResolver` | ✅ | 结果载体改动必须同步覆盖；TDD 已加 A-4 |
| 14 | 当前测试栈为 566 个 `*Test.java`、6 个 `*IT.java`，无 Vitest；前端用 Node test/Cypress | TDD §4.2 | `src/test/java` 实测 566/6；`package.json` 脚本；无 Vitest/Jest | ✅ | 指南测试命令与仓库一致 |
| 15 | 复用 PromptResult，新增来源字段、允许 PromptId 为空 | 设计 §3.3、TDD §1 | 当前 `PromptResult` 无来源字段，且 `PromptResultRepository` 多处 inner join Prompt | 📝 | **已由用户确认**；仍需迁移/UI实现 |
| 16 | `WIKI_DSH` 下 DSH 直调结果及所有 AI 审查入口禁用；`DEFAULT` 审查保持不变 | 设计 §1.1/§3.6 | 当前默认审查逻辑存在；直调尚无 | 📝 | 目标；需按模式策略实现并双验 DEFAULT |
| 17 | 直调仍需 SAG 审计且不传完整患者资料 | 设计 §3.5 | T0 桥接/SAG 审计能力；当前请求契约 | 📝 | 目标；直调服务需复用而非绕过 |
| 18 | `WIKI_DSH` 下所有 AI 审查入口都禁用（含手动）；真实实现仍待编码 | 设计 §3.6、§6；TDD §1「T1 范围内与范围外」 | 当前审查模板/工具仍存在 | 📝 | 已由用户确认；需按模式统一禁用，DEFAULT 保留 |
| 19 | PromptId 可为空需依赖数据库迁移 | 设计 §3.3、§4.1；TDD A-1 | 当前实体无来源字段；数据库约束未在本审核中实测 | ⚠️ | 开工前须查 Oracle 约束并写迁移/回滚验证 |
| 20 | 直调任务独立 worker 并发上限按桥接能力设置 | 设计 §3.8、TDD A-2 | T0 曾观测桥接并发 2 与批量超时；当前无直调 worker | 📝 | 目标；实施时以配置/限流测试验证 |

> 计数：现状/设计可核对项中 **✅ 14 条**、**📝 5 条计划**、**⚠️ 1 条待确认**；**❌ 0 条**现状错误。T1 目标行为尚未实现，不作为实现失败计。

### 高优先级问题（按风险排序）

1. **结果载体已确认复用 PromptResult，但 T1 仍比最初口头方案更重**
   - 用户已确认复用 `PROMPTRESULT` 并解除 Prompt 绑定；此前候选的独立结果表不再采用。代码事实是：`TreatmentPlanItem.PROMPT_RESULT_ID`、AI 结果页面、诊断页、诊疗计划项都围绕 `PromptResult.ResultId`，独立表会引入双结果 ID/双 UI 体系。
   - **建议**：按已确认方案实施，但必须先完成 A-1 的 Oracle 约束实查和结果读取器回归；如迁移要求改变模型，先停下重规划。

2. **`PromptResult` 的 Prompt 关联是 T1 最大回归面**
   - 当前结果查询大量 `JOIN Prompt`；直调结果没有 Prompt 行。除结果列表外，病历摘要、患者数据、资料收集建议、入院记录解析、流程完成判定、定时患者清单都可能漏读；TDD 已新增 A-4，但需按清单实现，不能只改 `AIResults`。
   - **建议**：优先建立统一的“按患者+模板取最新结果/任务是否完成”入口，再迁读取器；保留旧 Prompt 结果兜底和回归测试。

3. **直调结果保存不能复用现有 DSH 保存入口**
   - `DshSagPromptAutoExecutionService` 当前经 `PromptPollingService.saveDshGeneratedResult` → `updatePromptStatusWithResult` 保存，该路径会发布诊断/病历审查事件。直调若复用会违背“DSH 结果不审查”。
   - **建议**：新增直调专用结果保存路径/服务，明确不发布审查事件；A-3 测 `default` 事件仍发布、`direct` 不发布。

4. **前端结果层仍强依赖 PromptId/审查状态**
   - `AIResults` 需要 `promptId` 取 Prompt 详情、`saveAIResult` 也依赖 promptId；`PromptList` 的“待处理”来自 Prompt 表；`AIDiagnosisAnalysisTab` 默认进入 Gate 2。只改结果表无法让直调结果正常展示/编辑。
   - **建议**：C-1/C-2 按模式/来源改造，并增加待处理直调任务展示；`WIKI_DSH` 不显示审查，`DEFAULT` 模式结果仍显示。

5. **“不要生成 prompt”语义与 DSH 输出契约已分开确认**
   - 桥接当前强制要求 `templateContent`，DSH 也依赖模板正文产生可解析的诊断/病历结构。用户已确认直调仍传版本化模板正文/输出契约，但不创建 Prompt 任务。
   - **建议**：按已确认契约读取/记录模板版本；前端解析、诊断采纳、审查对账的回归按 A-2/A-3 验证；不要把“不建 Prompt 任务”实现成不传模板正文。

6. **审查范围已确认，实现时需按模式统一**
   - 用户已确认 `WIKI_DSH` 下所有 AI 审查入口都禁用、`DEFAULT` 保留全部审查；当前独立审查模板/工具仍存在，需要做运行时屏蔽。
   - **建议**：`WIKI_DSH` 不自动创建、不提供手动入口、不显示审查、MCP 审查工具返回不可用；`DEFAULT` 保留；历史审查只读。TDD A-3/B-1/B-3/C-2 已有对应测试。

7. **PromptId 可空与旧数据迁移需要数据库实查**
   - 设计假定可迁移为允许空 PromptId；当前数据库约束未在本审核中实测。若 `PromptId` 非空，迁移会阻塞 T1 的“无 Prompt 结果”方案。
   - **建议**：实施前先查测试服 Oracle 表结构/约束，制定“加列→回填→允许空→代码切换→验证”的迁移顺序和回滚验证。

### 已验证的正面事实

- 24 目标已集中到 `DshSagTemplateCatalog`，5 个直连/7 个变体不在目录；T0 已有 24/21 MCP 路由和验收基线，可复用目标判定。
- 桥接请求已经做到“DSH 自助检索 SAG、I1 只传最小上下文、不传完整 `objectiveContent`”，直调不需要重新设计患者资料传输。
- 当前 `TreatmentPlanItem` 的关联 ID 和 `PromptResult` 同源，这支持“复用 PromptResult 作为结果表”的务实选择；TDD 也已把诊疗计划兼容纳入验收。
- 诊断/病历结果的审查事件集中在 `PromptPollingService`，可以通过直调专用保存路径隔离，而不必删除默认审查代码。
- 现有测试栈、命令、前端测试脚本与 TDD §4.2 一致；本次审核未发现文档写错测试框架/命令的事实。

### 本审核后的文档处理与剩余前置

1. **已确认**：结果载体复用 PromptResult、新增来源字段、允许 PromptId 为空；独立结果表不采用。设计 §6 已改为已确认决策。
2. **已补**：TDD A-1 增加 Oracle `PROMPTRESULT.PromptId` 约束实查前置步骤（设计 §4.1 已有风险提示）。
3. **已补**：A-4 结果派生读取器兼容任务，覆盖病历摘要、患者数据、资料收集建议、入院记录解析、流程完成/诊断已提交判断、定时患者清单（T1 设计 §2.2/§5 与 TDD A-4）。
4. **已补**：TDD 1-2 增加派生读取器验收；TDD A-4 明确查询入口收敛。
5. **已确认**：`WIKI_DSH` 下所有 AI 审查入口都禁用（含手动）；`DEFAULT` 保留全部审查。TDD A-3/B-1/B-3/C-2 已补对应测试。

## 自验证步骤（T1 实现后）

- 查 Oracle `PROMPTRESULT` 列/约束，确认 `PromptId` 可为空与新增字段迁移已执行；旧 PromptResult 查询仍可读。
- `WIKI_DSH` 下逐类触发诊断、病历、诊疗计划：新增直调任务、无新增 Prompt、无审查 Prompt；结果为 SUCCESS 且 `LlmRoute=sag-wiki/dsh`。
- 源码/数据库核对：`TreatmentPlanItem` 可关联直调结果 ID；`AIResults`/`PromptList`/`AIDiagnosisAnalysisTab` 不因 `PromptId` 为空报错。
- 对 `DEFAULT` 重复同一入口：Prompt、PromptResult、诊断审查/病历审查均恢复原行为。
- `WIKI_DSH` 下手动审查模板、MCP 审查工具均不可用/被拒绝；`DEFAULT` 下恢复可用。
- 读取器回归：病历摘要、患者数据、资料收集建议、入院记录解析、流程状态、定时患者清单均能识别直调结果。
- 直调 worker 并发压测：按桥接并发上限触发，无超时风暴、无重复任务、无默认回退。
- PII 检查：请求/结果/日志无患者 ID、患者根路径、内部路径；SAG 审计通过。
