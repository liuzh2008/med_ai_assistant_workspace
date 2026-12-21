import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

import {
  connectWebSocket,
  decodeServerFrames,
  encodeClientFrame,
} from '../websocket-client.mjs';

function serverFrame(opcode, payload = Buffer.alloc(0), fin = true) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.from([(fin ? 0x80 : 0) | opcode, length]);
  } else if (length <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = (fin ? 0x80 : 0) | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = (fin ? 0x80 : 0) | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, data]);
}

test('客户端帧必须加掩码，解码后还原 payload', () => {
  const frame = encodeClientFrame(0x1, Buffer.from('你好'));
  assert.equal(frame[0], 0x81);
  assert.equal((frame[1] & 0x80) !== 0, true);
  const decoded = decodeServerFrames(frame);
  assert.equal(decoded.frames.length, 1);
  assert.equal(decoded.frames[0].payload.toString('utf8'), '你好');
  assert.equal(decoded.rest.length, 0);
});

test('支持 126/127 长度与分片缓冲', () => {
  const medium = 'x'.repeat(200);
  const mediumDecoded = decodeServerFrames(encodeClientFrame(0x1, Buffer.from(medium)));
  assert.equal(mediumDecoded.frames[0].payload.length, 200);
  const large = 'y'.repeat(70000);
  const largeFrame = encodeClientFrame(0x1, Buffer.from(large));
  assert.equal(largeFrame.length, 70000 + 14);
  assert.equal(decodeServerFrames(largeFrame).frames[0].payload.length, 70000);

  const a = serverFrame(0x1, 'part', false);
  const b = serverFrame(0x0, 'ial');
  const partial = Buffer.concat([a, b.subarray(0, 2)]);
  const decoded = decodeServerFrames(partial);
  assert.equal(decoded.frames.length, 1);
  assert.equal(decoded.frames[0].fin, false);
  assert.equal(decoded.rest.length, 2);
});

test('真实握手、Cookie、文本回显、Ping/Pong 与关闭', async () => {
  const seen = { cookie: null, pong: false, text: null };
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    seen.cookie = req.headers.cookie;
    const accept = crypto.createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '', '',
    ].join('\r\n'));
    socket.write(serverFrame(0x9, 'ping'));
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = decodeServerFrames(buffer);
      buffer = decoded.rest;
      for (const frame of decoded.frames) {
        if (frame.opcode === 0x1) {
          seen.text = frame.payload.toString('utf8');
          socket.write(serverFrame(0x1, `echo:${seen.text}`));
        } else if (frame.opcode === 0xa) {
          seen.pong = true;
        } else if (frame.opcode === 0x8) {
          socket.write(serverFrame(0x8, Buffer.alloc(0)));
          socket.end();
        }
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  let connection;
  try {
    connection = await connectWebSocket(`ws://127.0.0.1:${port}/api/remote.mux`, {
      headers: { Cookie: 'session=test-cookie' },
    });
    if (connection.readyState !== 1) {
      await new Promise((resolve, reject) => {
        connection.once('open', resolve);
        connection.once('error', reject);
      });
    }
    const message = new Promise((resolve, reject) => {
      connection.once('message', resolve);
      connection.once('error', reject);
    });
    connection.send('hello');
    assert.equal(await message, 'echo:hello');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(seen.cookie, 'session=test-cookie');
    assert.equal(seen.text, 'hello');
    assert.equal(seen.pong, true);
  } finally {
    connection?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
