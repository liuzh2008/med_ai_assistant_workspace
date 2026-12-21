# 开发机复现 DSH-Wiki 诊断分析 ABC 测试记录

- 日期：2026-12-21
- 目的：在开发机 `100.66.1.3` 的 Windows DSH-SAG 开发平台（`D:\medai-dev`）复现测试服 2026-12-21 的《诊断分析》A/B/C 检索模式测试。
- 结论：B 模式单例先打通，随后完成 A1、B1、A2、B2、C 五轮；六轮均通过 skill/工具/路径审计并保存结果与会话。测试开关、skill、maxTokens、患者 KB 已还原为测试前状态。

> 本文档不写测试患者 ID、测试账号、密钥。涉及测试病例的路径均以 `<patient_id>` 占位。

## 一、环境与前提

| 项 | 开发机（本次） | 测试服（对照） |
|---|---|---|
| 主机/入口 | `100.66.1.3`；本地 `8081` 主后端、`8791` bridge | `100.66.1.4`；`172.21.0.1:8790` bridge |
| DSH | `0.2.1-rc.2`（`D:\medai-dev\dsh-0.2.1`，headless） | `0.1.2-rc.1` |
| 模型 | 本地 NInfer `5080`，`qwen4-35b-a3b`，单并发 | 同一本机 NInfer |
| SAG | 开发实例 `24783` 患者、`24784` 习惯、`24785` 指南 | 测试服 SAG 实例 |
| 工具 profile | u1 现有 profile：仅 SAG 患者/习惯 MCP + skill（已是 8 工具精简形态） | 8 工具精简 profile |
| skill | `temp/dsh-standard/skill-abc-prefetch.md`（A/B/C 预算版） | 同源 |
| 预取基线 | 14,553 字符文件（trim 后 14,551 字符） | 同一份基线 |
| 患者资料 | 隔离为 8 份（病史 1 + 检验 6 + 腹部彩超 1） | 同范围 |

**未使用**仓库里旧的 `profiles/cordis.patch-diagnosis-8tools.yml` 覆盖 u1：该副本仍指向旧端口 `24683/24684` 且没有本地模型配置。

## 二、为复现所做的改动

开发机运行目录 `D:\medai-dev`，不在主仓库 Git 中；改动前均已备份（后缀 `.bak-20261221-abc-test` 等）。

