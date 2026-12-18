# SAG-Wiki + DSH/NInfer 临床文书方案：成熟软件、论文与专利调研

- 日期：2026-12-18
- 调研对象：本项目“SAG-Wiki 患者资料/院内习惯/指南共识质控知识库 + DSH/NInfer-Qwen4 生成诊断分析、诊疗计划、病历记录”的方案。
- 性质：公开信息初步检索，**不是专利性/FTO 法律意见**；重点回答“有没有成熟软件、论文、专利”，以及“这个组合处在什么位置”。
- 检索日期：2026-12-18。

---

## 一、结论先行

1. **单个环节有成熟软件，但“这个完整组合”没有找到现成商用产品。**
   - 成熟商用产品集中在：环境/语音病历（Microsoft Dragon Copilot、Abridge、Suki 等）、临床决策/文献检索（OpenEvidence、UpToDate Expert AI、ClinicalKey AI 等）、中国医院 AI 病历生成（讯飞医疗、森亿智能等）。
   - 未发现同时具备“患者资料 Wiki + 院内习惯 Wiki + 指南/共识/质控 Wiki + 本地模型 + 诊断/诊疗计划/四类病历记录全链路”的公开商用产品。

2. **学术上高度相关，最接近的是“医院内本地 LLM + RAG 接入 EHR”的真实部署，不是纯理论。**
   - PLOS Digital Health 2025 报道：欧洲大学医院在 Epic 中部署本地 Qwen3-235B，RAG 检索结构化患者数据、内部/区域临床文档和医学文献；28 名医生试点后全院 1,028 用户、5 个月 14,910 次会话。
   - 另有急诊病历 RAG 流水线、AI 病历文档系统综述、医学 RAG 基准、EHR Agent 基准等。
   - **未检索到以“SAG-Wiki + DSH + NInfer”这个具体组合为对象的论文**；更准确地说，它是“多种已知技术的本地化组合/工程实现”。

3. **专利布局活跃，未检索到完全相同的专利，但相邻专利不少，FTO 风险不能忽略。**
   - 最接近的包括：多智能体 + 医学知识库自动病历系统（CN120708790A）、大模型 + 双通道检索的中医智慧诊疗平台（CN122050861A）、RAG 驱动的医疗助理（US20250299791A1）、医疗文档聚合与 HPI 生成（US20260024637A1）、LLM 医疗数据输出（WO2026017623A1）等。
   - “SAG-Wiki”“NInfer-all”“DSH”本身是通用/开源组件，未检索到它们本身的医疗专利；组合的医学应用是否可专利，需要正式查新/FTO。

4. **这个方案的“成熟度”应分三层看：**
   - **商用成熟度**：环境文档/临床决策为成熟点解决方案；三任务一体化本地栈未成熟。
   - **论文成熟度**：本地 EHR RAG 已有真实部署论文；但本项目的 5 例、单中心、用户验收还不足以支撑高质量论文，最多先做“实施/案例报告”。
   - **专利成熟度**：医学 RAG/病历生成专利拥挤；通用“LLM 写病历”很难有新颖性，需要落到具体技术特征（尤其是时间语义、冲突优先级、可溯源验证等）。

---

## 二、成熟软件/产品

### 2.1 商业化产品（点解决方案）

