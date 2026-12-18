# TDD实施指南审查报告（SAG-Wiki 阶段一 MVP，grill-with-docs）

- 日期：2026-12-18
- 审查对象：[SAG-Wiki 阶段一 MVP TDD 实施指南](<TDD实施指南-SAG-Wiki阶段一MVP-20261218.md>)
- 基线文档：[SAG-Wiki 建设方案](<调研/SAG-Wiki建设方案-20261218.md>)、[方案审查报告](<调研/SAG-Wiki建设方案审查报告-20261218.md>)
- 核对范围：TDD 指南中的测试栈/命令/目录/现有测试事实、T0 范围、TDD 任务与测试覆盖；计划中的待实现测试名称不计为“已实现”。
- 实测：2026-12-18，Java 21.0.4 / Maven 3.9.10、Node v24.11.1、SAG 0.3.11；未改生产代码、未改 DSH profile、未停启现有 SAG。

## 审查结论

- **共 20 条可核验主张：✅ 16 条、⚠️ 2 条、❌ 2 条。**
- 测试栈事实全部吻合：JDK/Maven、Surefire/Failsafe、JaCoCo 仅报告、测试数量、`@MockitoBean`、无主后端测试 CI、Node `node --test`、SAG 0.3.11/端口/隔离 MCP 测试均实测匹配。
- 发现并修正两个**测试覆盖缺口**：Java 导出器没有验证 `SAG_WIKI_ROOT`/空格路径；回填范围测试没有固定 Clock。
- 两个**范围/实现决策**仍未擅自决定：M2 实现语言（Java vs Node）、“用户提醒”是否要求页面 UI。已在指南“开工前必须确认”中显式标出。
- 未修改 TDD 指南中的 T0 范围、已有测试事实和 DSH “最后实现”边界。

## 主张核对表

| # | 指南主张 | 验证位置 | 状态 | 差异/处理 |
|---|---|---|---|---|
| 1 | Java 21.0.4、Maven 3.9.10（§4.2） | `mvn --version` | ✅ 一致 | — |
| 2 | Surefire 3.2.5、Failsafe 3.2.5；排除/承接 `*IT`（§4.2） | `pom.xml:416-471` | ✅ 一致 | — |
| 3 | JaCoCo 0.8.12 仅 prepare-agent + report，无 `check`（§4.2/§5.1） | `pom.xml:484-504` | ✅ 一致 | 覆盖率只能写目标/观测，指南未写成门禁 |
| 4 | 现有 537 个 `*Test.java`、6 个 `*IT.java`（§4.2） | `src/test/java` 计数 | ✅ 一致 | — |
| 5 | `@MockitoBean` 62 处、`@MockBean` 0 处（§4.2） | `src/test/java` grep | ✅ 一致 | 新增测试不得使用 `@MockBean` |
| 6 | 主后端没有测试 CI（§4.2/§4.3） | `.github/workflows/`；仅 `medcomm-core-ci.yml` 覆盖医患沟通 `impl/**` | ✅ 一致 | 指南写为“待建设（现状：无）” |
| 7 | Node v24.11.1；现有 Node 测试用 `node --test`（§4.2） | `node --version`；Vue `test/**` 与 `package.json` | ✅ 一致 | 新 SAG 测试目录是新增约定，指南已标注 |
| 8 | 实测命令：Maven 7 测、Node 5 测通过（§4.2/§4.3） | `mvn test -Dtest=AdmissionRecordFallbackGuardTest`：7 tests/0 failures/约5.4s；`node --test test/auth-context.test.mjs`：5 pass | ✅ 一致 | 非仅 `BUILD SUCCESS` |
| 9 | SAG 0.3.11；24683/84/85 为验证实例（§4.2） | `sag --version`；端口监听 | ✅ 一致 | — |
| 10 | DSH headless MCP 三工具测试、`mode=fast` 与 deep 未配置失败（§2/§4.2） | `out-headless.jsonl`、`out-deep-default.jsonl`、`sag-mcp.cordis.yml` | ✅ 一致 | 生产 profile 未改；指南要求隔离测试 |
| 11 | `Patient` 用 `isInHospital`/`admissionTime`/`visitId` 确定当前/近期患者（§2/§4.2） | `Patient.java:33-53`；`PatientRepository.java:70-78` | ✅ 一致 | — |
| 12 | `Patient` 一人一行，无多住院历史；默认只回填当前/最近一次住院（§1/§3.1） | `Patient.java:11-13` `@Id patientId`；未发现独立 Visit/Admission 历史实体 | ✅ 一致 | 与方案审查后的收窄一致 |
| 13 | 入院记录查询只返回 content，版本模块需要新实体查询（§3.1） | `EmrContentRepository.java:143`；查询返回 `List<String>` | ✅ 一致 | — |
| 14 | Controller/Resolver 不得再拼接多条 EMR 入院记录（§3.1） | `PatientDataController.java:1016-1018`；`AdmissionRecordResolver.java:65` | ✅ 一致 | 指南要求守卫/集成测试 |
| 15 | 现有 SAG 脚本无测试目录，新测试放 `scripts/sag-wiki/test`（§4.2） | 文件系统检查；现有 Node 测试在 Vue `test/` | ✅ 一致 | 指南已标注为新增测试位置 |
| 16 | H2 `datajpa-test` profile 可承接候选查询测试（§4.2） | `src/test/resources/application-datajpa-test.properties`；已有多处 `@DataJpaTest + @ActiveProfiles("datajpa-test")` | ✅ 一致 | 新增查询只用简单 JPA；生产前仍需 Oracle 侧验证 |
| 17 | M2 患者导出/回填在 Java 主服务实现（§1/§3.1） | 方案 §4.4/§6.3 展示 Node 原型；`PatientSagExportService` 仅为未来类，无现有 Java 导出代码 | ⚠️ 待确认 | 指南已列为开工前确认；推荐 Java（直连 Repository/与冲突模块同进程），若改用 Node 需重写 M2 测试 |
| 18 | T0 仅验收接口提醒、不包含页面警示 UI（§1/附） | 方案 §5.1 写“接口返回…页面用警示条/标签”；用户曾要求“给用户提醒”；T0 任务表只明确“返回提醒” | ⚠️ 待确认 | 指南已列为开工前确认；若页面提醒必须随 T0，需补 Vue/Cypress 任务并扩大 T0 |
| 19 | Java 导出器使用同一 `SAG_WIKI_ROOT`，空格路径可用（§1/§3.1 新增） | 原指南仅覆盖 Node 配置；Java 侧没有对应测试 | ❌ 已修复 | 新增 B-2 测试：`export_usesConfiguredSagWikiRoot`、`export_withoutSagWikiRoot_throws`、`export_configuredRootWithSpaces_writesUnderRoot`、`export_neverUsesLegacyMedkbPath` |
| 20 | 回填窗口边界测试不依赖时区（§2/§3.1 新增） | 原指南未指定 Clock；边界测试可能受测试机时区影响 | ❌ 已修复 | 新增 `selectCohort_windowBoundary_fixedClock`；B-1 将窗口和 Clock 参数化 |

