/**
 * 分册 06 / P0-1：DSH systemd 实例生命周期适配器。
 *
 * 只管理模板单元 medai-dsh-web@<id>.service 的启停与状态；角色和领路由
 * DSHInstancePool / HotStandbySwitchController 负责。每个实例由包装脚本
 * systemd-dsh-instance.mjs 启动 DSH Web，bootstrap token 只写入 0600 的
 * runtime 状态文件，不进入 lifecycle-state.json，也不由本模块打印。
 *
 * 状态文件（持久）：实例元数据、角色、端口/ID 分配游标；不含 token/URL。
 * runtime 状态（/run 下，重建）：每个实例的 bootstrap URL/token。
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { existsSync } from 'node:fs';
import * as fsp from 'node:fs/promises';

const execFileAsync = promisify(execFile);

const DEFAULT_STATE_FILE = '/srv/dsh-sag/state/lifecycle-state.json';
const DEFAULT_RUNTIME_DIR = '/run/medai-dsh';
const DEFAULT_INSTANCE_ROOT = '/srv/dsh-sag/instances';
const DEFAULT_UNIT_PREFIX = 'medai-dsh-web';
const DEFAULT_DSH_BIN = '/usr/local/bin/dsh';
const DEFAULT_HELPER_PATH = '/usr/local/libexec/medai-dsh-control';
const DEFAULT_PORT_START = 3131;
const DEFAULT_PORT_END = 3199;
const DEFAULT_START_TIMEOUT_MS = 60_000;
const DEFAULT_POLL_MS = 200;
const VALID_ID = /^[A-Za-z0-9_.:-]+$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function redactToken(text) {
  return String(text ?? '').replace(/token=[^&\s"'<>]+/g, 'token=[redacted]');
}

function positiveInteger(value, fallback, field) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`${field} 必须为正整数，当前值: ${value}`);
  }
  return number;
}

function parseEnvFile(text) {
  const values = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index <= 0) continue;
    values[line.slice(0, index)] = line.slice(index + 1);
  }
  return values;
}

function capList(list, max = 200) {
  const value = Array.isArray(list) ? list : [];
  return value.length > max ? value.slice(value.length - max) : value;
}

function portOf(instance) {
  if (Number.isInteger(instance.port) && instance.port > 0) return instance.port;
  if (instance.url) {
    try {
      const parsed = new URL(instance.url);
      if (parsed.port) return Number(parsed.port);
    } catch { /* fall through */ }
  }
  return null;
}

function validateInstances(raw, { portStart, portEnd }) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('实例列表不能为空');
  const ids = new Set();
  const ports = new Set();
  const homes = new Set();
  const pairs = new Map();
  const instances = raw.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`实例 #${index} 格式不正确`);
    const id = String(item.id ?? '').trim();
    const role = String(item.role ?? '').trim().toLowerCase();
    const pairId = String(item.pairId ?? '').trim();
    const home = item.home === undefined || item.home === null || String(item.home).trim() === ''
      ? null
      : path.resolve(String(item.home));
    const port = Number(item.port);
    if (!id || !VALID_ID.test(id)) throw new Error(`实例 #${index} 的 id 不合法: ${id}`);
    if (!pairId) throw new Error(`实例 ${id} 缺少 pairId`);
    if (role !== 'active' && role !== 'standby') throw new Error(`实例 ${id} 的 role 只能是 active 或 standby`);
    if (!Number.isInteger(port) || port < portStart || port > portEnd) {
      throw new Error(`实例 ${id} 的端口必须在 ${portStart}-${portEnd} 内，当前值: ${item.port}`);
    }
    if (ids.has(id)) throw new Error(`实例 id 重复: ${id}`);
    if (ports.has(port)) throw new Error(`实例端口重复: ${id}`);
    if (home !== null) {
      if (homes.has(home)) throw new Error(`同一 DSH_HOME 不能给多个实例使用: ${home}`);
      homes.add(home);
    }
    ids.add(id);
    ports.add(port);
    if (!pairs.has(pairId)) pairs.set(pairId, []);
    pairs.get(pairId).push({ id, role, home });
    return {
      ...item,
      id,
      role,
      pairId,
      port,
      home,
    };
  });
  for (const [pairId, members] of pairs) {
    const active = members.filter((item) => item.role === 'active');
    const standby = members.filter((item) => item.role === 'standby');
    if (members.length !== 2 || active.length !== 1 || standby.length !== 1) {
      throw new Error(`配对 ${pairId} 必须恰好包含 1 个 active 和 1 个 standby`);
    }
    if (active[0].home && active[0].home === standby[0].home) {
      throw new Error(`配对 ${pairId} 的 A/B 不能共享 DSH_HOME`);
    }
  }
  return instances;
}