| 产品 | 类别 | 与本方案的关系 | 成熟度证据 |
|---|---|---|---|
| **Microsoft Dragon Copilot**（前 Nuance DAX 等） | 环境/语音临床文档 | 解决“听写→病历草稿”，不是 SAG-Wiki 式患者数据检索，也不是诊断/治疗计划 | 官方发布称 DAX 环境 AI 一个月内辅助 300 万次患者对话、覆盖 600 家医疗机构；有“每次就诊节省 5 分钟”等厂商数据 |
| **OpenEvidence** | 医生端临床决策/医学文献检索 | 医学知识 RAG + 医生问答，不是患者 EHR Wiki，也不是病历记录 | 官方宣布 2.1 亿美元融资、35 亿美元估值，并推出面向医生的 DeepConsult Agent；厂商称“医生端增长最快应用” |
| **UpToDate Expert AI**（Wolters Kluwer） | 生成式临床决策支持 | 基于权威医学内容做 GenAI CDS；不是院内患者资料/习惯库 | 官方发布 GenAI CDS 产品 |
| **ClinicalKey AI**（Elsevier） | 生成式临床决策支持 | 类似：医学内容 + GenAI，重在医生检索/决策 | 官方产品页/采用资料 |
| **讯飞医疗 AI 病历生成系统** | 中国医院 AI 病历生成 | 中文病历生成，接近“病历记录”环节；未见公开的“患者 SAG + 院内习惯 + 指南/质控 Wiki + 本地模型”架构 | 官方与安徽医科大学第一附属医院联合推出；商业化宣传 |
| **森亿智能 病历生成式语言模型 / 临床辅助决策与质控智能体** | 中国医院病历生成 + CDS + 质控 | 最接近中国医院“病历生成 + 临床辅助决策 + 质控”的组合产品；未公开三库/本地模型技术细节 | 官方称 2023 年发布病历生成式语言模型，2024 年入选医疗信息化创新案例，2025 年发布临床辅助决策与质控智能体 |
| **Glass Health** | 临床智能/诊断与治疗计划辅助 | 面向临床医生的诊断/治疗计划辅助，商业化；非本地患者 Wiki 架构 | 官方产品页 |
| **Abridge / Suki / DeepScribe / Nabla / Ambience** | 环境/语音病历 | 与 Dragon Copilot 同类；商用成熟度高，但不是本方案的完整栈 | 多家商业化产品；本报告不逐一展开 |

### 2.2 开源/通用组件（本方案使用的底座）

| 组件 | 性质 | 是否有医疗专用成熟度 | 说明 |
|---|---|---|---|
| **SAG-Wiki** | 通用本地知识库（Rust/Tauri + SAG2 检索；HTTP API/CLI） | 公开仓库定位“给人/Agent 用的轻量知识库”，未检索到医疗专用论文/专利/临床验证 | 本项目把患者资料、习惯、指南/质控内容做成独立 SAG-Wiki；SAG-Wiki 本身不是医疗软件 |
| **NInfer-all** | 本地 LLM 推理引擎（C++/CUDA，OpenAI API 兼容） | 通用推理工具，不是医疗器械/医疗模型 | 本方案使用 Qwen4-35B-A3B 本地推理；NInfer 本身没有工具循环 |
| **DSH（DeepSeek Harness）** | 本项目的 Agent/工具运行框架 | 不是医疗软件；未检索到医疗专利/论文 | DSH 可调用 SAG 检索脚本，实现多轮检索；其“agentic”能力属于通用 Agent 基础设施 |
| **PLOS 2025 的医院内 Qwen3-235B + RAG + Epic 部署** | 不是商用产品，但是真实医院部署 | **最接近的已发表真实部署**：结构化患者数据 + 内部/区域临床文档 + 文献；28 名医生试点，之后全院 1,028 用户 | 说明“本地 LLM + RAG 接入 EHR”在技术上已可落地，不只是论文概念 |

### 2.3 成熟度判断

- **环境/语音病历**：成熟商用；有大量医院使用，但仍以“草稿 + 医生复核”为主。
- **临床决策/文献 RAG**：已有成熟商用产品（OpenEvidence、UpToDate Expert AI、ClinicalKey AI 等）。
- **中国医院病历生成**：已有商业产品（讯飞医疗、森亿智能等）；但它们公开材料未展示“患者 SAG + 院内习惯 SAG + 指南/质控 SAG + 本地小模型”的完整架构。
- **三任务一体化本地栈**：未检索到现成商用产品；本项目的“SAG-Wiki + DSH + NInfer”是自建/组合方案。
- **监管定位**：本次检索未发现“自动最终诊断/治疗计划”的成熟获批产品；商业产品多为文档/决策支持，最终诊断与治疗仍由医生负责。本项目仍是临床辅助/初稿，不是获批医疗器械。

---

## 三、相关论文

### 3.1 最相关论文

