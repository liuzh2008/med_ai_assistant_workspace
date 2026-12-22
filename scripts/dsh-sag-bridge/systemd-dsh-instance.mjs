/**
 * systemd 模板单元 medai-dsh-web@<id>.service 的启动包装。
 *
 * 启动一个 DSH Web 进程，捕获 bootstrap URL，把含 token 的 URL 写入
 * DSH_RUNTIME_STATE_DIR/<id>.runtime.json（0600），stdout/stderr 中一律脱敏后
 * 转发给 systemd journal。DSH 正常退出时删除 runtime 状态文件。
 *
 * 本文件不读取业务数据、不写业务数据库，也不输出 token。
 */

import { spawn } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TOKEN_PATTERN = /token=[^&\s"'<>]+/g;
const BOOTSTRAP_PATTERN = /dsh web: (http:\/\/\S+)/;
const VALID_ID = /^[A-Za-z0-9_.:-]+$/;

function parseFlag(value, fallback = false) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

export function redactBootstrapToken(text) {
  return String(text ?? '').replace(TOKEN_PATTERN, 'token=[redacted]');
}

export function extractBootstrapUrl(text) {
  const match = BOOTSTRAP_PATTERN.exec(String(text ?? ''));
  return match ? match[1] : null;
}

export function runtimeStateFile(runtimeDir, id) {
  return path.join(runtimeDir, `${id}.runtime.json`);
}

export function writeRuntimeState(runtimeDir, id, data) {
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  const file = runtimeStateFile(runtimeDir, id);
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, file);
  chmodSync(file, 0o600);
  return file;
}

export function removeRuntimeState(runtimeDir, id) {
  try {
    rmSync(runtimeStateFile(runtimeDir, id), { force: true });
  } catch {
    // 本地清理失败不改变进程退出语义
  }
}

function createLineForwarder(write) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk.toString();
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        write(redactBootstrapToken(buffer.slice(0, index + 1)));
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
      }
    },
    flush() {
      if (buffer) {
        write(redactBootstrapToken(buffer));
        buffer = '';
      }
    },
  };
}

export function startInstance(env = process.env, {
  spawnImpl = spawn,
  processImpl = process,
} = {}) {
  const id = String(env.DSH_INSTANCE_ID ?? '').trim();
  const home = String(env.DSH_HOME ?? '').trim();
  const port = Number(env.DSH_PORT);
  const runtimeDir = String(env.DSH_RUNTIME_STATE_DIR ?? '/run/medai-dsh').trim();
  const dshBin = String(env.DSH_BIN ?? '/usr/local/bin/dsh').trim();
  const profile = String(env.DSH_PROFILE ?? 'web').trim() || 'web';
  const patchPath = String(env.DSH_PROFILE_PATCH ?? '').trim();
  const host = String(env.DSH_HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  if (!id || !VALID_ID.test(id)) throw new Error('DSH_INSTANCE_ID 不合法');
  if (!home) throw new Error('DSH_HOME 不能为空');
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('DSH_PORT 不合法');
  if (!dshBin) throw new Error('DSH_BIN 不能为空');

  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  removeRuntimeState(runtimeDir, id);

  const args = [
    '--profile', profile,
    ...(patchPath ? ['--patch', patchPath] : []),
    '--port', String(port),
    '--no-open',
    '--host', host,
  ];
  const { DSH_RUNTIME_STATE_DIR: _runtimeStateDir, ...childBaseEnv } = env;
  const childEnv = {
    ...childBaseEnv,
    DSH_HOME: home,
    DSH_PERMISSION_MODE: env.DSH_PERMISSION_MODE || 'danger-full-access',
    DSH_TELEMETRY_DISABLED: env.DSH_TELEMETRY_DISABLED || '1',
  };
  const child = spawnImpl(dshBin, args, {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const outForwarder = createLineForwarder((line) => processImpl.stdout.write(line));
  const errForwarder = createLineForwarder((line) => processImpl.stderr.write(line));
  // 默认不把 DSH 子进程 stdout/stderr 转发到 journal，避免内部诊断或患者内容落日志。
  // 仅显式排查时设置 DSH_INSTANCE_FORWARD_LOGS=1，输出仍按 token 脱敏。
  const forwardLogs = parseFlag(env.DSH_INSTANCE_FORWARD_LOGS);
  const outSink = forwardLogs ? outForwarder : { push() {}, flush() {} };
  const errSink = forwardLogs ? errForwarder : { push() {}, flush() {} };
  let rawOutput = '';
  let stateWritten = false;
  const startedAt = new Date().toISOString();

  const inspectUrl = () => {
    if (stateWritten) return;
    const url = extractBootstrapUrl(rawOutput);
    if (!url) return;
    try {
      writeRuntimeState(runtimeDir, id, {
        id,
        url,
        port,
        home,
        pid: child.pid,
        startedAt,
      });
      stateWritten = true;
      processImpl.stderr.write(`[${id}] DSH bootstrap ready\n`);
    } catch (error) {
      processImpl.stderr.write(`[${id}] 写入 runtime 状态失败: ${redactBootstrapToken(error?.message ?? error)}\n`);
      try { child.kill(); } catch { /* ignore */ }
    }
  };
  const onData = (stream) => (chunk) => {
    rawOutput += chunk.toString();
    if (rawOutput.length > 200_000) rawOutput = rawOutput.slice(-100_000);
    stream.push(chunk);
    inspectUrl();
  };
  child.stdout?.on('data', onData(outSink));
  child.stderr?.on('data', onData(errSink));

  const onSignal = (signal) => {
    try { child.kill(signal); } catch { /* ignore */ }
  };
  const handleTerm = () => onSignal('SIGTERM');
  const handleInt = () => onSignal('SIGINT');
  processImpl.on('SIGTERM', handleTerm);
  processImpl.on('SIGINT', handleInt);

  return new Promise((resolve, reject) => {
    child.once('error', (error) => {
      processImpl.off('SIGTERM', handleTerm);
      processImpl.off('SIGINT', handleInt);
      outForwarder.flush();
      errForwarder.flush();
      removeRuntimeState(runtimeDir, id);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      processImpl.off('SIGTERM', handleTerm);
      processImpl.off('SIGINT', handleInt);
      outSink.flush();
      errSink.flush();
      if (!stateWritten) {
        processImpl.stderr.write(`[${id}] DSH exited before bootstrap URL (code=${code ?? 'null'}, signal=${signal ?? 'null'})\n`);
      }
      removeRuntimeState(runtimeDir, id);
      resolve({ code: code ?? (signal ? 1 : 0), signal });
    });
  });
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  startInstance(process.env)
    .then(({ code }) => { process.exit(code); })
    .catch((error) => {
      process.stderr.write(`${redactBootstrapToken(error?.message ?? error)}\n`);
      process.exit(1);
    });
}
