# 独立证据来源服务（DSH 平台分册 02 扩展 T3）

只读 SAG 患者 KB 的 Markdown 文件，按患者、分析时点和数据范围构建**不可变证据包**；
不访问数据库、不调用模型、不生成临床结论，也不把患者原文写入日志。

## 接口

```bash
# 构建证据包（可选 Authorization: Bearer $EVIDENCE_TOKEN）
curl -X POST http://127.0.0.1:8795/evidence/packs \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -d '{"patientId":"CASE_X","asOf":"2026-03-02T00:00:00Z","templateName":"诊断分析","dataScope":"diagnosis-baseline"}'

# 按 packId 读取（仅内存/磁盘寻址，不重新构建）
curl http://127.0.0.1:8795/evidence/packs/EP-XXXXXXXXXXXXXXXXXXXXXXXX \
  -H 'Authorization: Bearer <token>'

# 健康检查（免鉴权）
curl http://127.0.0.1:8795/health
```

## 构建规则

- 输入：`patientId`、`asOf`；可选 `templateName`、`dataScope`、`visitId`、`currentDiagnoses`。
- 输出：`packId`（内容哈希前 24 位大写，`EP-` 前缀）、`version=evidence-pack/v1`、`hash`、
  条目（完整正文 + `docId/sourceTable/sourceId/docType/eventTime/availableAt/contentHash`）、
  覆盖清单、排除计数。
- `dataScope=diagnosis-baseline` 只取 `LABRESULTS`/`EXAMINATIONRESULTS`/`DIAGNOSIS`/`MEDICAL_RECORDS`；
  默认 `all-patient-records` 取全部来源（与 Java 主控的 `EvidencePackService` 口径一致）。
- 传入 `visitId` 时只保留 frontmatter `visit_id` 相同的文档。
- `event_time` / `available_at` 任一晚于 `asOf`，或两者都缺失的文档不进入证据包；
  缺时间、重复 `docId`、缺来源字段的条目不进入并计入排除计数。
- `patientId` 必须是一个目录名；含路径分隔符、`..` 或 NUL 会被拒绝。
- 同一内容、时点、范围得到相同 `packId`/`hash`；设置 `EVIDENCE_STORE_ROOT` 后写入
  `<storeRoot>/<packId>.json`（临时文件 + 原子改名），已存在则不复写。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `EVIDENCE_HOST` | `127.0.0.1` | 监听地址 |
| `EVIDENCE_PORT` | `8795` | 监听端口 |
| `EVIDENCE_PATIENT_KB_ROOT` | `/srv/sag-wiki/instances/patient/kb` | 患者 KB 根 |
| `EVIDENCE_STORE_ROOT` | `/home/liuzh2008/dsh-evidence-packs` | 证据包存储根；空字符串表示不落盘 |
| `EVIDENCE_TOKEN` | 空 | 为空时不校验 Authorization；生产建议设置 |
| `EVIDENCE_MAX_BODY_BYTES` | `1048576` | 请求体上限 |

## 测试

```bash
node --test scripts/dsh-evidence-service/test/*.test.mjs
```

## 现状与边界

- 主控侧已提供可选 `EvidencePackHttpClient`：配置 `ai.evidence.service.url` 后，
  `EvidencePackService` 优先调用本服务；留空时继续使用主控本地构建路径。
- 服务不读取 SAG 索引或 MCP，只读 KB 的 Markdown 文件；需要 KB 与本服务在同一文件系统/挂载下。
- 配置了远程服务后，证据包来源是 SAG KB 文件（含全部文档）；未配置时是主控
  `PatientSagClinicalRecordLoader` 的数据库来源记录（诊断分析只取检验/检查/诊断/病历四类）。
- 本轮尚未部署到测试服务器，部署前需在测试服启动本服务并配置主控地址/token。