function metadataOf(instance) {
  const port = portOf(instance);
  if (!Number.isInteger(port)) throw new Error(`实例 ${instance?.id ?? '?'} 缺少端口`);
  return {
    id: String(instance.id),
    role: String(instance.role).toLowerCase(),
    pairId: String(instance.pairId),
    port,
    home: instance.home === undefined || instance.home === null ? null : path.resolve(String(instance.home)),
  };
}

async function defaultRunSystemctl({ sudo, helperPath }, action, unit) {
  const file = sudo ? 'sudo' : helperPath;
  const args = sudo ? ['-n', helperPath, action, unit] : [action, unit];
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return { code: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
  } catch (error) {
    return {
      code: Number.isInteger(error.code) ? error.code : 1,
      stdout: String(error.stdout ?? ''),
      stderr: String(error.stderr ?? error.message ?? ''),
    };
  }
}

async function writeFileAtomic(file, content, mode = 0o600) {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(temp, content, { mode });
  await fsp.chmod(temp, mode);
  await fsp.rename(temp, file);
}

function instanceEnv(instance, options) {
  const lines = [
    `DSH_INSTANCE_ID=${instance.id}`,
    `DSH_HOME=${instance.home}`,
    `DSH_PORT=${instance.port}`,
    `DSH_PROFILE=${options.profile}`,
    `DSH_PROFILE_PATCH=${options.profilePatch ?? ''}`,
    `DSH_BIN=${options.dshBin}`,
    `DSH_HOST=${options.host}`,
    `DSH_RUNTIME_STATE_DIR=${options.runtimeDir}`,
    'DSH_PERMISSION_MODE=danger-full-access',
    'DSH_TELEMETRY_DISABLED=1',
  ];
  for (const line of lines) {
    if (/[\r\n]/.test(line)) throw new Error('实例环境变量不能包含换行');
  }
  return `${lines.join('\n')}\n`;
}

