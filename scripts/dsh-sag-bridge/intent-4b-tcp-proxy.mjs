/**
 * 测试服务器 Docker 容器到开发机 4B 意图服务的 TCP 代理。
 *
 * 测试服务器宿主进程能访问开发机 100.66.1.3，但主后端容器不能直接经
 * NodeBabyLink 访问；代理监听容器 docker bridge 网关，再由宿主转发。
 * 该脚本只做 TCP 字节转发，不解析请求/响应，不写日志正文。
 */

import net from 'node:net';

const listenHost = process.env.INTENT_PROXY_LISTEN_HOST || '172.21.0.1';
const listenPort = Number(process.env.INTENT_PROXY_LISTEN_PORT || 18081);
const targetHost = process.env.INTENT_PROXY_TARGET_HOST || '100.66.1.3';
const targetPort = Number(process.env.INTENT_PROXY_TARGET_PORT || 18080);

if (!listenHost || !targetHost || !Number.isInteger(listenPort) || !Number.isInteger(targetPort)) {
  throw new Error('意图代理监听/目标地址配置无效');
}

const server = net.createServer((client) => {
  const upstream = net.connect({ host: targetHost, port: targetPort });
  const close = () => {
    client.destroy();
    upstream.destroy();
  };
  client.on('error', close);
  upstream.on('error', close);
  client.on('close', close);
  upstream.on('close', close);
  client.pipe(upstream);
  upstream.pipe(client);
});

server.on('error', (error) => {
  console.error(`[intent-4b-proxy] listen failed: ${error.message}`);
  process.exitCode = 1;
});
server.listen(listenPort, listenHost, () => {
  console.log(`[intent-4b-proxy] tcp ${listenHost}:${listenPort} -> ${targetHost}:${targetPort}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