| 文件 | 改动 |
|---|---|
| `dsh-sag-bridge\diagnosis-test-mode.mjs`（新增） | A/B/C 模式规则文本、`required` 上下限、提示词替换与基线插入的纯函数；由 `DIAG_TEST_*` 环境变量控制，默认关闭 |
| `dsh-sag-bridge\server.mjs` | 引入上面的模块；仅在 `DIAG_TEST_ENABLED=1` 且患者 ID 匹配时读取模式文件、设置审计上下限、注入基线并替换检索句；启动日志增加 `diagnosisTestEnabled`/`preserveRuns` |
| `dsh-sag-bridge\session-audit.mjs` | 增加 `patientSearchMax`/`habitsSearchMax`/`patientFoldersMax`；`patientAllScoped` 允许 0 次患者检索（B 模式） |
| `dsh-sag-bridge\runner.mjs` | Windows 下任务提示词改为通过 stdin 传入（DSH headless 的 `-` 参数）；解决 `spawn ENAMETOOLONG` |
| `start-dev-core.ps1` | 修正 NInfer 配置路径拼写（`infer-qwen4` → `ninfer-qwen4`）；读取可选的 `config\diagnosis-test.env` 并注入 bridge 环境 |
| `dsh-platform\users\u1\workspace\.dsh\skills\sag-wiki-retrieval\SKILL.md` | 测试期切换为 A/B/C 预算版；测试后还原 |
| `config\settings-ninfer.yaml`、u1 `cordis.patch.yml` | 测试期 maxTokens `24576 → 32768`（原因见第四节）；测试后还原 `24576` |
| `config\diagnosis-test.env`（新增） | 测试开关与本地配置（患者 ID、模式文件、基线目录、结果目录、测试账号）；当前 `DIAG_TEST_ENABLED=0`，且已去掉 `BRIDGE_PRESERVE_RUNS` |
| `sag-wiki\instances\{patient,habits,guidelines}\store\http-api.json` | Key 授权目录从 Linux 路径改为 Windows 路径（见第三节） |
| `diagnosis-test\` 新增脚本 | `isolate-patient-case-day2.ps1`、`verify-patient-index-day2.mjs`、`run-diagnosis-mode-test.mjs`、`extract-user-prompts.py`、`compare-user-prompts.py`、`summarize-dev-diagnosis-results.mjs` |

## 三、数据隔离、基线与索引

- 备份：`D:\medai-dev\sag-wiki\backup\day2-test-20261221\<patient_id>\`，完整 140 个文件，逐文件 MD5 核对一致。
- 隔离脚本按白名单目录及数量（病史 1、检验 6、彩超 1）保留 8 个文件，删除 132 个；数量不符时拒绝执行。
- SAG Key scope 问题：开发机三个 `http-api.json` 里的 Key 授权目录仍为测试服的 Linux 路径（`/srv/sag-wiki/...`），患者检索返回 403 `scope_unavailable`。用 `sag api key set-scope` 把三个实例的 scope 改为本机 `D:\medai-dev\sag-wiki\instances\<lib>\kb`；备份为 `http-api.json.bak-20261221-scope`。这是开发环境此前就已存在的状态，测试后保留修正。
- 索引核验：西地兰不再命中；肌酐/肾功能命中 lab-report、胆囊/腹腔积液命中 exam-report、主诉/现病史命中 history-entry，全部命中路径都在允许目录。开发机 SAG 的 fast 语义检索对“主任查房 查房记录”仍返回病史相关段（正文不含该词），因此核验按“命中正文是否含已删 token + 路径白名单”判定，而不是要求结果数为 0（与测试服/SAG 版本差异一致）。
- 测试结束后用备份镜像还原 KB（140 文件、MD5 一致），并确认 SAG 重新能检索到还原后的查房等资料。

## 四、执行结果（开发机）

总耗时取 bridge `generate.done` 的 `durationMs`；最后一列为诊断条数（原诊断 + 补充诊断）。

| 轮次 | taskId/resultId | 模式 | 基线注入 | 步数 | 工具（次数） | 总耗时(ms) | 末步分析(ms) | 输出 tokens | 正文字符 | 诊断 |
|---|---|---|---|---:|---|---:|---:|---:|---:|---|
| preB（单例打通） | 5 / 39374 | B | 是 | 3 | 2（skill 1、习惯 1） | 204,908 | 101,465 | 23,489 | 9,720 | 11（7+4） |
| A1 | 6 / 39375 | A | 是 | 3 | 3（skill 1、患者 1、习惯 1） | 175,420 | 154,473 | 21,250 | 8,480 | 12（7+5） |
| B1 | 7 / 39376 | B | 是 | 3 | 2（skill 1、习惯 1） | 261,423 | 105,513 | 32,511 | 10,519 | 11（7+4） |
| A2 | 10 / 39377 | A | 是 | 3 | 3（skill 1、患者 1、习惯 1） | 213,271 | 190,696 | 25,525 | 10,598 | 11（7+4） |
| B2 | 11 / 39378 | B | 是 | 3 | 2（skill 1、习惯 1） | 119,737 | 99,284 | 13,236 | 9,614 | 11（7+4） |
| C | 12 / 39379 | C | 是 | 4 | 5（skill 1、患者 1、习惯 3） | 152,365 | 123,512 | 17,202 | 10,967 | 11（7+4） |

补充：六轮 `analysis_ms_total` 分别为 198,192 / 169,058 / 254,912 / 206,151 / 111,989 / 145,761；工具往返合计 120 / 142 / 72 / 139 / 72 / 211 ms。C 模式未调用 folders。

**A2 的失败与配置调整**：

- A2 前两次（taskId 8、9）均以 `DSH 执行失败（exit=1）` 失败：末步输出正好 24,576 tokens，最终正文仅 721/727 字符，思考约 100,456/97,393 字符，属于达到 `maxTokens=24576` 被截断。
- 临时将 `settings-ninfer.yaml` 与 u1 profile 的 `maxTokens` 改为 `32768`（备份 `.bak-20261221-maxtokens`）后，A2 第 10 号任务成功（该轮总输出 25,525 tokens）；B2、C 也在该上限下运行。测试后两处均恢复 `24576`。
- preB/A1/B1 在 `24576` 下自然完成、未触发截断。

**与测试服对照（仅参考，不可直接比数值）**：

| 轮次 | 测试服步数/工具数 | 测试服总耗时(ms) | 测试服诊断数 | 开发机工具结构 |
|---|---|---:|---:|---|
| A1 | 3 / 3 | 152,096 | 10 | 与测试服一致（患者 1、习惯 1） |
| B1 | 3 / 2 | 121,713 | 12 | 一致（患者 0、习惯 1） |
| A2 | 4 / 3 | 151,365 | 11 | 一致（患者 1、习惯 1） |
| B2 | 3 / 2 | 139,992 | 11 | 一致（患者 0、习惯 1） |
| C | 4 / 5 | 319,589 | 9 | 患者 1（测试服 2）、习惯 3（测试服 2）、folders 0 |

- 检索次数结构：A/B 与测试服一致；C 在允许范围内只用 1 次患者、3 次习惯、未用 folders。
- 时间不可直接对比：DSH 版本不同，开发机 system/runtime-context/skill-catalog 注入与测试服不同（任务提示词本身一致，见下），模型思考长度波动大（如 B1 261.4 秒 vs B2 119.7 秒）。
- 内容：六轮均保留全部 7 条原诊断并附加补充诊断；均带“附：院内诊断习惯检索与采用审计”附录；未把“左肾先天性缺如/萎缩/异位”列为诊断（只出现在鉴别/补充说明）。
- 简易 PII 检查：六轮正文均不含患者 ID，未出现“姓名/住院号/病案号/身份证号/电话”的取值。
- 开发机 SAG 返回格式使 `analyze_session_generic.py` 取不到 `sag_elapsed_ms` 与 `result_count`（显示 null），工具调用次数与 `tool_ms` 正常。

**提示词一致性**：把开发机患者根路径（`D:\medai-dev\...`）归一化为测试服路径后，从会话提取的首条 user 任务提示词与测试服同一模式逐字一致：

- B：开发机 32,249 字符 vs 测试服 32,233（preB/B1/B2 与测试服 B2 均相等）
- A：32,246 vs 32,230（A1/A2 与测试服 A2 相等）
- C：32,297 vs 32,281
- 长度差均来自两平台患者根路径字符数差异；模板、基线、模式规则、检索预算文本一致。

## 五、会话解析

DSH 0.2.1 会话为 `session.v4.jsonl.zstd`。`temp/standard-diagnosis/analyze_session_generic.py` 可直接解析，得到步数、工具次数、每步 usage、末步正文/思考长度；本地 Python 3.14 + zstandard 0.26、zstd.exe 均可用。开发机会话的 system 注入部分与测试服不同（`user/message` 中 runtime-context 577 字符、skill-catalog 1,572 字符；测试服为 system snapshot 492 字符、skill-catalog 818 字符），任务提示词相同。

## 六、产物与脚本

- 结果产物：`D:\sag-wiki-local\state\dev-dsh-standard-20261221\{preB,A1,B1,A2,B2,C}\`，每目录含 `result-<id>.json`、`result-<id>.content.md`、`session-<id>.jsonl.zstd`、`tooltrace-<id>.json`、`run-meta.json`。提示词比对用的临时导出目录已删除。
- 开发机脚本：`D:\medai-dev\diagnosis-test\`：
  - `isolate-patient-case-day2.ps1`：备份+白名单隔离
  - `verify-patient-index-day2.mjs`：隔离后索引核验
  - `run-diagnosis-mode-test.mjs`：提交、轮询、保存结果/会话、调用解析脚本、写 meta
  - `extract-user-prompts.py`、`compare-user-prompts.py`、`summarize-dev-diagnosis-results.mjs`：提示词比对与汇总
- 测试配置：`D:\medai-dev\config\diagnosis-test.env`（当前禁用；含患者 ID/测试账号，均为本机敏感配置，勿外传）。
- 现有脚本仍是测试专用：A/B/C 逻辑由环境变量开关控制，患者 ID、基线/模式文件路径由本地配置提供；生产化时需要走正式配置，不能直接启用。

## 七、还原与当前状态

| 项目 | 状态 |
|---|---|
| bridge 测试开关 | `DIAG_TEST_ENABLED=0`；重启后日志 `diagnosisTestEnabled=false`、`preserveRuns=false` |
| 模式文件 | `B`（默认） |
| skill | 还原为优化版，MD5 `FE3FAF3F082C65BF075944741FE765BD` |
| maxTokens | 两处均还原 `24576` |
| 患者 KB | 140 文件，与备份逐文件 MD5 一致；SAG 可检索到还原后的查房资料 |
| 附加安全文件 | `diagnosis-test.env` 已去掉 `BRIDGE_PRESERVE_RUNS`，后续日常运行不保留 run 目录 |
| 会话 | 本次各轮 run 目录已在归档会话后删除；`dsh-sag-bridge-runs` 仍有一个测试前遗留的 `run-rO2RYR`（2026-12-20，含会话，未由本次产生），是否清理待定 |
| SAG Key scope | 保持 Windows 路径修正（备份在 `http-api.json.bak-20261221-scope`） |
| 备份 | bridge/skill/启动脚本：`.bak-20261221-abc-test`；maxTokens：`.bak-20261221-maxtokens`；KB：`sag-wiki\backup\day2-test-20261221\` |

## 八、复现步骤

1. 确认 8791 `active=0/queued=0`、测试服桥接无诊断任务（共用本机 NInfer 单并发）。
2. 备份 bridge 的 `server.mjs`/`session-audit.mjs`/`runner.mjs`、`SKILL.md`、`settings-ninfer.yaml`、u1 profile、患者 KB。
3. 在 `config\diagnosis-test.env` 打开 `DIAG_TEST_ENABLED=1`，需要保留会话时加 `BRIDGE_PRESERVE_RUNS=1`；确认基线文件在 `DIAG_TEST_BASELINE_DIR`、模式文件在 `DIAG_TEST_MODE_FILE` 可读。
4. 部署 `skill-abc-prefetch.md`；如遇 `maxTokens` 截断，临时将两处 `maxTokens` 调到 32768（记录偏差）。
5. 用 `isolate-patient-case-day2.ps1` 备份并隔离患者 KB，再跑 `verify-patient-index-day2.mjs` 直到 `INDEX_DAY2_OK`。
6. 停止并重新启动 bridge（`start-dev-core.ps1`），确认健康且日志中 `diagnosisTestEnabled=true`、`preserveRuns=true`。
7. 依次写模式文件 A/B/A/B/C，执行 `node run-diagnosis-mode-test.mjs --label <A1|B1|A2|B2|C>`；每轮结束后检查 `baselineInjected=true` 与 `retrievalMode`。
8. 收尾：还原 maxTokens/skill/KB，`diagnosis-test.env` 置 `DIAG_TEST_ENABLED=0` 并去掉 preserve，重启 bridge 确认开关关闭。

## 九、未决事项

1. 开发机验证通过后，可把参数化的测试逻辑回移到 `temp/dsh-standard` 与测试服桥接，避免两套实现继续漂移。
2. 生产化前必须把患者 ID/路径改为正式配置，并明确测试开关在非开发环境的处置。
3. `maxTokens=24576` 下 A2 类长思考可能截断；是否在开发机长期提高上限、或作为测试特例保留，需确认。
4. 测试前遗留的 `run-rO2RYR` 会话是否清理，需确认。
5. 目前产物比对结论基于提示词逐字一致与工具/耗时/诊断计数；临床质量未做逐条专家复核。

## 十、关联文档

- [DSH-Wiki诊断分析测试关键流程与代码说明-20261221.md](<DSH-Wiki诊断分析测试关键流程与代码说明-20261221.md>)
- [开发机Windows-DSH0.2.1与本地SAG平台-20261220.md](../服务器环境/开发机Windows-DSH0.2.1与本地SAG平台-20261220.md)
- [本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md](../服务器环境/本地NInfer-Qwen4与DSH-SAG启动使用手册-20261220.md)