export class SystemdInstanceLifecycle {
  /**
   * @param {{
   *   initialInstances?: Array<object>|null,
   *   stateFile?: string, runtimeDir?: string, instanceRoot?: string,
   *   templateHome?: string|null, profilePatch?: string|null, dshBin?: string,
   *   profile?: string, host?: string, unitPrefix?: string,
   *   helperPath?: string, sudo?: boolean,
   *   portStart?: number, portEnd?: number,
   *   startupTimeoutMs?: number, pollIntervalMs?: number,
   *   runSystemctl?: (action: string, unit: string) => Promise<{code:number,stdout:string,stderr:string}>,
   *   logger?: Pick<Console,'info'|'warn'|'error'>, sleepImpl?: (ms:number)=>Promise<void>,
   * }} options
   */
  constructor({
    initialInstances = null,
    stateFile = DEFAULT_STATE_FILE,
    runtimeDir = DEFAULT_RUNTIME_DIR,
    instanceRoot = DEFAULT_INSTANCE_ROOT,
    templateHome = null,
    profilePatch = null,
    dshBin = DEFAULT_DSH_BIN,
    profile = 'web',
    host = '127.0.0.1',
    unitPrefix = DEFAULT_UNIT_PREFIX,
    helperPath = DEFAULT_HELPER_PATH,
    sudo = true,
    portStart = DEFAULT_PORT_START,
    portEnd = DEFAULT_PORT_END,
    startupTimeoutMs = DEFAULT_START_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_MS,
    runSystemctl = null,
    logger = console,
    sleepImpl = sleep,
  } = {}) {
    if (!Number.isInteger(portStart) || !Number.isInteger(portEnd) || portStart < 1 || portEnd > 65535 || portStart > portEnd) {
      throw new Error('端口范围不合法');
    }
    if (!stateFile || !runtimeDir || !instanceRoot) throw new Error('systemd 生命周期缺少状态/运行时/实例目录');
    if (!VALID_ID.test(unitPrefix)) throw new Error(`unitPrefix 不合法: ${unitPrefix}`);
    this.stateFile = path.resolve(stateFile);
    this.runtimeDir = path.resolve(runtimeDir);
    this.instanceRoot = path.resolve(instanceRoot);
    this.templateHome = templateHome ? path.resolve(templateHome) : null;
    this.profilePatch = profilePatch ? path.resolve(profilePatch) : null;
    this.dshBin = dshBin;
    this.profile = profile;
    this.host = host;
    this.unitPrefix = unitPrefix;
    this.helperPath = helperPath;
    this.sudo = sudo;
    this.portStart = portStart;
    this.portEnd = portEnd;
    this.startupTimeoutMs = startupTimeoutMs;
    this.pollIntervalMs = pollIntervalMs;
    this.logger = logger;
    this.sleepImpl = sleepImpl;
    this.initialInstances = initialInstances;
    this._runSystemctl = runSystemctl
      ?? ((action, unit) => defaultRunSystemctl({ sudo: this.sudo, helperPath: this.helperPath }, action, unit));
    this._state = null;
    this._urls = new Map();
    this._lock = Promise.resolve();
    this.processes = {
      stop: (instanceOrId) => this.stop(instanceOrId),
      isRunning: (instanceOrId) => this.isRunning(instanceOrId),
    };
  }

  _serialize(task) {
    const run = this._lock.then(task, task);
    this._lock = run.then(() => undefined, () => undefined);
    return run;
  }

  unitOf(id) {
    return `${this.unitPrefix}@${id}.service`;
  }

  _runtimeFile(id) {
    return path.join(this.runtimeDir, `${id}.runtime.json`);
  }

  _envFile(id) {
    return path.join(this.runtimeDir, `${id}.env`);
  }

