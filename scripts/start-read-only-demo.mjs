import http from 'node:http';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseDemoReadOnlyValue, DEMO_READ_ONLY_MESSAGE, isReadOnlyRequestAllowed } from '../src/lib/demo/read-only-policy.mjs';

const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const publicPort = Number(process.env.PORT || '3000');
const hostname = process.env.HOST || '0.0.0.0';
const liveUpstreams = new Set();
const sensitiveValues = Object.entries(process.env)
  .filter(([name, value]) => /(DATABASE_URL|PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY)/i.test(name) && value && value.length >= 8)
  .map(([, value]) => value)
  .sort((left, right) => right.length - left.length);

function redact(value) {
  let output = String(value);
  for (const secret of sensitiveValues) output = output.replaceAll(secret, '[REDACTED]');
  return output
    .replace(/postgres(?:ql)?:\/\/[^\s/@]+:[^\s/@]+@[^\s]+/gi, 'postgresql://[REDACTED]')
    .replace(/((?:DATABASE_URL|READONLY_DATABASE_PASSWORD|BETTER_AUTH_SECRET|DEMO_ACCOUNT_PASSWORD)\s*[:=]\s*)[^\s]+/gi, '$1[REDACTED]');
}

function recordNextOutput(chunk, target) {
  const safe = redact(chunk);
  nextLogs = `${nextLogs}${safe}`.slice(-12000);
  target.write(safe);
}

function forwardNextOutput(stream, target) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    pending += chunk;
    const lastLine = pending.lastIndexOf('\n');
    const readyLength = lastLine >= 0 ? lastLine + 1 : Math.max(0, pending.length - 2048);
    if (readyLength > 0) {
      recordNextOutput(pending.slice(0, readyLength), target);
      pending = pending.slice(readyLength);
    }
  });
  stream.once('end', () => {
    if (pending) recordNextOutput(pending, target);
  });
}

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
  stdio: ['ignore', 'pipe', 'pipe'],
});
let nextLogs = '';
let server;
let stopping = false;
let nextExited = false;
forwardNextOutput(nextProcess.stdout, process.stdout);
forwardNextOutput(nextProcess.stderr, process.stderr);

function shutdownAfterNextExit(code, signal) {
  nextExited = true;
  if (stopping) return;
  console.error(`Next.js exited unexpectedly (${signal || code || 'unknown'}).`);
  process.exitCode = typeof code === 'number' && code !== 0 ? code : 1;
  for (const upstream of liveUpstreams) upstream.destroy(new Error('Next.js process exited.'));
  server?.close(() => { process.exitCode ||= 1; });
  server?.closeAllConnections?.();
}
nextProcess.once('exit', shutdownAfterNextExit);

async function waitForNext() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (nextProcess.exitCode !== null || nextExited) throw new Error(`next start failed: ${nextLogs}`);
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
  stopping = true;
  if (nextProcess.exitCode === null) nextProcess.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => nextProcess.once('exit', resolve)), delay(3000)]);
  if (nextProcess.exitCode === null) nextProcess.kill('SIGKILL');
  throw error;
}

server = http.createServer((incoming, outgoing) => {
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
    response.once('error', () => outgoing.destroy());
    outgoing.writeHead(response.statusCode || 502, response.headers);
    response.pipe(outgoing);
  });
  liveUpstreams.add(upstream);
  upstream.once('close', () => liveUpstreams.delete(upstream));
  upstream.on('error', () => {
    if (!outgoing.headersSent && !outgoing.destroyed) sendJson(outgoing, 502, 'INTERNAL', 'İstek tamamlanamadı.');
    else if (!outgoing.destroyed) outgoing.destroy();
  });
  incoming.once('aborted', () => upstream.destroy());
  incoming.once('error', () => upstream.destroy());
  outgoing.once('close', () => {
    if (!outgoing.writableFinished) upstream.destroy();
  });
  incoming.pipe(upstream);
});

server.listen(publicPort, hostname, () => {
  console.log(`Guarded Next.js server listening on ${hostname}:${publicPort}`);
  console.log(`Next.js child process started (pid ${nextProcess.pid}).`);
});
if (nextExited) shutdownAfterNextExit(nextProcess.exitCode, nextProcess.signalCode);

function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeIdleConnections?.();
  for (const upstream of liveUpstreams) upstream.destroy();
  if (nextProcess.exitCode !== null) return;
  nextProcess.kill('SIGTERM');
  const forceTimer = setTimeout(() => {
    if (nextProcess.exitCode === null) nextProcess.kill('SIGKILL');
    server.closeAllConnections?.();
  }, 3000);
  forceTimer.unref();
  nextProcess.once('exit', () => {
    clearTimeout(forceTimer);
    server.closeAllConnections?.();
  });
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.once('exit', () => {
  if (nextProcess.exitCode === null) nextProcess.kill('SIGTERM');
});
