# TDD 实施记录：DSH 平台分册 02 Prompt、证据包与模板

- 日期：2026-12-21
- 对应 TDD：[TDD实施指南-DSH平台分册02-Prompt证据包与模板-20261221.md](<TDD实施指南-DSH平台分册02-Prompt证据包与模板-20261221.md>)
- 对应方案：[02-Prompt证据包与模板-20261221.md](<../02-Prompt证据包与模板-20261221.md>)
- 实施位置：`med_ai_assistant_1.0_bs_backend/`、`scripts/dsh-sag-bridge/`、`scripts/dsh-evidence-service/`
- 后端提交：`a2392032`（主实现；提交前 `mvn compile` 门禁通过）
- 范围确认：2026-12-21 用户选择「全量 T0 + T1–N」；证据包归属由实施方按最佳路径决定。
- 测试服部署（2026-12-22）：task 266/267/268 经 DSH worker 完成，EvidencePack 与独立 AuditJson 已落 Oracle；23 模板逐条结果见 [部署验收记录](<../../DSH平台测试服部署验收记录-20261222.md>)。

## 一、实施结论

**已落地**：

1. **T0-1 不可变证据包**：Java `EvidencePack` / `EvidenceItem` / `EvidencePackBuilder` / `EvidencePackService`；完整结果值、来源、事件/可用时间、覆盖清单、版本/哈希；按 asOf 过滤未来资料；task 字段引用的证据包在执行时按 asOf 重建并核对 hash，不一致明确失败。
2. **T0-2 Prompt 分层**：Java `PromptCompositionService` 组装业务模板/证据包引用/检索模式/历史/输出契约；Node `prompt-adapter.mjs` 注入 DSH 工具边界、技能要求和检索预算。业务层拒绝（模板/历史/上下文中的）模型 maxTokens、DSH session/会话状态和诊断审计附录。
3. **T0-3 标准四段输出**：`DiagnosisOutputParser` 解析诊断列表/数据冲突点/下一步建议/删除建议；审计附录剥离到内部审计字段；缺少审计附录不报错；直接任务路径把内部审计写入 `AI_DIRECT_TASK.AuditJson`。
4. **T0-4 24→23 迁移**：Java `DshSagTemplateCatalog`、Node `target-catalog.json`、两侧测试同步为 23 个目标；`病史语音识别校正` 在两侧均被排除；Java/Node 目录逐项一致测试通过。
5. **T0-5 关键质量护栏**：可疑胆囊结石不得写成确定诊断；左肾未显示不得直接诊断缺如；输入诊断类别不得改写；输入诊断必须保留；eGFR 与证据不一致/把 Cockcroft-Gault 写成 eGFR 时拒绝。
6. **T1 扩展回归样本集**：`diagnosis-guardrail-regression-sample.json`（8 例）覆盖胆囊结石、左肾未显示、类别改写、eGFR 不一致、正常样本、审计附录剥离、原诊断保留。
7. **T2 检索模式与迁移批次**：Java `ComplexityRetrievalModeMapper` 实现已确认映射（简单→A、一般→B、复杂→C；分类失败/非法回退 C）；A/B/C 预算在 Node `task-catalog.mjs` 与 `session-audit.mjs` 落地（含上限校验）；3 个迁移批次与校验脚本落地。
8. **T3 独立证据来源服务**：`scripts/dsh-evidence-service/` 只读 SAG 患者 KB、按 asOf 构建不可变证据包；主控新增可选 `EvidencePackHttpClient`，配置 `ai.evidence.service.url` 后优先调用独立服务，留空走主控本地构建路径。
9. **A-C 模式**：Node 提示与审计支持患者/知识检索次数上下限、folders 上限；诊断禁止指南库、诊疗禁止习惯库、病历只查患者库。

## 二、关键设计决策

### 2.1 证据包归属

- 默认：**Java 主控侧 `EvidencePackService`** 从 `PatientSagClinicalRecordLoader` 构建，作为业务层唯一证据包契约；
  诊断分析取检验/检查/诊断/病历四类，其他模板取全部患者来源记录；当前诊断从 `DiagnosisRepository` 取时点前有效记录。