| 论文 | 年份/来源 | 与本方案相关的点 |
|---|---|---|
| **Implementation of large language models in electronic health records**（Griot 等） | PLOS Digital Health，2025-12-19 | 欧洲大学医院在 Epic 中部署本地 Qwen3-235B + RAG，检索结构化患者数据、内部/区域临床文档、医学文献；28 名医生试点，全院 1,028 用户、5 个月 14,910 次会话。**与本项目“本地模型 + 患者数据 + 内部知识 RAG”最接近的真实部署** |
| **A Pipeline for Automating Emergency Medicine Documentation Using LLMs with Retrieval-Augmented Text Generation** | Applied Artificial Intelligence，2025 | 直接研究“RAG + LLM 生成急诊病历文书”；与本项目病历记录生成的思路接近 |
| **Artificial Intelligence (AI)-Powered Documentation Systems in Healthcare: A Systematic Review** | 2025，PubMed 39966286 | 系统综述 AI 文档系统；可用于评估“AI 病历”证据与成熟度 |
| **Measuring the quality of AI-generated clinical notes: A systematic review and experimental benchmark of evaluation methods** | 2026，PubMed 41955894 | 关注 AI 生成病历的质量评价方法；对本项目“病历质量非常高”需要什么客观指标有参考价值 |
| **Benchmarking Retrieval-Augmented Generation for Medicine（MIRAGE）** | ACL Findings 2024 | 医学 RAG 的基准评估；说明 RAG 在医学 QA 上已有系统评测，但与本项目的“院内患者数据/习惯”场景不同 |
| **MedAgentBench: A Virtual EHR Environment to Benchmark Medical LLM Agents** | NEJM AI，2025 | EHR Agent 的基准环境；与 DSH 调用患者 SAG 的多轮检索/Agent 形态相关 |
| **EHRAgent: Code Empowers Large Language Models for Few-shot Complex Tabular Reasoning on Electronic Health Records** | EMNLP 2024 | 让 LLM 在 EHR 上做工具/代码/多步推理；与 Agentic EHR 相关，但不是病历生成 |
| **A survey on retrieval-augmentation generation (RAG) models for healthcare applications** | Neural Computing and Applications，2025 | 医疗 RAG 综述；适合作为相关工作总结 |
| **Agentic AI in medicine: architectures, applications, evaluation, and challenges for clinical translation** | arXiv，2026（预印本） | Agentic AI 在医疗的架构/评估/临床转化挑战；与 DSH 型 Agent 相关 |
| **Retrieval-Based Diagnostic Decision Support: Mixed Methods Study** | 2024，PubMed 38896468 | 检索式诊断决策支持；与本项目“检索证据辅助诊断”相关 |
| **A multi-query, multimodal, receiver-augmented solution to extract contemporary cardiology guideline information using large language models** | ESC365，2025 | LLM 抽取指南信息；与“指南知识检索/结构化”相关 |

### 3.2 论文层面的判断

- **没有检索到**以“SAG-Wiki + DSH + NInfer”为对象的论文；也没有检索到“患者资料 Wiki + 院内习惯 Wiki + 指南/质控 Wiki + 本地小模型 + 四类中文病历”完全相同的论文。
- 但**本地 LLM + RAG 接入 EHR** 已在 2025 年有医院级真实部署论文（PLOS Digital Health），说明这个概念不新。
- PLOS 2025 使用的是 Qwen3-235B；本项目的 NInfer-Qwen4-35B-A3B 是更小的本地模型。可借鉴其“本地 + RAG + 患者资料 + 内部文档 + 文献”的架构，但模型规模、数据环境、验证强度不同，不能直接等同。
- 医学 RAG 评测（MIRAGE）、EHR Agent（MedAgentBench/EHRAgent）、AI 病历质量评价（2026 综述）都已形成研究方向。
- 本项目如果要发表，比较适合先写**实施/案例报告**，突出：
  1. 本地小模型/隐私；
  2. 三套知识源分离（患者资料、院内习惯、指南/质控）；
  3. 中文住院病历类型；
  4. 时间一致性/防时间泄漏；
  5. 来源追溯、冲突优先级、后验校验；
  6. 成本与人工复核。
- 但当前 5 例、单中心、用户主观验收，**不足以支撑高质量前瞻性论文**；需要更大样本、基线对照、错误分析、可重复评测。

