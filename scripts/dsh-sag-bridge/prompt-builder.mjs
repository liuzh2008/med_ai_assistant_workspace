/**
 * 将 MedAI 生产 Prompt 模板转换为 DSH + SAG-Wiki 任务提示。
 *
 * 任务规则来自 T0 冻结的 24 个目标；任务类型与最小输入类别从
 * target-catalog.json 读取。患者资料仍由 SAG MCP 检索；I1 只补最小任务上下文，
 * 不把旧 objective/daily 原文整体塞进初始消息。
 */

import fs from 'node:fs';

const CATALOG = JSON.parse(fs.readFileSync(new URL('./target-catalog.json', import.meta.url), 'utf8'));
const MAX_TASK_CONTEXT_CHARS = 8000;

const WRITE_POLICY = `【最高优先级：资料获取与工具边界】
1. 你是 DSH 中的临床任务代理。先调用 skill 工具加载 sag-wiki-retrieval 技能，再按本任务授权调用 SAG MCP 工具。
2. 只允许使用 skill 工具和本任务授权的 mcp__sag-* 工具。禁止调用 read/write/edit/pwsh/glob/grep/web_search/subagent 等工具；禁止直接读取 /srv/sag-wiki 下的原文件、禁止联网、禁止写文件。
3. 患者资料只能通过 SAG-Wiki 患者 MCP 工具获取。患者资料根目录为：
   PATIENT_ROOT
   - 如需确认目录，mcp__sag-patient__folders 的 path 也必须是上述患者根目录；不要遍历 KB 根目录或其他患者目录。
   - 每次 mcp__sag-patient__search 必须传 paths: ["PATIENT_ROOT"]，且 mode 必须为 "fast"；不得在 KB 根目录、其他患者目录或其他病例上检索。
4. 按需多次检索，但不得检索无关资料；同时遵守本任务指定的库范围与最低检索要求。
5. 输出中使用「当前病例」指代患者；禁止输出患者姓名、身份证号、电话、住址、病案号、住院号、内部 patient_id、绝对文件路径或检索日志。禁止输出思考过程、代码围栏或“以下是”。最终内容直接作为回复输出，不要写文件。

`;

const DIAGNOSIS_RULES = `【本任务额外规则】
- 院内诊断习惯是唯一需要检索的外部知识，只能通过 mcp__sag-habits__folders / mcp__sag-habits__search 获取；search 必须 mode: "fast"。
- 本任务不检索诊断标准/指南，禁止调用 mcp__sag-guidelines__*；诊断标准由你自身知识提供。
- 至少完成一次患者资料检索和一次院内诊断习惯检索。
- 按下方模板输出《诊断分析》正文；正文后另起以下标题，输出简洁的习惯采用审计（仅供人工复核，不属于诊断分析正文）：
## 附：院内诊断习惯检索与采用审计（仅供人工复核，不属于诊断分析正文）
审计用表格列出：规则名 | 类别 | 是否采用 | 用于哪条诊断/判断 | 采用或不采用理由；并写明患者资料内部冲突与取舍。不要输出检索日志或路径。

【诊断分析模板】
`;

const DIAGNOSIS_FINAL = `【最后再次强调】患者资料只能通过 SAG 患者 MCP 检索，每次 patient search 必须传患者根目录和 mode:"fast"；至少检索一次患者资料和一次院内习惯；不要调用指南库；不要读本地文件或写文件；不要在输出中出现患者标识或路径。`;

const TREATMENT_RULES = `【本任务额外规则】
- 指南/共识/质控知识是本次需要检索的外部知识，只能通过 mcp__sag-guidelines__folders / mcp__sag-guidelines__search 获取；search 必须 mode: "fast"；不得调用 mcp__sag-habits__*。
- 至少完成一次患者资料检索和一次指南/共识/质控知识检索。
- 患者资料应覆盖当前诊断、长期/临时医嘱、检验/检查、手术/操作、病历/病程记录等；以 SAG 实际资料为准。
- 如果患者资料中没有上次诊疗计划或 AI 质控结果，按模板要求写“资料未提供/不适用”，不要编造，也不要通过其他系统或接口补取。
- 按下方模板输出《诊疗计划表》正文；正文后另起以下标题，输出简洁的指南/质控知识检索与引用说明（仅供人工复核，不属于诊疗计划正文）：
## 附：指南/共识/质控知识检索与引用说明（仅供人工复核，不属于诊疗计划正文）
简要列出主要检索主题、采用的指标编码/参考来源、重要冲突和【需临床复核】点；不要输出路径、患者标识或逐条工具调用参数。

【指南/共识/质控知识使用规则】
- 你通过 SAG 检索到的页面是本院数据库知识条目/评估规则，不是指南/共识全文。
- 可引用指标编码、知识来源、参考来源；不得编造未检索到的指南推荐、推荐级别、研究或来源。
- 条目与患者资料/最新版原文冲突时，标注冲突与【需临床复核】，不要把条目伪装成指南全文。
- 条目只提供知识依据；诊断、医嘱、护理级别、手术/操作和用药仍必须结合患者当前资料核对，不得编造已执行或未执行的治疗。

【诊疗计划表模板】
`;

const TREATMENT_FINAL = `【最后再次强调】患者资料只能通过 SAG 患者 MCP 检索，指南/共识/质控知识只能通过 SAG 指南库检索；两类检索都必须至少一次且 mode:"fast"；不要调用习惯库；不要读本地文件或写文件；不要在输出中出现患者标识或路径。`;