- 可选：配置 `ai.evidence.service.url` 后，`EvidencePackService` 优先调用独立证据服务（`scripts/dsh-evidence-service/`）。
  独立服务直接从 SAG 患者 KB 的 Markdown 读取，适合 KB 与主控不在同一数据库/需要独立演进的场景。
- 两个来源使用同一 `EvidencePack` 契约；任务创建时可传入 `EvidencePackId/EvidencePackHash`，未传入时在执行前按任务 `AsOfTime` 构建并记录引用；执行时按任务引用重建并核对，版本/哈希不一致则失败。证据包构建不在提交事务内执行，避免远程证据服务或长事务阻塞任务提交。

### 2.2 Prompt 分层

- 业务层 `PromptComposition` 包含：patientId/templateName/templateVersion/taskKind/docSlug/inputClass/templateContent/taskContext/retrievalMode/history/evidencePackRef/outputContract。
- 不包含：模型 maxTokens、DSH session 状态、内部审计附录。
- Node `PromptAdapter` 负责：技能加载要求、工具白名单、患者根目录、SAG 检索预算、A/B/C 规则、证据包完整结果值块、任务历史块、最终 user prompt。
- 证据包 `items` 由 Adapter 注入为完整结果值；Adapter 校验每条 `eventTime/availableAt <= asOf`，不合法直接拒绝。

### 2.3 输出与审计

- `DiagnosisOutputParser` 只剥离“院内诊断习惯检索与采用审计/审计附录”标题及其后内容；其余内容保留为临床正文。
- 诊断输出四段缺段、顺序错误、类别缺失/非法、护栏问题均记入 `DiagnosisIssue`；`DiagnosisOutputGuard.requireValid` 抛错，任务明确失败，不写错误正文。
- 直接任务成功时 `AuditJson` 包含：输出契约完整性、护栏问题、审计附录存在性/原文、桥接会话审计（工具计数/技能/路径检查）。
- **边界**：旧 `PROMPTS` 自动路径（`DshSagPromptAutoExecutionService`）失败时不会持久化审计到独立表，只记录 `auditPresent` 与失败日志；默认 `AI_DIRECT_TASK` 路径已持久化。旧路径由 01 分册的来源开关默认关闭。

### 2.4 质量护栏规则

- 可疑表述源：上下文/证据包含“可疑胆囊结石/胆囊可疑结石/胆囊结石可疑”时，诊断列表中非“原诊断”、非不确定措辞的“胆囊结石”条目报错。
- 未显示器官源：包含“左肾未显示/左肾显示不清/左肾未探及/左肾未显影/左肾未显示清楚”时，非“原诊断”、非不确定措辞的“左肾缺如/左肾先天性缺如/肾缺如/孤立肾”条目报错。
- 输入诊断：同名条目的诊断类别必须为“原诊断”；输入诊断名称必须保留在诊断列表/补充说明中（删除只允许出现在删除建议）。
- eGFR：输出 eGFR 数值必须包含在证据 eGFR 数值集合内；证据无 eGFR 而证据为 Cockcroft-Gault/肌酐清除率时，输出 eGFR 报错。

### 2.5 模板目录与批次

- 目标目录唯一事实来源为 `scripts/dsh-sag-bridge/target-catalog.json`；Java 通过测试逐项比对。
- 排除 5 个直连模板、7 个分析变体和“病史语音识别校正”；保留 23 个目标。
- 迁移批次：B1 诊断/诊疗（2）、B2 病历核心（11）、B3 术前/会诊/沟通/多学科（10）；`verify-template-migration.mjs` 校验无缺失/多余/重复。

## 三、主要文件

### Java（`med_ai_assistant_1.0_bs_backend`）