## 高优先级问题（按风险排序）

1. **T0 提醒范围未定（#18）**：指南只交付 API 提醒，但方案/用户语义要求“给用户提醒”，方案中还写了页面警示。若没有前端任务，医生看不到提醒。需确认 T0 是否包含页面 UI；包含则需补 Vue/Cypress 任务，不包含则需明确由后续任务消费接口字段。
2. **M2 实现语言未定（#17）**：方案 §4.4/§6.3 的 Node 代码是原型；指南按 Java 写测试。两者若不统一，实施时会出现“测试写 Java、导出写 Node”的返工。建议确认 Java 落点。
3. **Java 数据根配置测试缺口（#19，已补）**：只有 Node 测 `SAG_WIKI_ROOT` 无法保证 Java 导出器不使用旧路径；已加入根缺失/配置根/空格路径/禁止旧路径测试。
4. **窗口边界时区风险（#20，已补）**：用 `new Date()` 做 12 个月边界可能随测试机时区变化；已要求注入固定 Clock。
5. **Node 测试位置是新增约定（#15）**：现有 Node 测试在 Vue 项目；SAG 脚本测试放根 `scripts/sag-wiki/test`，无现成 package script/CI。指南已注明直接命令，不把它写成既有 CI/门禁。

## 已按最佳方案修改

- 在指南顶部新增**开工前必须确认**：M2 Java/Node 实现语言；T0 接口提醒 vs 页面 UI。
- B-2 增加 Java 导出器的 `SAG_WIKI_ROOT` 必填、配置根、空格路径、禁止旧路径测试；任务绿阶段明确不得回退旧路径。
- B-1 增加固定 Clock 的窗口边界测试；任务重构阶段要求时间可注入。
- A-1 增加 Node 空格路径配置测试；循环表对应更新。
- 验收检查清单将“Node/Java 两端都使用 `SAG_WIKI_ROOT` 且无旧路径硬编码”纳入。
- 仍保持：T0 不回填其他住院、不调用 DSH 裁定、不修改生产 DSH profile；测试命令严格执行定向测试。
- 本报告和指南均不声称生产代码已实现；T0 的 Java/Node 实现仍需实施。

## 自验证步骤

- `mvn --version`、`node --version`；`node --test test/auth-context.test.mjs`。
- 后端定向测试：`mvn test -Dtest=AdmissionRecordFallbackGuardTest`（7 tests）。
- grep `pom.xml`：Surefire/Failsafe/JaCoCo 配置；grep `@MockitoBean`/`@MockBean`。
- 统计 `src/test/java` 下 `*Test.java`/`*IT.java`；查看 `.github/workflows` 是否有主后端测试流水线。
- `sag --version`、端口监听；检查 MCP 测试输出。
- 检查 `Patient.java`、`PatientRepository.java`、`EmrContentRepository.java`、`PatientDataController.java`、`AdmissionRecordResolver.java`。
- 核对方案 §4.4/§6.3（Node 原型）与 §5.3（Java 的 `PatientSagExportService`），确认 M2 语言决策。

## 未决事项（需业务确认）

- M2 是否采用 Java 主服务；若采用，是否同步更新方案中的 Node 原型说明。
- 页面 UI 提醒是否纳入 T0；若纳入，需新增 Vue 组件与 Cypress 测试，不在当前指南内。
- 回填窗口最终值（方案默认 12 个月）；窗口内其他住院是否扩展。
- 生产环境 DSH profile 的 SAG MCP 启用、患者级 Key 范围、上游增量同步均未实施。