---

## 四、相关专利（公开检索）

> 以下均为公开检索到的专利/申请，**不是法律意见，也未做权利要求比对**；中国/美国专利申请可能仍处于 pending，状态以官方为准。

| 专利/申请 | 标题 | 申请人/权利人 | 公开日期 | 与本方案关系 |
|---|---|---|---|---|
| **CN120708790A** | Automatic medical record writing system and method based on multimodal input and multi-agent drive（基于多模态输入和多智能体驱动的自动病历书写系统及方法） | 延边大学 | 2025-09-26 | **最接近病历记录**：多模态输入 + 多智能体 + 医学知识库 + 病历生成/质控 + 内网安全输入；覆盖“知识库 + Agent + 病历”的组合思路 |
| **CN122050861A** | Traditional Chinese medicine intelligent diagnosis and treatment platform construction method based on combination of large model and two-channel retrieval（基于大模型结合双通道检索的中医智慧诊疗平台构建方法） | 岳阳中西医结合医院、上海中医药大学等 | 2026-05-15 | **最接近诊断/治疗计划**：大模型 + 双通道检索/知识图谱 → 诊断与处方；覆盖“检索 + 大模型 + 诊疗”的思路 |
| **US20250299791A1** | Artificial intelligence (AI)-driven mixed-initiative dialogue digital medical assistant | Quantum AI LLC | 2025-09-25 | RAG embedding + 医疗助理 + 记录/行政任务；与“患者资料检索 + Agent + 文书”接近 |
| **US20260024637A1** | AI Clinical Engine: System for Aggregating Medical Docs to Optimize Consult Preparation and Findings | Fuse Oncology | 2026-01-22 | 聚合多来源医疗文档 + 检索 + 生成 HPI 摘要 + 医生验证；与“患者资料 Wiki/患者数据聚合”接近 |
| **WO2026017623A1** | Computer system and method for generating an output based on medical data | Fresenius Medical Care Deutschland GmbH | 2026-01-22 | 用 LLM 处理医疗数据、处理超长 prompt token 限制；与“医疗数据→LLM 输出”接近 |
| **CN121331497A** | Medical drug knowledge RAG optimization method based on Trie tree（基于 Trie 树的医疗药品知识 RAG 优化方法） | 遵义医科大学 | 2026-01-13 | 医疗 RAG 优化（术语 Trie + 语义检索 + 引用 + 一致性校验）；与“指南/药品知识检索和可溯源”接近 |
| **US12541620B2** | Prompt-based language models for generating multi-modal electronic records | University of Illinois System | 2026-02-03 | EHR 生成模型（摘要显示重点是隐私保护合成 EHR 的训练）；与“EHR 生成”相关，但不是本方案的 RAG 检索架构 |

### 4.1 专利层面的判断

- **没有检索到**“SAG-Wiki + DSH + NInfer + 患者/习惯/指南三库 + 三类任务”的完全相同专利。
- 但专利布局已经覆盖：
  - 多智能体 + 医学知识库 + 病历生成（CN120708790A）；
  - 大模型 + 双通道检索 + 诊断/治疗（CN122050861A）；
  - RAG + 医疗助理（US20250299791A1）；
  - 医疗文档聚合 + HPI 摘要（US20260024637A1）；
  - LLM 医疗数据输出/长 prompt 处理（WO2026017623A1）；
  - 医疗领域 RAG 优化（CN121331497A）。
- 这些专利/申请说明该领域**不是空白**。通用“用 LLM + RAG 生成病历/诊断/治疗计划”很难主张新颖性；需要落到具体技术特征和效果。
- 本方案可能的差异化技术点：
  - **时间语义**：`event_time`/`as_of`、只允许使用记录时点之前的资料、生成后时间回查；
  - **多知识源冲突优先级**：患者事实、院内习惯、指南/标准、模板默认之间的优先级；
  - **来源追溯/一致性校验**：患者片段、规则、指南编码与生成结论的对应关系，冲突检测；
  - **院内习惯 Wiki 与指南/质控 Wiki 的分离**；
  - **本地小模型、无工具预注入、上下文预算下的分节检索**；
  - **术前/文书安全护栏**（无术式不得推断、统一术式、后验检查）。
