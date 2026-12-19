import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { auditSession } from './session-audit.mjs';

function parseEnvFile(file) {
  const out = {};
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    out[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return out;
}

function readProxyToken(file, user) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const prefix = `${user}=`;
  const line = lines.find((l) => l.startsWith(prefix));
  if (!line) throw new Error('缺少 DSH llmproxy token');
  return line.slice(prefix.length);
}

function findNewestSession(root) {
  if (!fs.existsSync(root)) return null;
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.zstd')) files.push(p);
    }
  };
  walk(root);
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] || null;
}

function runProcess(command, args, options) {
  return new Promise((resolve) => {
    const {
      cwd, env, timeoutMs, detached = false, maxOutputBytes = 64 * 1024 * 1024,
    } = options;
    const child = spawn(command, args, {
      cwd,
      env,
      detached,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let outputBytes = 0;
    let timedOut = false;
    let outputLimitExceeded = false;
    let settled = false;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      killTree(child, detached);
    }, timeoutMs) : null;

    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, outputLimitExceeded, ...result });
    };
    child.on('error', (error) => settle({ error, code: null, signal: null }));
    child.stdout.on('data', (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        outputLimitExceeded = true;
        killTree(child, detached);
        return;
      }
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        outputLimitExceeded = true;
        killTree(child, detached);
        return;
      }
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code, signal) => settle({ code, signal }));
  });
}

function killTree(child, detached) {
  try {
    if (detached && child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
}

const DEFAULT_CONFIG = {
  dshBin: process.env.DSH_BIN || 'dsh',
  dshProfile: process.env.DSH_PROFILE || 'headless',
  dshSettingsFile: process.env.DSH_SETTINGS_FILE || '/srv/dsh-platform/users/u1/dsh-home/settings.yaml',
  dshProfilePatch: process.env.DSH_PROFILE_PATCH || '/srv/dsh-platform/users/u1/dsh-home/profiles/web/cordis.patch.yml',
  dshSkillSource: process.env.DSH_SKILL_SOURCE || '/srv/dsh-platform/users/u1/workspace/.dsh/skills/sag-wiki-retrieval',
  dshLlmProxyTokensFile: process.env.DSH_LLM_PROXY_TOKENS || '/srv/dsh-platform/gateway/.llmproxy-tokens',
  dshLlmProxyUser: process.env.DSH_LLM_PROXY_USER || 'u1',
  sagKeysEnvFile: process.env.SAG_KEYS_ENV || '/etc/sag-wiki/keys.env',
  runRoot: process.env.BRIDGE_RUN_ROOT || '/home/liuzh2008/dsh-sag-bridge-runs',
  timeoutMs: Number(process.env.BRIDGE_TIMEOUT_SECONDS || 900) * 1000,
  initTimeoutMs: Number(process.env.BRIDGE_INIT_TIMEOUT_SECONDS || 120) * 1000,
};

/**
 * 在隔离 DSH_HOME 中运行一次 DSH headless，并核对 SAG 工具使用。
 *
 * @param {{prompt: string, patientRoot: string, allowed: string[], required: Record<string, number>, config?: object}} input
 * @returns {Promise<{content: string, audit: object}>}
 */
export async function runDshSagGeneration({ prompt, patientRoot, allowed, required, config = {} }) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  if (!prompt || !patientRoot) throw new Error('缺少 DSH 提示或患者根目录');
  const sagKeys = parseEnvFile(cfg.sagKeysEnvFile);
  const proxyToken = readProxyToken(cfg.dshLlmProxyTokensFile, cfg.dshLlmProxyUser);

  await fsp.mkdir(cfg.runRoot, { recursive: true, mode: 0o700 });
  const runDir = await fsp.mkdtemp(path.join(cfg.runRoot, 'run-'));
  const dshHome = path.join(runDir, 'dsh-home');
  const workDir = path.join(runDir, 'work');
  const overlay = path.join(runDir, 'overlay.yml');
  try {
    await fsp.mkdir(dshHome, { recursive: true, mode: 0o700 });
    await fsp.mkdir(path.join(workDir, '.dsh', 'skills'), { recursive: true, mode: 0o700 });
    await fsp.cp(cfg.dshSkillSource, path.join(workDir, '.dsh', 'skills', 'sag-wiki-retrieval'), { recursive: true });

    const env = {
      ...process.env,
      ...sagKeys,
      MEDAI_LLMPROXY_TOKEN: proxyToken,
      DSH_HOME: dshHome,
    };

    const init = await runProcess(cfg.dshBin, ['--profile', cfg.dshProfile, '--help'], {
      cwd: workDir,
      env,
      timeoutMs: cfg.initTimeoutMs,
    });
    if (init.error || init.timedOut) {
      throw new Error(`DSH profile 初始化失败${init.error ? `: ${init.error.message}` : ''}`);
    }

    // 与测试期 runner 一致：先初始化 headless profile，再覆盖 settings 和 overlay。
    fs.copyFileSync(cfg.dshSettingsFile, path.join(dshHome, 'settings.yaml'));
    fs.copyFileSync(cfg.dshProfilePatch, overlay);

    const run = await runProcess(cfg.dshBin, ['--profile', cfg.dshProfile, '--patch', overlay, prompt], {
      cwd: workDir,
      env,
      timeoutMs: cfg.timeoutMs,
      detached: true,
    });
    if (run.error) throw new Error(`DSH 启动失败: ${run.error.message}`);
    if (run.timedOut) throw new Error(`DSH 执行超时（${Math.round(cfg.timeoutMs / 1000)}s）`);
    if (run.outputLimitExceeded) throw new Error('DSH 输出超过限制');
    if (run.code !== 0) throw new Error(`DSH 执行失败（exit=${run.code}）`);

    const sessionFile = findNewestSession(path.join(dshHome, 'sessions'));
    if (!sessionFile) throw new Error('DSH 未生成会话日志');
    const audit = auditSession({ sessionFile, patientRoot, allowed, required });
    const failedChecks = Object.entries(audit.checks).filter(([, ok]) => !ok).map(([name]) => name);
    if (failedChecks.length) throw new Error(`DSH 会话未通过 SAG 审计: ${failedChecks.join(',')}`);

    const content = run.stdout.trim();
    if (!content) throw new Error('DSH 最终回复为空');
    return { content, audit };
  } finally {
    await fsp.rm(runDir, { recursive: true, force: true });
  }
}

export { DEFAULT_CONFIG };