| 文件 | 职责 |
|---|---|
| `service/ai/prompt/EvidencePack*.java` | 证据包 DTO、构建器、构建服务、HTTP 客户端 |
| `service/ai/prompt/PromptComposition*.java` | 业务 Prompt 组装与证据包引用 |
| `service/ai/prompt/DiagnosisOutputParser.java` | 四段解析与审计附录剥离 |
| `service/ai/prompt/DiagnosisGuardrailValidator.java` | 质量护栏规则 |
| `service/ai/prompt/DiagnosisOutputGuard.java` | 检查门面（requireValid 失败即拒绝） |
| `service/ai/prompt/DiagnosisAuditExtractor.java` | 内部审计 JSON 输出 |
| `service/ai/prompt/RetrievalMode.java` / `ComplexityRetrievalModeMapper.java` | A/B/C 预算与复杂度映射 |
| `service/ai/DshSagTemplateCatalog.java` | 23 个目标目录 |
| `service/ai/AiDirectTaskService.java` | 执行前证据包构建/引用校验、诊断输出门禁、审计写入（提交阶段不构建证据包） |
| `service/ai/DshSagPromptAutoExecutionService.java` | 旧自动路径的证据包与诊断门禁 |
| `service/ai/DshSagBridgeClient.java` | 发送 PromptComposition/证据包/模式/历史 |
| `dto/DshSagGenerationRequest.java` / `Response.java` | 桥接请求/响应契约扩展 |
| `config/DshSagBridgeConfig.java` | 独立证据服务客户端条件 Bean |
| `src/test/resources/ai/diagnosis-guardrail-regression-sample.json` | T1 回归样本集 |

### Node（`scripts/`）

| 文件 | 职责 |
|---|---|
| `dsh-sag-bridge/task-catalog.mjs` | 23 目标与 A/B/C 检索预算 |
| `dsh-sag-bridge/prompt-policies.mjs` | DSH 工具边界/检索规则策略模板 |
| `dsh-sag-bridge/prompt-adapter.mjs` | DSH PromptAdapter、证据包/历史注入 |
| `dsh-sag-bridge/prompt-builder.mjs` | 旧调用兼容入口 |
| `dsh-sag-bridge/server.mjs` | 接收模式/证据包/历史，返回内部审计 |
| `dsh-sag-bridge/session-audit.mjs` | 检索次数上下限与 folders 上限审计 |
| `dsh-sag-bridge/template-migration-batches.json` | 迁移批次 |
| `dsh-sag-bridge/verify-template-migration.mjs` | 批次校验脚本 |
| `dsh-evidence-service/evidence-builder.mjs` | 独立证据包构建 |
| `dsh-evidence-service/server.mjs` | 独立证据服务 HTTP 接口 |
| `dsh-evidence-service/test/*.test.mjs` | 独立证据服务测试 |

## 四、测试与覆盖率证据

### 4.1 实际执行的测试

```powershell
cd med_ai_assistant_1.0_bs_backend
mvn -B "-Dtest=EvidencePackBuilderTest,EvidencePackServiceTest,EvidencePackHttpClientTest,EvidenceContractTest,PromptCompositionServiceTest,DiagnosisOutputParserTest,DiagnosisOutputGuardTest,DiagnosisGuardrailRegressionTest,ComplexityRetrievalModeMapperTest,DshSagTemplateCatalogTest,DshSagBridgeClientTest,DshSagTaskContextExtractorTest,AiDirectTaskServiceTest,DshSagPromptAutoExecutionServiceTest" test jacoco:report
```

结果：**98 个 Java 测试通过，0 失败**（代码审查修复后最终结果）。

```bash
node --test scripts/dsh-sag-bridge/test/*.test.mjs scripts/dsh-evidence-service/test/*.test.mjs
node scripts/dsh-sag-bridge/verify-template-migration.mjs
```

结果：**25 个 Node 测试通过，0 失败**（含新增 session-audit 纯函数测试与证据长度上限测试）；批次校验 `ok=true`，3 个批次覆盖 23 个目标。

### 4.2 JaCoCo 行覆盖（仅 report，无 check 门禁）

| 类 | 行覆盖 |
|---|---|
| EvidencePack | 34/34，100% |
| EvidencePackBuilder | 78/91，85.7% |
| EvidencePackService | 47/57，82.5% |
| PromptCompositionService | 53/60，88.3% |
| DiagnosisOutputParser | 38/39，97.4% |
| DiagnosisGuardrailValidator | 92/101，91.1% |
| DiagnosisOutputGuard | 9/9，100% |
| DiagnosisAuditExtractor | 28/30，93.3% |
| EvidencePackHttpClient | 33/37，89.2% |
| DshSagBridgeClient | 59/66，89.4% |
| AiDirectTaskService | 234/245，95.5% |
| DshSagPromptAutoExecutionService | 85/98，86.7% |