- 但其中**时间语义和冲突校验在本项目当前实现里尚未完整落地**（患者 SAG 还没有 `event_time`/`as_of`，已出现 C1/C2 首程时间链问题）。这意味着“差异化”更多是方向，不是已经形成的技术效果。
- 正式申请/商业化前，必须做**查新 + FTO（自由实施）**；需要 Incopat/Derwent/CNIPA 等专业库和权利要求逐项比对。本报告只做公开初步检索，不构成法律意见。

---

## 五、与本项目方案的逐项对照

| 本项目要素 | 公开对应物 | 判断 |
|---|---|---|
| 患者资料做成 SAG-Wiki，由 Agent 按需检索 | PLOS 2025 本地 Qwen3-235B RAG 读取结构化患者数据/内部文档；US20250299791A1 RAG 医疗助理；US20260024637A1 医疗文档聚合 | **概念已有**；本项目“字段级 Markdown Wiki + 本地小模型”是工程实现，不是全新概念 |
| 院内诊断习惯独立 Wiki | 本项目自建；公开文献/专利中有“医学知识库/规则库”，但未检索到“院内诊断习惯 Wiki”这一特定命名/架构 | 有一定场景特异性；是否构成技术创新要看实现与效果 |
| 指南/共识/质控知识 Wiki | 医学 RAG、指南抽取、CN121331497A 药品 RAG、CN122050861A 中医知识图谱/检索 | **概念已有**；本项目把数据库指南/共识/质控条目做成 323 页 Wiki 是具体实现 |
| DSH 多轮检索/Agent | MedAgentBench、EHRAgent、Agentic AI 综述；DSH 为通用 Agent 框架 | 通用 Agent 技术；医疗应用有新意但非基础方法创新 |
| NInfer-Qwen4 本地小模型 | PLOS 2025 已在医院本地部署 Qwen3-235B；NInfer 是通用推理引擎 | 本地模型本身不新；小模型+低资源是工程选择，需临床验证 |
| 诊断/治疗计划/病历记录三任务一体 | 现有商业产品多为点方案；中国厂商有“病历生成 + CDS + 质控”组合，但未公开本项目的三库/本地 Agent 架构 | **一体化组合是差异点**，但缺少公开验证；最接近的已发表系统是 PLOS 2025 的 EHR RAG 助手（不是三任务全链路） |
| 时间一致性/防“未来资料” | 本项目目前是问题；通用 RAG 文献中时间是已知挑战，但未检索到直接对应专利 | 这是当前最值得补强的技术点；若实现，可能形成差异化 |
| 来源追溯/冲突优先级/护栏 | 专利 CN121331497A 等提到引用/一致性；本项目有工程护栏 | 有工程价值；是否可专利取决于具体技术特征与效果 |

---

## 六、结论与建议

### 6.1 成熟软件

- **有**：环境/语音病历、医生端 CDS/医学文献 RAG、中国医院 AI 病历生成/质控产品。
- **没有**：未检索到与本方案完全一致的三库分离 + 本地模型 + 诊断/诊疗计划/病历全链路商用产品。
- 本项目更接近“自建临床 AI 原型/本地化集成”，不是采购现成产品即可获得的能力。

### 6.2 论文

- **相关论文很多**；最强对照是 PLOS Digital Health 2025 的“医院内本地 Qwen3-235B + RAG 接入 Epic”真实部署。
- **没有**检索到以 SAG-Wiki + DSH + NInfer 为对象的论文。
- 当前 5 例 + 用户验收更适合做**实施报告/案例研究**；要投高质量论文，需要：
  - 更大样本、多中心/多病种；
  - 与全量资料、无 RAG、商用基线等对照；
  - 时间一致性、事实一致性、完整性、成本、人工修改量等客观指标；
  - 前瞻性验证与医生盲评。

### 6.3 专利

