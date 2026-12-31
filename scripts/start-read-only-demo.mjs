import http from 'node:http';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseDemoReadOnlyValue, DEMO_READ_ONLY_MESSAGE, isReadOnlyRequestAllowed } from '../src/lib/demo/read-only-policy.mjs';

const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const publicPort = Number(process.env.PORT || '3000');
const hostname = process.env.HOST || '0.0.0.0';

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function requestPath(rawUrl) {
  const noQuery = String(rawUrl || '/').split('?', 1)[0];
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(noQuery)) {
    return noQuery.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, '') || '/';
  }
  return noQuery || '/';
}

function sendJson(response, status, code, message) {
  const body = JSON.stringify({ error: { code, message } });
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    Connection: 'close',
  });
  response.end(body);
}

const internalPort = await reservePort();
const nextProcess = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(internalPort)], {
  cwd: process.cwd(),
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let nextLogs = '';
nextProcess.stderr.setEncoding('utf8');
nextProcess.stderr.on('data', (chunk) => { nextLogs = `${nextLogs}${chunk}`.slice(-12000); });

async function waitForNext() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (nextProcess.exitCode !== null) throw new Error(`next start failed: ${nextLogs}`);
    try {
      await fetch(`http://127.0.0.1:${internalPort}/`, { signal: AbortSignal.timeout(1000) });
      return;
    } catch {
      await delay(100);
    }
  }
  throw new Error(`next start did not become ready: ${nextLogs}`);
}

try {
  await waitForNext();
} catch (error) {
  nextProcess.kill('SIGTERM');
  throw error;
}

const server = http.createServer((incoming, outgoing) => {
  const path = requestPath(incoming.url);
  let readOnly;
  try {
    readOnly = parseDemoReadOnlyValue(process.env.DEMO_READ_ONLY);
  } catch (error) {
    sendJson(outgoing, 503, 'DEMO_READ_ONLY_CONFIG', error instanceof Error ? error.message : 'DEMO_READ_ONLY ayarı geçersiz.');
    return;
  }
  if (readOnly && !process.env.DEMO_ACCOUNT_PASSWORD?.trim()) {
    sendJson(outgoing, 503, 'DEMO_READ_ONLY_CONFIG', 'Salt okunur demo için DEMO_ACCOUNT_PASSWORD ayarlanmalıdır.');
    return;
  }
  if (readOnly && !isReadOnlyRequestAllowed(incoming.method || '', path)) {
    sendJson(outgoing, 403, 'DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
    return;
  }

  const upstream = http.request({
    hostname: '127.0.0.1',
    port: internalPort,
    method: incoming.method,
    path: incoming.url,
    headers: incoming.headers,
  }, (response) => {
    outgoing.writeHead(response.statusCode || 502, response.headers);
    response.pipe(outgoing);
  });
  upstream.on('error', () => {
    if (!outgoing.headersSent) sendJson(outgoing, 502, 'INTERNAL', 'İstek tamamlanamadı.');
    else outgoing.destroy();
  });
  incoming.pipe(upstream);
});

server.listen(publicPort, hostname, () => {
  console.log(`Guarded Next.js server listening on ${hostname}:${publicPort}`);
});

function stop() {
  server.close();
  if (nextProcess.exitCode === null) nextProcess.kill('SIGTERM');
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.once('exit', () => {
  if (nextProcess.exitCode === null) nextProcess.kill('SIGTERM');
});