证据包/模板规则相关类均达到 ≥80% 的行覆盖观察目标；未修改或删除测试来规避失败。

## 五、未做/边界与待部署

1. **远程部署未执行**：仓库改动尚未部署到测试服务器；远程 `dsh-sag-bridge` 与独立证据服务均未启动/未配置；真实 DSH/Qwen4 端到端诊断未在本轮执行（E2E 10% 未跑）。
2. **实际病例复杂度分类器未接入**：本轮按 T2 落地“复杂度→模式”映射和 A/B/C 预算；DSH 前置分类器本身（输入范围、输出 JSON、失败回退、是否显示/可覆盖）在讨论稿中仍有多项待确认，本轮未新增 DSH 分类调用。
3. **旧 PROMPTS 路径审计**：默认 `AI_DIRECT_TASK` 路径把审计写入 `AI_DIRECT_TASK.AuditJson`；旧 PROMPTS 自动路径没有独立审计表，仅日志记录，按 01 分册来源开关默认不消费。
4. **无数据库迁移**：本轮不新增表/列；证据包引用复用 01 分册 `AI_DIRECT_TASK.EvidencePackId/EvidencePackHash/AsOfTime`。
5. **配置**：`application.properties` 已加入可选 `ai.evidence.service.url`、`ai.evidence.service.token`；部署时留空即使用主控本地证据包。测试服务器需同步部署 23 目标桥接代码与（如启用）独立证据服务。

## 六、部署/回滚要点

- 先部署主后端与桥接代码（同一版本），再启用新任务；不跑 SQL。
- 若只部署主后端而远程桥接仍为旧版：新请求内的 `retrievalMode/evidencePack/history` 会被旧桥接忽略，诊断仍走旧 24 目标/至少一次患者检索，证据包不会注入；因此本次验收前必须同步部署桥接。
- 配置 `ai.evidence.service.url` 前先确认独立证据服务可达且 `EVIDENCE_TOKEN` 与主控 token 一致；留空则无需额外服务。
- 回滚：回退主后端/桥接代码并将 `ai.evidence.service.url` 置空；无数据迁移需要回滚。

## 七、代码审查与修复（2026-12-21）

审查报告：[2026-12-21-DSH平台分册02Prompt证据包与模板代码审查.md](<../../../../med_ai_assistant_1.0_bs_backend/doc/代码审查/2026-12-21-DSH平台分册02Prompt证据包与模板代码审查.md>)，结论为**有条件通过**（部署与真实 DSH 联调为前置条件）。

审查后已修复：

1. 证据包构建从任务提交事务移到执行前，避免提交事务内远程证据调用/长事务；
2. 无证据包时 B 模式强制患者检索至少 1 次；
3. A/B 禁止 folders；C 仅允许患者 folders；habits/guidelines folders 始终禁止（提示词与审计一致）；
4. 独立证据服务按 dataScope/visitId 过滤；主控校验远程证据包模板、数据范围、packId 与 hash；
5. 患者根目录改为字面量插入，避免 `$` 替换元字符；
6. 输入诊断保留改为精确诊断名或“原名称：XXX”，避免子串误判；
7. 证据包注入 Prompt 增加 120000 字符上限（`BRIDGE_MAX_EVIDENCE_CHARS` 可配），超限显式失败；
8. 仓库 `sag-wiki-retrieval` 技能与 A/B/C 预算、folders 约束对齐；同步更新 README、部署清单与记忆库。

修复后测试：Java 98 个相关测试通过、Node 25 个测试通过；核心类行覆盖均 ≥80%。

## 八、参考

- [TDD实施指南-DSH平台分册02-Prompt证据包与模板-20261221.md](<TDD实施指南-DSH平台分册02-Prompt证据包与模板-20261221.md>)
- [02-Prompt证据包与模板-20261221.md](<../02-Prompt证据包与模板-20261221.md>)
- [dsh-sag-bridge README](<../../../../scripts/dsh-sag-bridge/README.md>)
- [dsh-evidence-service README](<../../../../scripts/dsh-evidence-service/README.md>)
- [diagnosis-guardrail-regression-sample.json](<../../../../med_ai_assistant_1.0_bs_backend/src/test/resources/ai/diagnosis-guardrail-regression-sample.json>)