- **有大量相邻专利**，未检索到完全一致专利；不代表可以自由实施。
- 若考虑申请专利，建议不要把重点放在“用 LLM/RAG 写病历”本身，而是聚焦具体技术问题：
  - 医疗记录时间语义与 `as_of` 检索；
  - 多源规则冲突的优先级与一致性校验；
  - 患者片段/规则/指南来源的可追溯生成与后验验证；
  - 本地小模型在上下文/成本约束下的分节检索与无工具预注入。
- 申请前应做正式查新/FTO，重点关注 CN120708790A、CN122050861A、US20250299791A1、US20260024637A1、WO2026017623A1、CN121331497A 等的权利要求。
- 以上不构成法律意见。

---

## 七、方法与局限

- 检索来源：公开 Web、GitHub、PubMed/EuropePMC、ACL Anthology、AAAI、NEJM AI、Patsnap/Google Patents、厂商官网。
- 检索日期：2026-12-18。
- 检索限制：
  - 未使用 CNIPA 官方库、Incopat、Derwent、Patentscope 等专业库做完整同族/法律状态检索；
  - 未做权利要求逐项比对/侵权分析；
  - 未做系统综述/PRISMA 筛选；
  - 部分厂商页面为宣传材料，数据未经独立验证；
  - 部分论文为预印本或厂商网页；
  - “未检索到”不等于不存在，需正式查新/FTO 后再下结论。

---

## 八、主要来源

**软件/产品**

- Microsoft Dragon Copilot：https://news.microsoft.com/source/2025/03/03/microsoft-dragon-copilot-provides-the-healthcare-industrys-first-unified-voice-ai-assistant-that-enables-clinicians-to-streamline-clinical-documentation-surface-information-and-automate-task
- OpenEvidence：https://www.openevidence.com/announcements/openevidence-the-fastest-growing-application-for-physicians-in-history-announces-dollar210-million-round-at-dollar35-billion-valuation
- UpToDate Expert AI：https://www.wolterskluwer.com/en-gb/news/uptodate-expert-ai-genai-clinical-decision-support
- ClinicalKey AI：https://elsevierresources.com/clinicalkey-ai/adoption-kit/what-makes-clinicalkey-ai-so-effective/
- Glass Health：https://glass.health/
- 讯飞医疗 AI 病历生成系统：https://www.xunfeihealthcare.com/cht/news/181/1072.html
- 森亿智能病历生成式语言模型/智能体：https://www.synyi.com/media/news-detail?id=246
- SAG-Wiki 仓库：https://github.com/Zleap-AI/SAG-Wiki
- NInfer-all 仓库：https://github.com/spk-c/ninfer-all-rtx4090

**论文**

- PLOS Digital Health 2025：https://journals.plos.org/digitalhealth/article?id=10.1371/journal.pdig.0001141
- 急诊病历 RAG 流水线：https://www.tandfonline.com/doi/full/10.1080/08839514.2025.2519169
- AI 文档系统系统综述：https://pubmed.ncbi.nlm.nih.gov/39966286/
- AI 病历质量评价：https://pubmed.ncbi.nlm.nih.gov/41955894/
- MIRAGE：https://aclanthology.org/2024.findings-acl.372.pdf
- MedAgentBench：https://ai.nejm.org/doi/full/10.1056/AIdbp2500144
- EHRAgent：https://aclanthology.org/2024.emnlp-main.1245.pdf
- 医疗 RAG 综述：https://link.springer.com/article/10.1007/s00521-025-11666-9
- Agentic AI in medicine：https://arxiv.org/html/2607.25489
- Retrieval-Based Diagnostic Decision Support：https://pubmed.ncbi.nlm.nih.gov/38896468/
- 指南信息抽取（ESC365）：https://esc365.escardio.org/journal/89003

**专利**

- CN120708790A：https://patents.google.com/patent/CN120708790A/en
- CN122050861A：https://patents.google.com/patent/CN122050861A/zh
- US20250299791A1：https://patents.google.com/patent/US20250299791A1
- US20260024637A1：https://patents.google.com/patent/US20260024637A1/en
- WO2026017623A1：https://patents.google.com/patent/WO2026017623A1
- CN121331497A：https://patents.google.com/patent/CN121331497A/zh
- US12541620B2：https://patents.google.com/patent/US12541620B2