  async _loadOrInitState() {
    try {
      const raw = await fsp.readFile(this.stateFile, 'utf8');
      const parsed = JSON.parse(raw);
      const instances = validateInstances(parsed.instances, { portStart: this.portStart, portEnd: this.portEnd });
      const nextPort = Number(parsed.nextPort);
      const nextSeq = Number(parsed.nextSeq);
      if (!Number.isInteger(nextPort) || nextPort < this.portStart || nextPort > this.portEnd) {
        throw new Error('状态文件 nextPort 不在端口范围内');
      }
      if (!Number.isInteger(nextSeq) || nextSeq < 1) throw new Error('状态文件 nextSeq 不合法');
      this._state = {
        version: 1,
        instances,
        nextPort,
        nextSeq,
        orphans: capList(parsed.orphans),
        retired: capList(parsed.retired),
      };
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    if (!Array.isArray(this.initialInstances) || this.initialInstances.length === 0) {
      throw new Error(`生命周期状态不存在且未配置初始实例: ${this.stateFile}`);
    }
    const instances = validateInstances(
      this.initialInstances.map((item) => ({
        ...item,
        home: item.home ? path.resolve(String(item.home)) : path.join(this.instanceRoot, String(item.id)),
      })),
      { portStart: this.portStart, portEnd: this.portEnd },
    );
    const maxPort = Math.max(...instances.map((item) => item.port));
    this._state = {
      version: 1,
      instances,
      nextPort: maxPort >= this.portEnd ? this.portStart : maxPort + 1,
      nextSeq: 1,
      orphans: [],
      retired: [],
    };
    await this._saveState();
  }

  async _saveState() {
    if (!this._state) throw new Error('生命周期状态尚未初始化');
    const payload = {
      version: 1,
      instances: this._state.instances.map((item) => ({
        id: item.id,
        role: item.role,
        pairId: item.pairId,
        port: item.port,
        home: item.home,
      })),
      nextPort: this._state.nextPort,
      nextSeq: this._state.nextSeq,
      orphans: capList(this._state.orphans),
      retired: capList(this._state.retired),
    };
    await writeFileAtomic(this.stateFile, `${JSON.stringify(payload, null, 2)}\n`, 0o600);
  }

  async _reconcileOrphans() {
    if (!this._state) return false;
    let changed = false;
    const stateIds = new Set(this._state.instances.map((item) => item.id));
    const retiredIds = new Set((this._state.retired ?? []).map((item) => item.id));
    const previousOrphans = Array.isArray(this._state.orphans) ? this._state.orphans : [];
    const orphans = previousOrphans.filter((item) => !retiredIds.has(item.id));
    if (orphans.length !== previousOrphans.length) changed = true;
    const addOrphan = (record) => {
      if (!orphans.some((item) => item.id === record.id && (item.home ?? null) === (record.home ?? null))) {
        orphans.push(record);
        changed = true;
      }
    };
    const envFiles = await fsp.readdir(this.runtimeDir).catch(() => []);
    for (const name of envFiles) {
      if (!name.endsWith('.env')) continue;
      const id = name.slice(0, -4);
      if (!id || stateIds.has(id)) continue;
      const envPath = path.join(this.runtimeDir, name);
      let env = {};
      try { env = parseEnvFile(await fsp.readFile(envPath, 'utf8')); } catch { /* ignore */ }
      let running = null;
      try { running = await this.isRunning(id); } catch { running = null; }
      if (running === true) {
        const stopResult = await this._runAction('stop', id);
        if (stopResult.code !== 0) throw new Error(`状态外实例 ${id} 停止失败`);
        const after = await this.isRunning(id).catch(() => null);
        if (after !== false) throw new Error(`状态外实例 ${id} 未确认停止`);
      } else if (running === null) {
        const stopResult = await this._runAction('stop', id);
        if (stopResult.code !== 0) throw new Error(`无法确认状态外实例 ${id} 的状态`);
      }
      await fsp.rm(this._runtimeFile(id), { force: true });
      await fsp.rm(envPath, { force: true });
      const match = /-s(\d+)$/.exec(id);
      if (match) this._state.nextSeq = Math.max(this._state.nextSeq, Number(match[1]) + 1);
      const port = Number(env.DSH_PORT);
      if (Number.isInteger(port) && port >= this.portStart && port <= this.portEnd) {
        this._state.nextPort = port >= this.portEnd ? this.portStart : port + 1;
      }
      if (!retiredIds.has(id)) {
        addOrphan({
          id,
          home: env.DSH_HOME ?? null,
          port: Number.isInteger(port) ? port : null,
          detectedAt: new Date().toISOString(),
          action: 'stale-env-cleaned',
        });
      }
      changed = true;
    }
    const dirs = await fsp.readdir(this.instanceRoot).catch(() => []);
    for (const name of dirs) {
      if (stateIds.has(name) || retiredIds.has(name)) continue;
      const match = /-s(\d+)$/.exec(name);
      if (!match) continue;
      const full = path.join(this.instanceRoot, name);
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const exists = orphans.some((item) => item.id === name && (item.home ?? null) === full);
      if (!exists) {
        addOrphan({
          id: name,
          home: full,
          port: null,
          detectedAt: new Date().toISOString(),
          action: 'orphan-home-marked',
        });
      }
      this._state.nextSeq = Math.max(this._state.nextSeq, Number(match[1]) + 1);
      changed = true;
    }
    if (orphans.length !== (this._state.orphans?.length ?? 0)) changed = true;
    this._state.orphans = capList(orphans);
    if (changed) await this._saveState();
    return changed;
  }

  async _ensureDir(dir, mode = 0o700) {
    await fsp.mkdir(dir, { recursive: true, mode });
    return dir;
  }

  async _ensureHome(instance, { fresh = false } = {}) {
    if (!instance.home) throw new Error(`实例 ${instance.id} 缺少 home`);
    if (fresh && existsSync(instance.home)) {
      throw new Error(`新实例 home 已存在: ${instance.id}`);
    }
    if (!existsSync(instance.home)) {
      if (!this.templateHome) throw new Error(`实例 home 不存在且未配置模板: ${instance.id}`);
      if (!existsSync(this.templateHome)) throw new Error(`实例模板 home 不存在: ${this.templateHome}`);
      await fsp.mkdir(path.dirname(instance.home), { recursive: true, mode: 0o700 });
      await fsp.cp(this.templateHome, instance.home, { recursive: true, force: false, errorOnExist: true });
    }
    const stat = await fsp.stat(instance.home);
    if (!stat.isDirectory()) throw new Error(`实例 home 不是目录: ${instance.id}`);
    await fsp.chmod(instance.home, 0o700);
  }

  async _writeEnvFile(instance) {
    const content = instanceEnv(instance, {
      profile: this.profile,
      profilePatch: this.profilePatch,
      dshBin: this.dshBin,
      host: this.host,
      runtimeDir: this.runtimeDir,
    });
    await writeFileAtomic(this._envFile(instance.id), content, 0o600);
  }

  async _waitForRuntime(instance, { timeoutMs = this.startupTimeoutMs } = {}) {
    const file = this._runtimeFile(instance.id);
    const deadline = Date.now() + timeoutMs;
    const healthIntervalMs = Math.max(1_000, this.pollIntervalMs * 5);
    let nextHealthCheck = Date.now() + healthIntervalMs;
    let lastError = null;
    while (Date.now() < deadline) {
      let raw = null;
      try {
        raw = await fsp.readFile(file, 'utf8');
      } catch (error) {
        if (error?.code !== 'ENOENT') lastError = error;
      }
      if (raw !== null) {
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch (error) {
          if (error instanceof SyntaxError) lastError = error;
          else throw error;
        }
        if (parsed && typeof parsed.url === 'string' && parsed.url.trim() !== '') {
          if (parsed.port !== undefined && Number(parsed.port) !== instance.port) {
            throw new Error(`实例 ${instance.id} 的 runtime 端口与配置不一致`);
          }
          return parsed;
        }
      }
      if (Date.now() >= nextHealthCheck) {
        nextHealthCheck = Date.now() + healthIntervalMs;
        const running = await this.isRunning(instance);
        if (!running) throw new Error(`实例 ${instance.id} 的 systemd 单元未处于运行态`);
      }
      await this.sleepImpl(this.pollIntervalMs);
    }
    const suffix = lastError ? `: ${redactToken(lastError.message)}` : '';
    throw new Error(`实例 ${instance.id} 启动后未出现 bootstrap URL${suffix}`);
  }

  async _runAction(action, id) {
    const unit = this.unitOf(id);
    const result = await this._runSystemctl(action, unit);
    if (!result || typeof result.code !== 'number') {
      throw new Error(`systemctl ${action} ${unit} 返回格式不正确`);
    }
    return { ...result, unit, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
  }

  async isRunning(instanceOrId) {
    const id = typeof instanceOrId === 'string' ? instanceOrId : instanceOrId?.id;
    if (!id) throw new Error('判断实例状态缺少 id');
    const result = await this._runAction('is-active', id);
    const state = result.stdout.trim().split(/\s+/)[0] ?? '';
    if (state === 'active' || state === 'activating' || state === 'reloading') return true;
    if (state === 'inactive' || state === 'failed' || state === 'deactivating') return false;
    throw new Error(`无法确认实例 ${id} 的 systemd 状态（code=${result.code}, output=${redactToken(state || result.stderr).slice(0, 120)}）`);
  }

  async _startUnit(instance) {
    await fsp.rm(this._runtimeFile(instance.id), { force: true });
    const result = await this._runAction('start', instance.id);
    if (result.code !== 0) {
      throw new Error(`启动实例 ${instance.id} 失败: ${redactToken(result.stderr || result.stdout).slice(0, 300)}`);
    }
  }

  async prepare() {
    return this._serialize(() => this._prepare());
  }

  async _prepare() {
    await this._loadOrInitState();
    await this._ensureDir(this.runtimeDir, 0o700);
    await this._ensureDir(this.instanceRoot, 0o700);
    await this._reconcileOrphans();
    if (this.profilePatch && !existsSync(this.profilePatch)) {
      throw new Error(`DSH profile overlay 不存在: ${this.profilePatch}`);
    }
    if (!existsSync(this.dshBin)) throw new Error(`DSH 可执行文件不存在: ${this.dshBin}`);

    for (const instance of this._state.instances) {
      await this._ensureHome(instance);
      await this._writeEnvFile(instance);
    }

    const ordered = [
      ...this._state.instances.filter((item) => item.role === 'active'),
      ...this._state.instances.filter((item) => item.role === 'standby'),
    ];
    for (const instance of ordered) {
      if (!(await this.isRunning(instance))) {
        await this._startUnit(instance);
      }
      const runtime = await this._waitForRuntime(instance);
      this._urls.set(instance.id, runtime.url);
    }
    return this.currentInstances();
  }

  currentInstances() {
    if (!this._state) throw new Error('systemd 生命周期尚未 prepare');
    return this._state.instances.map((instance) => {
      const url = this._urls.get(instance.id);
      if (!url) throw new Error(`实例 ${instance.id} 缺少 bootstrap URL，请先 prepare`);
      return { ...instance, url };
    });
  }

  async stop(instanceOrId) {
    return this._serialize(() => this._stop(instanceOrId));
  }

  async _stop(instanceOrId) {
    const id = typeof instanceOrId === 'string' ? instanceOrId : instanceOrId?.id;
    if (!id) throw new Error('停止实例缺少 id');
    const result = await this._runAction('stop', id);
    if (result.code !== 0) {
      let running = null;
      try { running = await this.isRunning(id); } catch { running = null; }
      if (running !== false) {
        throw new Error(`停止实例 ${id} 失败: ${redactToken(result.stderr || result.stdout).slice(0, 300)}`);
      }
    }
    this._urls.delete(id);
    await fsp.rm(this._runtimeFile(id), { force: true });
    await fsp.rm(this._envFile(id), { force: true });
    return { stopped: result.code === 0, alreadyExited: result.code !== 0 };
  }

  _allocateSlot(pairId) {
    const ids = new Set(this._state.instances.map((item) => item.id));
    const ports = new Set(this._state.instances.map((item) => item.port));
    const safePair = String(pairId).replace(/[^A-Za-z0-9_.:-]/g, '_') || 'pair';
    let seq = this._state.nextSeq;
    let id = '';
    for (let attempt = 0; attempt < 10_000; attempt += 1) {
      id = `${safePair}-s${seq}`;
      if (!ids.has(id)) break;
      seq += 1;
    }
    if (ids.has(id)) throw new Error('无法分配新的 DSH 实例 id');
    const range = this.portEnd - this.portStart + 1;
    let port = null;
    for (let attempt = 0; attempt < range; attempt += 1) {
      const candidate = this.portStart + ((this._state.nextPort - this.portStart + attempt) % range);
      if (!ports.has(candidate)) {
        port = candidate;
        break;
      }
    }
    if (port === null) throw new Error('端口范围已耗尽，无法补新热备实例');
    return {
      id,
      port,
      home: path.join(this.instanceRoot, id),
      nextSeq: seq + 1,
      nextPort: port >= this.portEnd ? this.portStart : port + 1,
    };
  }

  async createStandby(pairId, previous) {
    return this._serialize(() => this._createStandby(pairId, previous));
  }

  async _createStandby(pairId, previous) {
    if (!pairId || !previous?.id) throw new Error('createStandby 缺少 pairId 或 previous');
    if (!this._state) throw new Error('systemd 生命周期尚未 prepare');
    if (!this.templateHome || !existsSync(this.templateHome)) {
      throw new Error('补新热备需要配置可用的实例模板 home');
    }
    if (await this.isRunning(previous.id)) {
      throw new Error(`旧实例 ${previous.id} 仍在运行，不能补新热备`);
    }
    const slot = this._allocateSlot(pairId);
    const instance = {
      id: slot.id,
      role: 'standby',
      pairId,
      port: slot.port,
      home: slot.home,
    };
    const previousState = this._state;
    const previousUrls = new Map(this._urls);
    let homeCreated = false;
    let startAttempted = false;
    let preexistingHome = false;
    try {
      const homeExisted = existsSync(instance.home);
      if (homeExisted) {
        preexistingHome = true;
        throw new Error(`新实例 home 已存在: ${instance.id}`);
      }
      homeCreated = true;
      await this._ensureHome(instance, { fresh: true });
      await this._writeEnvFile(instance);
      startAttempted = true;
      await this._startUnit(instance);
      const runtime = await this._waitForRuntime(instance);
      const nextInstances = [
        ...this._state.instances.filter((item) => item.id !== previous.id),
        metadataOf(instance),
      ];
      const validated = validateInstances(nextInstances, { portStart: this.portStart, portEnd: this.portEnd });
      const nextUrls = new Map(this._urls);
      nextUrls.delete(previous.id);
      nextUrls.set(instance.id, runtime.url);
      const previousMeta = this._state.instances.find((item) => item.id === previous.id);
      const retired = capList([
        ...(this._state.retired ?? []),
        ...(previousMeta ? [{ ...previousMeta, retiredAt: new Date().toISOString() }] : []),
      ]);
      this._state = {
        ...this._state,
        instances: validated,
        nextSeq: slot.nextSeq,
        nextPort: slot.nextPort,
        retired,
      };
      this._urls = nextUrls;
      await this._saveState();
      return { ...metadataOf(instance), url: runtime.url };
    } catch (error) {
      if (preexistingHome) {
        this._state = {
          ...previousState,
          nextSeq: Math.max(previousState.nextSeq, slot.nextSeq),
          nextPort: slot.nextPort,
        };
        this._urls = previousUrls;
        try { await this._saveState(); } catch { /* 保留原始错误 */ }
        throw error;
      }
      let cleanupSafe = true;
      if (startAttempted) {
        try {
          const stopResult = await this._runAction('stop', instance.id);
          if (stopResult.code !== 0) {
            const running = await this.isRunning(instance.id).catch(() => null);
            if (running !== false) cleanupSafe = false;
          }
          const running = await this.isRunning(instance.id).catch(() => null);
          if (running !== false) cleanupSafe = false;
        } catch {
          cleanupSafe = false;
        }
      }
      if (cleanupSafe) {
        try { await fsp.rm(this._runtimeFile(instance.id), { force: true }); } catch { /* ignore */ }
        try { await fsp.rm(this._envFile(instance.id), { force: true }); } catch { /* ignore */ }
        if (homeCreated) {
          try { await fsp.rm(instance.home, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      } else {
        this.logger?.warn?.(`systemd createStandby 清理不完整，保留现场排查: ${instance.id}`);
      }
      this._state = previousState;
      this._urls = previousUrls;
      if (!cleanupSafe || existsSync(instance.home)) {
        this._state = {
          ...this._state,
          nextSeq: Math.max(this._state.nextSeq, slot.nextSeq),
          nextPort: slot.nextPort,
        };
        try { await this._saveState(); } catch { /* 保留原始错误；游标下次启动由对账继续处理 */ }
      }
      throw error;
    }
  }

  async saveInstances(instances) {
    return this._serialize(() => this._saveInstances(instances));
  }

  async _saveInstances(instances) {
    if (!this._state) throw new Error('systemd 生命周期尚未 prepare');
    const metadata = (Array.isArray(instances) ? instances : []).map(metadataOf);
    const validated = validateInstances(metadata, { portStart: this.portStart, portEnd: this.portEnd });
    const previousState = this._state;
    const previousUrls = this._urls;
    const nextUrls = new Map();
    for (const instance of instances) {
      if (instance && instance.id && instance.url) nextUrls.set(String(instance.id), String(instance.url));
    }
    this._state = { ...this._state, instances: validated };
    this._urls = nextUrls;
    try {
      await this._saveState();
    } catch (error) {
      this._state = previousState;
      this._urls = previousUrls;
      throw error;
    }
  }
}

export function createSystemdLifecycleFromEnv(env = process.env) {
  if (String(env.BRIDGE_LIFECYCLE ?? '').trim().toLowerCase() !== 'systemd') return null;
  let initialInstances = null;
  if (env.BRIDGE_SYSTEMD_INSTANCES && String(env.BRIDGE_SYSTEMD_INSTANCES).trim() !== '') {
    try {
      initialInstances = JSON.parse(env.BRIDGE_SYSTEMD_INSTANCES);
    } catch (error) {
      throw new Error(`BRIDGE_SYSTEMD_INSTANCES 不是合法 JSON: ${error.message}`);
    }
  }
  return new SystemdInstanceLifecycle({
    initialInstances,
    stateFile: env.BRIDGE_SYSTEMD_STATE_FILE || DEFAULT_STATE_FILE,
    instanceRoot: env.BRIDGE_SYSTEMD_INSTANCE_ROOT || DEFAULT_INSTANCE_ROOT,
    templateHome: env.BRIDGE_SYSTEMD_TEMPLATE_HOME || null,
    profilePatch: env.BRIDGE_SYSTEMD_PROFILE_PATCH || null,
    dshBin: env.BRIDGE_SYSTEMD_DSH_BIN || DEFAULT_DSH_BIN,
    profile: env.BRIDGE_SYSTEMD_PROFILE || 'web',
    host: env.BRIDGE_SYSTEMD_DSH_HOST || '127.0.0.1',
    portStart: positiveInteger(env.BRIDGE_SYSTEMD_PORT_START, DEFAULT_PORT_START, 'BRIDGE_SYSTEMD_PORT_START'),
    portEnd: positiveInteger(env.BRIDGE_SYSTEMD_PORT_END, DEFAULT_PORT_END, 'BRIDGE_SYSTEMD_PORT_END'),
    startupTimeoutMs: positiveInteger(env.BRIDGE_SYSTEMD_START_TIMEOUT_MS, DEFAULT_START_TIMEOUT_MS, 'BRIDGE_SYSTEMD_START_TIMEOUT_MS'),
    pollIntervalMs: positiveInteger(env.BRIDGE_SYSTEMD_POLL_MS, DEFAULT_POLL_MS, 'BRIDGE_SYSTEMD_POLL_MS'),
  });
}

export { redactToken as redactSystemdToken, validateInstances };
