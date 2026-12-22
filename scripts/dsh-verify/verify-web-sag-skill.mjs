/**
 * 隔离验证：DSH Web 实例从 <DSH_HOME>/skills 发现 sag-wiki-retrieval，
 * 在每任务临时 cwd 不含项目技能目录时，仍能加载技能并完成一次 SAG 诊断调用。
 *
 * 使用真实 DSH（隔离临时 home/端口）与真实 NInfer/SAG；不触碰 3083/3220/8081。
 * 患者 ID 与密钥只从环境变量读取，不输出；临时目录在结束时清理。
 *
 * 必需环境变量：NINFER_GATEWAY_KEY、SAG_PATIENT_KEY、SAG_HABITS_KEY、
 *   DSH_SAG_TEST_PATIENT_ID。
 * 可选：DSH_VERIFY_CHECKOUT、DSH_SAG_PROFILE、DSH_SKILL_SOURCE、
 *   SAG_WIKI_ROOT、SAG_PATIENT_KB_REL、DSH_INTEGRATION_TIMEOUT_MS。
 */
import { existsSync, mkdirSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DshProcessManager } from '../dsh-sag-bridge/dsh-process-manager.mjs';
import { DshWebClient } from '../dsh-sag-bridge/dsh-web-client.mjs';
import { DshSessionRuntime } from '../dsh-sag-bridge/session-runtime.mjs';
import { resolveTask, withEvidenceRequirement } from '../dsh-sag-bridge/task-catalog.mjs';
import { buildDshPrompt } from '../dsh-sag-bridge/prompt-adapter.mjs';
import { resolvePatientKbRoot, resolvePatientRoot } from '../dsh-sag-bridge/patient-root.mjs';
import { createServer } from 'node:net';

const checkout = process.env.DSH_VERIFY_CHECKOUT
  ?? 'C:/Users/Administrator/Documents/Qoder/2026-08-13/chat-1/deepseek-harness-dev';
const profilePatch = process.env.DSH_SAG_PROFILE
  ?? 'D:/medai-dev/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml';
const skillSource = process.env.DSH_SKILL_SOURCE
  ?? 'D:/medai-dev/dsh-platform/users/u1/workspace/.dsh/skills/sag-wiki-retrieval';
const sagWikiRoot = process.env.SAG_WIKI_ROOT ?? 'D:/medai-dev/sag-wiki';
const patientKbRel = process.env.SAG_PATIENT_KB_REL ?? 'instances/patient/kb';
const patientId = process.env.DSH_SAG_TEST_PATIENT_ID;
const timeoutMs = Number(process.env.DSH_INTEGRATION_TIMEOUT_MS ?? 240_000);

for (const [name, value] of Object.entries({
  NINFER_GATEWAY_KEY: process.env.NINFER_GATEWAY_KEY,
  SAG_PATIENT_KEY: process.env.SAG_PATIENT_KEY,
  SAG_HABITS_KEY: process.env.SAG_HABITS_KEY,
  DSH_SAG_TEST_PATIENT_ID: patientId,
})) {
  if (!value) throw new Error(`缺少环境变量 ${name}`);
}
if (!existsSync(join(checkout, 'apps', 'cli', 'lib', 'bin.js'))) throw new Error('DSH 编译入口不存在');
if (!existsSync(profilePatch)) throw new Error('SAG profile 不存在');
if (!existsSync(skillSource)) throw new Error('源技能目录不存在');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const root = mkdtempSync(join(tmpdir(), 'dsh-web-sag-skill-'));
const home = join(root, 'home');
const work = join(root, 'work');
const manager = new DshProcessManager({
  checkout,
  patchPath: profilePatch,
  logger: {
    info: () => {},
    warn: (...args) => console.error('[dsh-warn]', ...args),
    error: (...args) => console.error('[dsh-error]', ...args),
  },
});

try {
  mkdirSync(join(home, 'skills'), { recursive: true });
  mkdirSync(work, { recursive: true });
  const projectSkillInWork = join(work, '.dsh', 'skills', 'sag-wiki-retrieval');
  if (existsSync(projectSkillInWork)) throw new Error('验证工作区不应预置项目技能');
  cpSync(skillSource, join(home, 'skills', 'sag-wiki-retrieval'), { recursive: true });

  const port = await freePort();
  const track = await manager.start({ id: 'skill-a', home, port });
  const client = new DshWebClient({ launchUrl: track.url });
  await client.authenticate();
  const runtime = new DshSessionRuntime({ client, timeoutMs });

  const task = withEvidenceRequirement(resolveTask({
    taskKind: 'diagnosis',
    templateName: '诊断分析',
    retrievalMode: 'B',
  }), null);
  if (!task) throw new Error('无法解析诊断分析任务');
  const patientKbRoot = resolvePatientKbRoot({ sagWikiRoot, patientKbRel });
  const patientRoot = resolvePatientRoot(patientKbRoot, patientId);
  const prompt = buildDshPrompt({
    task,
    patientRoot,
    templateContent: '请根据患者资料完成诊断分析，输出诊断列表、数据冲突点、下一步建议、删除建议四段。',
    retrievalMode: 'B',
    evidencePack: null,
    history: [],
  });

  const result = await runtime.execute({
    prompt,
    cwd: work,
    allowed: task.allowed,
    required: task.required,
    patientRoot,
  });

  const homeSkillExists = existsSync(join(home, 'skills', 'sag-wiki-retrieval', 'SKILL.md'));
  const workspaceSkillExists = existsSync(projectSkillInWork);
  const failedChecks = result.audit?.failedChecks ?? [];
  const skillNames = result.audit?.skillNames ?? [];
  const pass = homeSkillExists
    && !workspaceSkillExists
    && result.audit?.checks?.skillLoaded === true
    && failedChecks.length === 0
    && skillNames.includes('sag-wiki-retrieval');
  console.log(JSON.stringify({
    pass,
    sessionId: result.sessionId,
    contentLength: result.content.length,
    durationMs: result.durationMs,
    turnEndReason: result.turnEndReason,
    auditSource: result.audit?.source ?? null,
    checks: result.audit?.checks ?? null,
    failedChecks,
    toolCallCounts: result.audit?.toolCallCounts ?? null,
    skillNames,
    homeSkillExists,
    workspaceSkillExists,
  }, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  try { await manager.stopAll(); } catch { /* ignore */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}
