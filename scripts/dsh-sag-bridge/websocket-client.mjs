/**
 * 最小 RFC6455 WebSocket 客户端（仅内置模块，无第三方依赖）。
 *
 * DSH 的 `/api/remote.mux` 需要 Cookie 鉴权，浏览器 WebSocket / Node 全局 WebSocket
 * 无法设置 Cookie 头，因此这里用 http/https upgrade + 手写帧编解码实现客户端。
 * 只支持文本帧、分片、Ping/Pong 与 Close，足够承载 session/follow 流。
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

export function encodeClientFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const length = data.length;
  let headerLength = 2;
  if (length >= 126 && length <= 0xffff) headerLength += 2;
  else if (length > 0xffff) headerLength += 8;
  const maskKey = crypto.randomBytes(4);
  const frame = Buffer.alloc(headerLength + 4 + length);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (length < 126) {
    frame[1] = 0x80 | length;
  } else if (length <= 0xffff) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(length, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(length), 2);
    offset = 10;
  }
  maskKey.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < length; i += 1) {
    frame[offset + i] = data[i] ^ maskKey[i % 4];
  }
  return frame;
}

export function decodeServerFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const byte0 = buffer[offset];
    const byte1 = buffer[offset + 1];
    const fin = (byte0 & 0x80) !== 0;
    const opcode = byte0 & 0x0f;
    const masked = (byte1 & 0x80) !== 0;
    let length = byte1 & 0x7f;
    let cursor = offset + 2;
    if (length === 126) {
      if (buffer.length < cursor + 2) break;
      length = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (length === 127) {
      if (buffer.length < cursor + 8) break;
      const big = buffer.readBigUInt64BE(cursor);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return { frames, rest: buffer.subarray(offset), tooLarge: true };
      length = Number(big);
      cursor += 8;
    }
    let maskKey;
    if (masked) {
      if (buffer.length < cursor + 4) break;
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }
    if (buffer.length < cursor + length) break;
    let payload = buffer.subarray(cursor, cursor + length);
    if (masked) {
      const unmasked = Buffer.alloc(length);
      for (let i = 0; i < length; i += 1) unmasked[i] = payload[i] ^ maskKey[i % 4];
      payload = unmasked;
    }
    frames.push({ fin, opcode, payload });
    offset = cursor + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export class WebSocketConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.readyState = CONNECTING;
    this._socket = socket;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;
    this._closeEmitted = false;
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (error) => this.emit('error', error));
    socket.on('close', () => {
      this.readyState = CLOSED;
      this._emitClose(1006, '');
    });
  }

  markOpen() {
    this.readyState = OPEN;
    this.emit('open');
  }

  _emitClose(code, reason) {
    if (this._closeEmitted) return;
    this._closeEmitted = true;
    this.emit('close', code, reason);
  }

  _onData(chunk) {
    this._buffer = Buffer.concat([this._buffer, chunk]);
    const decoded = decodeServerFrames(this._buffer);
    this._buffer = decoded.tooLarge ? Buffer.alloc(0) : decoded.rest;
    if (decoded.tooLarge) {
      this.emit('error', new Error('WebSocket 帧过大'));
      this.terminate();
      return;
    }
    for (const frame of decoded.frames) this._handleFrame(frame);
  }

  _handleFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) {
      let code = 1000;
      let reason = '';
      if (payload.length >= 2) {
        code = payload.readUInt16BE(0);
        reason = payload.subarray(2).toString('utf8');
      }
      this.readyState = CLOSING;
      this._emitClose(code, reason);
      this._socket.end();
      return;
    }
    if (opcode === 0x9) {
      this._writeFrame(0x0a, payload);
      return;
    }
    if (opcode === 0x0a) return;
    if (opcode === 0x0 || opcode === 0x1 || opcode === 0x2) {
      if (opcode !== 0x0) {
        this._fragmentOpcode = opcode;
        this._fragments = [];
      }
      if (this._fragmentOpcode === null) return;
      this._fragments.push(payload);
      if (!fin) return;
      const full = Buffer.concat(this._fragments);
      const originalOpcode = this._fragmentOpcode;
      this._fragments = [];
      this._fragmentOpcode = null;
      if (originalOpcode === 0x1) this.emit('message', full.toString('utf8'));
      else if (originalOpcode === 0x2) this.emit('message', full);
    }
  }

  _writeFrame(opcode, payload) {
    if (this._socket.destroyed) return;
    this._socket.write(encodeClientFrame(opcode, payload));
  }

  send(data) {
    if (this.readyState !== OPEN) throw new Error('WebSocket 未连接');
    this._writeFrame(0x1, Buffer.from(String(data), 'utf8'));
  }

  close(code = 1000) {
    if (this.readyState >= CLOSING) return;
    this.readyState = CLOSING;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    this._writeFrame(0x8, payload);
    this._socket.end();
  }

  terminate() {
    this.readyState = CLOSED;
    this._socket.destroy();
  }
}

/**
 * 建立带自定义请求头（例如 Cookie）的 WebSocket 连接。
 *
 * @returns {Promise<WebSocketConnection>} 已握手完成的连接（同时会 emit 'open'）
 */
export function connectWebSocket(url, { headers = {}, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const target = new URL(url);
    if (target.protocol !== 'ws:' && target.protocol !== 'wss:') {
      reject(new Error(`不支持的 WebSocket 协议: ${target.protocol}`));
      return;
    }
    const isSecure = target.protocol === 'wss:';
    const key = crypto.randomBytes(16).toString('base64');
    const lib = isSecure ? https : http;
    const request = lib.request({
      protocol: isSecure ? 'https:' : 'http:',
      hostname: target.hostname,
      port: target.port || (isSecure ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        ...headers,
      },
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      request.destroy();
      reject(new Error('WebSocket 连接超时'));
    }, timeoutMs);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    request.on('upgrade', (response, socket, head) => {
      if (settled) return;
      const accept = response.headers['sec-websocket-accept'];
      const expected = crypto.createHash('sha1').update(key + GUID).digest('base64');
      if (accept !== expected) {
        socket.destroy();
        fail(new Error('WebSocket 握手校验失败'));
        return;
      }
      settled = true;
      clearTimeout(timer);
      const connection = new WebSocketConnection(socket);
      if (head && head.length > 0) connection._onData(head);
      process.nextTick(() => connection.markOpen());
      resolve(connection);
    });
    request.on('response', (response) => {
      response.resume();
      fail(new Error(`WebSocket 握手失败: HTTP ${response.statusCode}`));
    });
    request.on('error', fail);
    request.end();
  });
}