const RECORD_GUARD = `【本次病历生成安全护栏（优先于模板）】
1. 记录时点优先使用患者资料中对应文书的记录时间（如入院记录基本信息中的记录时间）；资料未提供时按模板标注“资料未提供，待补充”，不得自行推定或取整。
2. 不得将记录时点之后发生的检查、手术、用药、结果写入本次记录。检索结果路径的日期段和资料中的 event_time/available_at 用于判断时点；必要时用 paths 限定到相应日期目录。记录时点无法确定时，不要为迁就资料改写时点，相关处标注“待补充”。
3. 只使用患者资料中明确提供的诊断、数值、日期、用药、检查、手术、既往史；缺失时写“资料未提供，待补充”，禁止推测或补写。
4. 输入没有拟施手术名称、手术记录或相关手术操作医嘱时，术前讨论记录/术前小结的“拟手术名称（包括植入物使用意见）”“拟施手术名称和方式”“麻醉方案”“拟施麻醉方式”等必须写“资料未提供，待补充”，不得根据模板中的“局麻”或植入物提示推断术式，不得编造手术步骤、植入物、麻醉方案或替代方案。
5. 不得把未明确分型/分期的诊断写成确定分型（如“2型糖尿病”“永久性房颤”）；按原文保留或标注“待核实”。
6. 本任务不检索指南/习惯库；只使用患者 SAG 资料。
`;

const RECORD_RULES = `【本任务额外规则】
- 至少完成一次患者资料检索；本任务禁止调用 mcp__sag-habits__* 和 mcp__sag-guidelines__*。
- 可参考的资料结构（以 SAG 实际检索结果为准）：EMR 文书、病历记录、检验报告、检查报告、医嘱、诊断、手术名称；文件路径含日期段，frontmatter 含 event_time/available_at。
- 按下方模板直接输出文书正文；不要输出附录、解释、思考过程、检索日志、文件路径或患者标识。

【文书模板】
`;

const RECORD_FINAL = `【最后再次强调】患者资料只能通过 SAG 患者 MCP 检索，每次 patient search 必须传患者根目录和 mode:"fast"；不要调用指南/习惯库；不要读本地文件或写文件；输出只包含文书正文，不得出现患者标识、路径或检索日志。`;

export const TARGET_CATALOG = CATALOG;
export const SUPPORTED_TEMPLATES = CATALOG.targets.map((t) => t.templateName);

function allowedFor(taskKind) {
  if (taskKind === 'diagnosis') return ['patient', 'habits'];
  if (taskKind === 'treatment') return ['patient', 'guidelines'];
  return ['patient'];
}

function requiredFor(taskKind) {
  if (taskKind === 'diagnosis') return { patient: 1, habits: 1, guidelines: 0 };
  if (taskKind === 'treatment') return { patient: 1, habits: 0, guidelines: 1 };
  return { patient: 1, habits: 0, guidelines: 0 };
}

/**
 * 解析请求中的任务。返回 null 表示不支持或参数不一致。
 */
export function resolveTask({ taskKind, docSlug, templateName }) {
  if (!templateName || typeof templateName !== 'string') return null;
  const target = CATALOG.targets.find((item) => item.templateName === templateName);
  if (!target || target.taskKind !== taskKind) return null;
  if (target.taskKind === 'record') {
    if (docSlug !== target.docSlug) return null;
  } else if (docSlug) {
    return null;
  }
  return {
    taskKind: target.taskKind,
    docSlug: target.docSlug,
    templateName: target.templateName,
    inputClass: target.inputClass,
    context: target.context,
    allowed: allowedFor(target.taskKind),
    required: requiredFor(target.taskKind),
  };
}

function normalizeTaskContext(task, taskContext) {
  if (task.inputClass !== 'I1') return '';
  const context = typeof taskContext === 'string' ? taskContext.trim() : '';
  if (!context) {
    throw new Error('缺少任务上下文');
  }
  if (context.length > MAX_TASK_CONTEXT_CHARS) {
    throw new Error(`任务上下文超过 ${MAX_TASK_CONTEXT_CHARS} 字符`);
  }
  return context;
}

/**
 * 构造 DSH 任务提示。
 */
export function buildPrompt(task, patientRoot, templateContent, taskContext = '') {
  if (!task) throw new Error('未识别的 DSH 任务');
  if (!patientRoot) throw new Error('缺少患者根目录');
  if (!templateContent || !String(templateContent).trim()) throw new Error('缺少模板正文');

  const access = WRITE_POLICY.replaceAll('PATIENT_ROOT', patientRoot);
  const template = String(templateContent).trim();
  const context = normalizeTaskContext(task, taskContext);
  const contextBlock = context ? `\n\n【当前任务上下文】\n${context}\n` : '';

  if (task.taskKind === 'diagnosis') {
    return `${access}你正在完成当前病例的《诊断分析》。\n\n${DIAGNOSIS_RULES}${template}${contextBlock}\n${DIAGNOSIS_FINAL}\n`;
  }
  if (task.taskKind === 'treatment') {
    return `${access}你正在完成当前病例的《诊疗计划分析》。\n\n${TREATMENT_RULES}${template}${contextBlock}\n${TREATMENT_FINAL}\n`;
  }
  if (task.taskKind === 'record') {
    const contextLabel = task.context || '请完成当前病例的本次文书。';
    return `${access}${contextLabel}\n\n${RECORD_RULES}${RECORD_GUARD}${template}${contextBlock}\n${RECORD_FINAL}\n`;
  }
  throw new Error(`未知任务类型: ${task.taskKind}`);
}
