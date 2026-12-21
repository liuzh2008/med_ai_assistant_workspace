/**
 * 分册 06：DSH Web 进程启动/停止适配器（角色管理与进程启动分离）。
 *
 * 被测/运维代码只通过此适配器启动或停止 DSH 进程；角色与路由由 DSHInstancePool /
 * HotStandbySwitchController 负责。启动参数只改变端口与独立 DSH_HOME，
 * profile/patch 与其它实例一致。
 *
 * 输出可能含 bootstrap token，只保存在内存用于认证，不写入日志/报告。
 */

import { spawn as nodeSpawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

const redact = (text) => String(text).replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]');

export class DshProcessManager {
  /**
   * @param {{
   *   checkout: string,
   *   binPath?: string, profile?: string, patchPath?: string|null,
   *   host?: string, startupTimeoutMs?: number,
   *   baseEnv?: NodeJS.ProcessEnv, logger?: Pick<Console,'info'|'warn'|'error'>,
   *   spawnImpl?: typeof import('node:child_process').spawn,
   * }} options
   */
  constructor({
    checkout, binPath = null, profile = 'web', patchPath = null,
    host = '127.0.0.1', startupTimeoutMs = 60_000,
    baseEnv = process.env, logger = console, spawnImpl = nodeSpawn,
  }) {
    if (!checkout) throw new Error('DshProcessManager 缺少 checkout');
    const resolvedBin = binPath ?? path.join(checkout, 'apps', 'cli', 'lib', 'bin.js');
    if (!fs.existsSync(resolvedBin)) {
      throw new Error(`DSH 编译入口不存在: ${resolvedBin}`);
    }
    this.checkout = checkout;
    this.binPath = resolvedBin;
    this.profile = profile;
    this.patchPath = patchPath;
    this.host = host;
    this.startupTimeoutMs = startupTimeoutMs;
    this.baseEnv = baseEnv;
    this.logger = logger;
    this.spawnImpl = spawnImpl;
    this._running = new Map();
  }

  async start({ id, home, port, env = {}, args = [] }) {
    if (!id) throw new Error('实例缺少 id');
    if (!home) throw new Error(`实例 ${id} 缺少 DSH_HOME`);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`实例 ${id} 端口不合法`);
    }
    if (this._running.has(id)) throw new Error(`实例 ${id} 已在运行`);
    for (const track of this._running.values()) {
      if (track.port === port) throw new Error(`端口已被实例 ${track.id} 使用`);
      if (track.home === home) throw new Error(`DSH_HOME 已被实例 ${track.id} 使用`);
    }
    fs.mkdirSync(home, { recursive: true });
    const childEnv = {
      ...this.baseEnv,
      ...env,
      DSH_HOME: home,
      DSH_PERMISSION_MODE: 'danger-full-access',
      DSH_TELEMETRY_DISABLED: '1',
    };
    const childArgs = [
      this.binPath,
      '--profile', this.profile,
      ...(this.patchPath ? ['--patch', this.patchPath] : []),
      '--port', String(port),
      '--no-open',
      '--host', this.host,
      ...args,
    ];
    const startedAt = performance.now();
    const child = this.spawnImpl(process.execPath, childArgs, {
      cwd: this.checkout,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const track = {
      id, home, port, child, url: null, pid: child.pid, startedAt,
      urlReadyMs: null, output: '', exited: false,
    };
    this._running.set(id, track);
    child.once('exit', () => { track.exited = true; });
    child.once('error', () => { track.exited = true; });
    await new Promise((resolve, reject) => {
      let settled = false;
      const onData = (chunk) => {
        track.output += chunk.toString();
        if (track.output.length > 200_000) track.output = track.output.slice(-100_000);
        if (settled) return;
        const match = /dsh web: (http:\/\/\S+)/.exec(track.output);
        if (match === null) return;
        settled = true;
        cleanup();
        track.url = match[1];
        track.urlReadyMs = performance.now() - startedAt;
        resolve();
      };
      const cleanup = () => {
        clearTimeout(timer);
        child.stdout?.off('data', onData);
        child.stderr?.off('data', onData);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        this._running.delete(id);
        this._killQuietly(child);
        reject(new Error(`实例 ${id} 启动超时（${this.startupTimeoutMs}ms）\n${redact(track.output).slice(-2000)}`));
      }, this.startupTimeoutMs);
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('error', (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        this._running.delete(id);
        reject(error);
      });
      child.once('exit', (code, signal) => {
        if (settled) return;
        settled = true;
        cleanup();
        this._running.delete(id);
        reject(new Error(`实例 ${id} 启动前退出（code=${code}, signal=${signal}）\n${redact(track.output).slice(-2000)}`));
      });
    });
    return {
      id, url: track.url, pid: track.pid, port, home,
      urlReadyMs: track.urlReadyMs,
    };
  }

  _killQuietly(child) {
    try { child.kill(); } catch { /* ignore */ }
  }

  async stop(instanceOrId, { timeoutMs = 10_000 } = {}) {
    const id = typeof instanceOrId === 'string' ? instanceOrId : instanceOrId?.id;
    const track = id ? this._running.get(id) : null;
    if (!track) return { stopped: false, alreadyExited: true, ms: 0 };
    const child = track.child;
    if (child.exitCode !== null || child.signalCode !== null) {
      this._running.delete(id);
      return { stopped: true, alreadyExited: true, ms: 0 };
    }
    const started = performance.now();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._killQuietly(child);
        this._running.delete(id);
        reject(new Error(`停止实例 ${id} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      if (!child.kill()) {
        clearTimeout(timer);
        resolve();
      }
    });
    this._running.delete(id);
    return { stopped: true, alreadyExited: false, ms: performance.now() - started };
  }

  isRunning(instanceOrId) {
    const id = typeof instanceOrId === 'string' ? instanceOrId : instanceOrId?.id;
    const track = id ? this._running.get(id) : null;
    if (!track) return false;
    return !track.exited && track.child.exitCode === null && track.child.signalCode === null;
  }

  /** 当前运行实例（不返回带 token 的 url/输出）。 */
  list() {
    return [...this._running.values()].map((track) => ({
      id: track.id,
      port: track.port,
      home: track.home,
      pid: track.pid,
      running: this.isRunning(track.id),
      urlReadyMs: track.urlReadyMs,
    }));
  }

  /** T3：按实例采样子进程内存（尽力而为；失败返回空对象）。 */
  async sampleInstanceMemory() {
    const result = {};
    for (const track of this._running.values()) {
      const bytes = await readProcessMemoryBytes(track.pid);
      if (bytes !== null) result[track.id] = bytes;
    }
    return result;
  }

  async stopAll() {
    const ids = [...this._running.keys()];
    await Promise.allSettled(ids.map((id) => this.stop(id)));
  }
}

async function readProcessMemoryBytes(pid) {
  if (!pid) return null;
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('tasklist', [
        '/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH',
      ], { windowsHide: true, timeout: 5_000, maxBuffer: 1024 * 1024 });
      const line = stdout.trim().split(/\r?\n/)[0] ?? '';
      if (!line || /No tasks|没有任务/i.test(line)) return null;
      const match = /"([\d,.]+)\s*K"/i.exec(line);
      return match ? Math.round(Number(match[1].replace(/,/g, '')) * 1024) : null;
    }
    const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', String(pid)], {
      timeout: 5_000, maxBuffer: 1024 * 1024,
    });
    const kb = Number(stdout.trim());
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : null;
  } catch {
    return null;
  }
}
