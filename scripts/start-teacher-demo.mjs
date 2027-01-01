import http from 'node:http';
import { isIP } from 'node:net';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { readTeacherConfig, validateModeFlags } from './teacher-demo/config.mjs';
import { makeCookiePayload, signCookiePayload, verifyPassword } from './teacher-demo/password.mjs';
import { isLocalOrigin, isSandboxedGameRequest, resolveGateSessionCookie, resolveRequestOrigin } from './teacher-demo/gate-policy.mjs';
import { doorSessionExpired, gameOnlyLimitReached, idleResetDue, istanbulDate, nextIstanbulFour, IDLE_LIMIT_MS, SESSION_LIMIT_MS } from './teacher-demo/schedule.mjs';
import { createUploadLimit } from './teacher-demo/upload-limit.mjs';
import {
  initialDatabaseExists,
  installSnapshot,
  cleanOrphanSnapshots,
  prepareAndInstallInitial,
  publishTeacherVoteStarter,
  prepareSnapshot,
  readPreparedSnapshot,
  recoverInterruptedReset,
  resetDatabaseAndFiles,
  startSnapshotPreparation,
  stopSeedProcesses,
} from './teacher-demo/reset.mjs';

const COOKIE_MAX_AGE = SESSION_LIMIT_MS / 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const PER_IP_LIMIT = 10;
const TOTAL_LIMIT = 200;
const MAX_RATE_KEYS = 4096;
const GATEWAY_HEADER = 'x-gamejam-teacher-gateway';
const MAX_REQUEST_BYTES = 200 * 1024 * 1024;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function cookieName(config) {
  return isLocalOrigin(config.publicOrigin) ? 'gamejam_hoca' : '__Host-gamejam_hoca';
}

function readCookie(request, name) {
  const header = request.headers.cookie ?? '';
  for (const item of header.split(';')) {
    const index = item.indexOf('=');
    if (index > 0 && item.slice(0, index).trim() === name) return decodeURIComponent(item.slice(index + 1).trim());
  }
  return null;
}

function setGateCookie(response, config, value, maxAge = COOKIE_MAX_AGE) {
  const name = cookieName(config);
  response.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

function getSession(request, config, sessions) {
  return resolveGateSessionCookie(readCookie(request, cookieName(config)), config.passwordHash, sessions, Date.now());
}

function clientAddress(request, config) {
  if (config.clientIpHeader) {
    const value = request.headers[config.clientIpHeader];
    if (typeof value !== 'string' || value.length > 64) return 'unknown';
    const address = value.trim();
    return isIP(address) ? address : 'unknown';
  }
  return request.socket.remoteAddress ?? 'unknown';
}

function takeAttempt(address, rateState) {
  const now = Date.now();
  rateState.total = rateState.total.filter((time) => now - time < RATE_WINDOW_MS);
  if (rateState.total.length >= TOTAL_LIMIT) return false;
  const key = createHash('sha256').update(address).digest('hex');
  if (rateState.byAddress.size >= MAX_RATE_KEYS && !rateState.byAddress.has(key)) {
    for (const [candidate, timestamps] of rateState.byAddress) {
      const active = timestamps.filter((time) => now - time < RATE_WINDOW_MS);
      if (active.length === 0) rateState.byAddress.delete(candidate);
      else rateState.byAddress.set(candidate, active);
      if (rateState.byAddress.size < MAX_RATE_KEYS) break;
    }
    if (rateState.byAddress.size >= MAX_RATE_KEYS) return false;
  }
  const recent = (rateState.byAddress.get(key) ?? []).filter((time) => now - time < RATE_WINDOW_MS);
  if (recent.length >= PER_IP_LIMIT) return false;
  recent.push(now);
  rateState.byAddress.set(key, recent);
  rateState.total.push(now);
  return true;
}

async function readLimitedBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function htmlResponse(response, html, status = 200, extras = {}) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...extras,
  });
  response.end(html);
}

function renderGate(errorText = '') {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>Hoca girişi · Game Jam Platform</title><style>
    :root{color-scheme:light dark;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#0a1420;color:#f5f8ff}*{box-sizing:border-box}body{min-height:100svh;margin:0;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 18% 14%,#263b59 0,transparent 46%),linear-gradient(145deg,#0a1420,#121d2a)}main{width:min(100%,480px);border:1px solid #41536b;background:rgba(15,27,41,.94);padding:clamp(24px,6vw,44px);border-radius:24px;box-shadow:0 24px 80px #02081088}.mark{font-size:.8rem;letter-spacing:.16em;text-transform:uppercase;color:#93baf2;font-weight:750}h1{font-size:clamp(2rem,7vw,3rem);line-height:1.02;margin:14px 0}p{line-height:1.6;color:#c5d0df}.warning{font-size:.9rem;border-left:3px solid #e2ad54;padding:8px 12px;background:#d79b2920}label{display:block;font-weight:650;margin:24px 0 8px}input{width:100%;padding:14px 15px;border:1px solid #71839a;border-radius:12px;background:#09131f;color:inherit;font:inherit}button{width:100%;margin-top:14px;padding:14px;border:0;border-radius:12px;background:#86b7ff;color:#081524;font:inherit;font-weight:800;cursor:pointer}button:hover{background:#a5c9ff}.error{min-height:1.4em;color:#ffb2a5;font-weight:650}small{display:block;color:#96a7ba;margin-top:18px}.home{display:inline-block;margin-bottom:22px;padding:8px 12px;border:1px solid #71839a;border-radius:10px;color:inherit;font-size:.9rem;font-weight:650;text-decoration:none}@media(prefers-color-scheme:light){:root{color-scheme:light;background:#eaf1f9;color:#15243a}body{background:radial-gradient(ellipse at 18% 14%,#d1e4ff 0,transparent 46%),linear-gradient(145deg,#eaf1f9,#f8fafc)}main{background:#fff;border-color:#c4d1e0;box-shadow:0 24px 80px #1b36531c}p{color:#526278}input{background:#f8fafc;color:#15243a;border-color:#aab8ca}small{color:#65748a}}</style></head><body><main><a class="home" href="https://furkantornado.net">← furkantornado.net</a><div class="mark">Game Jam Platform · Hoca demosu</div><h1>Hoca girişi</h1><p>Devam etmek için hoca demosu parolasını gir.</p><p class="warning">Gerçek kişisel bilgi veya belge girme.</p><form method="post" action="/__teacher/unlock"><label for="password">Demo parolası</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus maxlength="256"><button type="submit">Devam et</button><div class="error" role="alert">${escapeHtml(errorText)}</div></form><small>Bu giriş yalnız hoca demosunu açar; veriler kurgusaldır.</small></main></body></html>`;
}

function renderPreparing() {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Demo hazırlanıyor</title><style>body{font:16px system-ui;min-height:100vh;display:grid;place-items:center;margin:0;background:#101a28;color:#fff}main{max-width:440px;padding:32px;border-radius:20px;border:1px solid #51647c;background:#19283a}p{line-height:1.6;color:#d5dfec}@media(prefers-color-scheme:light){body{background:#edf2f8;color:#172538}main{background:#fff;border-color:#c5d0de;box-shadow:0 20px 60px #0e25441a}p{color:#53657a}}</style></head><body><main><h1>Demo hazırlanıyor</h1><p>Temiz demo kopyası hazırlanıyor. Sayfa hazır olunca kendiliğinden yenilenecek.</p></main><script>setInterval(async()=>{try{const r=await fetch('/healthz',{cache:'no-store'});const s=await r.json();if(s.status==='ready')location.assign('/');if(s.status==='error'){document.querySelector('p').textContent='Yeni kopya hazırlanamadı. Önceki demo çalışmaya devam ediyor.';setTimeout(()=>location.assign('/'),4000)}}catch{}},1500)</script></body></html>`;
}

function originMatches(request, config) {
  const origin = request.headers.origin;
  if (typeof origin !== 'string') return false;
  const expected = resolveRequestOrigin(request.headers.host, config.publicOrigin, config.port);
  if (!expected) return false;
  try { return new URL(origin).origin === expected; } catch { return false; }
}

async function waitForNext(config, gatewaySecret, childRef) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (!childRef.current || childRef.current.exitCode !== null) throw new Error('Next.js uygulaması başlatılamadı.');
    try {
      const response = await fetch(`http://${config.host}:${config.upstreamPort}/`, {
        headers: { [GATEWAY_HEADER]: gatewaySecret },
        signal: AbortSignal.timeout(500),
      });
      if (response.status < 500) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Next.js uygulaması sağlık kontrolüne yanıt vermedi.');
}

function startNext(config, gatewaySecret, childRef, onUnexpectedExit) {
  const executable = path.join(config.projectRoot, 'node_modules/next/dist/bin/next');
  const child = spawn(process.execPath, [executable, 'start', '--hostname', config.host, '--port', String(config.upstreamPort)], {
    cwd: config.projectRoot,
    env: { ...process.env, HOSTNAME: config.host, PORT: String(config.upstreamPort), DEMO_TEACHER_GATEWAY_SECRET: gatewaySecret },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  childRef.current = child;
  child.once('exit', (code, signal) => {
    if (childRef.stopping || childRef.current !== child) return;
    onUnexpectedExit(code, signal);
  });
  return child;
}

async function stopNext(childRef) {
  const child = childRef.current;
  if (!child || child.exitCode !== null) { childRef.current = null; return; }
  childRef.stopping = true;
  await new Promise((resolve) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  });
  childRef.current = null;
  childRef.stopping = false;
}

async function main() {
  dotenv.config({ path: '.env.local', override: false, quiet: true });
  validateModeFlags();
  const config = readTeacherConfig();
  if (config.accountPassword.length < 10 || config.accountPassword.length > 128) {
    throw new Error('DEMO_ACCOUNT_PASSWORD 10–128 karakter olmalıdır.');
  }
  await recoverInterruptedReset(config);
  const freshInstall = !(await initialDatabaseExists(config));
  if (freshInstall) await prepareAndInstallInitial(config);
  await publishTeacherVoteStarter(config, { databaseName: config.databaseName });
  let prepared = await readPreparedSnapshot(config).catch(() => null);
  await cleanOrphanSnapshots(config, prepared?.id ?? null);
  if (!prepared) prepared = await prepareSnapshot(config);

  const gatewaySecret = randomBytes(32).toString('base64url');
  const childRef = { current: null, stopping: false };
  const sessions = new Map();
  const attempts = { byAddress: new Map(), total: [] };
  const acceptUpload = createUploadLimit({
    directories: Object.values(config.storage), limitBytes: config.storageLimitBytes, maxRequestBytes: MAX_REQUEST_BYTES,
  });
  const resetState = { state: 'ready', error: '', promise: null, lastDurationMs: null };
  let snapshotPreparationPromise = null;
  function prepareNextSnapshot() {
    snapshotPreparationPromise = startSnapshotPreparation(config).then(() => undefined, (error) => {
      console.error('Hoca demosu için temiz kopya hazırlanamadı:', error instanceof Error ? error.message : 'bilinmeyen hata');
    }).finally(() => { snapshotPreparationPromise = null; });
  }
  // dirty: son sıfırlamadan sonra siteyi kullanan oldu mu? dataDate: demo tarihlerinin kurulduğu gün.
  const state = { lastActivityAt: Date.now(), dirty: false, dataDate: freshInstall ? istanbulDate() : '', sessions: [] };
  try {
    const loaded = JSON.parse(await readFile(config.statePath, 'utf8'));
    if (Number.isFinite(loaded.lastActivityAt)) state.lastActivityAt = loaded.lastActivityAt;
    state.dirty = loaded.dirty === true;
    if (!freshInstall && typeof loaded.dataDate === 'string') state.dataDate = loaded.dataDate;
    if (Array.isArray(loaded.sessions)) {
      for (const session of loaded.sessions.slice(-500)) {
        if (typeof session?.key === 'string' && Number.isFinite(session.issuedAt) && Date.now() - session.issuedAt < SESSION_LIMIT_MS) {
          sessions.set(session.key, { issuedAt: session.issuedAt, interactedAt: session.interactedAt ?? session.issuedAt });
        }
      }
    }
  } catch {}

  async function persistState() {
    state.sessions = [...sessions.entries()].map(([key, entry]) => ({ key, issuedAt: entry.issuedAt, interactedAt: entry.interactedAt })).slice(-500);
    const temporary = `${config.statePath}.${randomBytes(10).toString('hex')}.tmp`;
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporary, config.statePath);
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async function resumeNext() {
    childRef.stopping = false;
    const child = startNext(config, gatewaySecret, childRef, handleUnexpectedExit);
    await waitForNext(config, gatewaySecret, childRef);
    return child;
  }

  function scheduleIdleReset() {
    if (scheduleIdleReset.timer) clearTimeout(scheduleIdleReset.timer);
    const remaining = Math.max(1000, state.lastActivityAt + IDLE_LIMIT_MS - Date.now());
    scheduleIdleReset.timer = setTimeout(() => {
      if (!idleResetDue(state.lastActivityAt)) { scheduleIdleReset(); return; }
      if (state.dirty) { void runReset('inactive'); return; }
      // Kullanılmamış temiz veri yeniden kurulmaz; yalnız açık kalan kapı oturumları biter.
      sessions.clear();
      void persistState().catch(() => undefined);
    }, remaining);
  }

  async function markActivity(sessionKey, gameOnly = false) {
    const now = Date.now();
    const entry = sessions.get(sessionKey);
    if (!entry || (gameOnly && gameOnlyLimitReached(entry.interactedAt, now))) return;
    if (!gameOnly) entry.interactedAt = now;
    state.lastActivityAt = now;
    state.dirty = true;
    await persistState().catch(() => undefined);
    scheduleIdleReset();
  }

  async function runReset(reason, keepSessionKey = null) {
    if (resetState.promise) return resetState.promise;
    resetState.state = 'preparing';
    resetState.error = '';
    resetState.promise = (async () => {
      try {
        // Süren hazırlık varsa bitmesini bekle, sonra kopyanın hâlâ var ve bugüne ait olduğunu yeniden denetle.
        await snapshotPreparationPromise;
        const preparedSnapshot = await startSnapshotPreparation(config);
        const elapsed = await resetDatabaseAndFiles(config, () => stopNext(childRef), resumeNext, preparedSnapshot);
        resetState.lastDurationMs = elapsed;
        const kept = keepSessionKey ? sessions.get(keepSessionKey) : null;
        sessions.clear();
        if (kept) sessions.set(keepSessionKey, kept);
        state.lastActivityAt = Date.now();
        state.dirty = false;
        state.dataDate = istanbulDate(preparedSnapshot.seededAt);
        await persistState();
        resetState.state = 'ready';
        scheduleIdleReset();
        prepareNextSnapshot();
        console.info(`Hoca demosu sıfırlandı (${reason}); hazırlık ve yeniden başlatma ${elapsed} ms sürdü.`);
      } catch (error) {
        resetState.state = 'error';
        resetState.error = error instanceof Error ? error.message : 'Sıfırlama başarısız oldu.';
        console.error('Hoca demosu sıfırlanamadı:', resetState.error);
      } finally {
        resetState.promise = null;
      }
    })();
    return resetState.promise;
  }

  let restartCount = 0;
  let restartTimer = null;
  function handleUnexpectedExit(code, signal) {
    if (restartTimer || shuttingDown) return;
    console.error(`Next.js süreci beklenmedik biçimde kapandı (kod ${code ?? 'yok'}, sinyal ${signal ?? 'yok'}).`);
    restartCount += 1;
    if (restartCount >= 5) {
      console.error('Next.js art arda beş kez kapandı; kapı hata koduyla durduruluyor.');
      void shutdown(1);
      return;
    }
    const delay = Math.min(1000 * (2 ** (restartCount - 1)), 16000);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      void resumeNext().then(() => {
        setTimeout(() => { restartCount = 0; }, 60_000).unref?.();
      }).catch((error) => {
        console.error('Next.js yeniden başlatılamadı:', error instanceof Error ? error.message : 'bilinmeyen hata');
        void stopNext(childRef).finally(() => handleUnexpectedExit(1, null));
      });
    }, delay);
  }

  let shuttingDown = false;
  async function shutdown(exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (scheduleIdleReset.timer) clearTimeout(scheduleIdleReset.timer);
    if (nightlyTimer) clearTimeout(nightlyTimer);
    if (restartTimer) clearTimeout(restartTimer);
    await stopNext(childRef);
    await stopSeedProcesses();
    await snapshotPreparationPromise;
    server.close(() => process.exit(exitCode));
    setTimeout(() => process.exit(exitCode), 2000).unref();
  }

  await resumeNext();
  await persistState();
  if (idleResetDue(state.lastActivityAt) && (state.dirty || state.dataDate !== istanbulDate())) void runReset('stale-after-restart');
  else scheduleIdleReset();

  const server = http.createServer(async (request, response) => {
    try {
      const pathName = String(request.url ?? '/').split('?', 1)[0];
      if (pathName === '/healthz' && request.method === 'GET') {
        // Hazırlık başarısız olsa da önceki kopya çalışır; bu yüzden 'error' hizmet kesintisi sayılmaz.
        const serving = resetState.state !== 'preparing' && childRef.current?.exitCode === null;
        response.writeHead(serving ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ status: resetState.state, durationMs: resetState.lastDurationMs }));
        return;
      }
      if (resetState.state === 'preparing') {
        if (pathName === '/__teacher/reset/status' && request.method === 'GET') {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ state: 'preparing' }));
        } else htmlResponse(response, renderPreparing(), 503, {
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        });
        return;
      }
      const origin = resolveRequestOrigin(request.headers.host, config.publicOrigin, config.port);
      if (!origin) { response.writeHead(421, { 'Cache-Control': 'no-store' }); response.end('Bu adres hoca demosuna ait değil.'); return; }
      if (pathName === '/__teacher/unlock' && request.method === 'POST') {
        if (!originMatches(request, config)) { htmlResponse(response, renderGate('İstek kaynağı doğrulanamadı.'), 403); return; }
        let password = '';
        try {
          const form = new URLSearchParams(await readLimitedBody(request, 1024));
          password = form.get('password') ?? '';
        } catch {}
        const permitted = takeAttempt(clientAddress(request, config), attempts);
        const valid = permitted && await verifyPassword(password, config.passwordHash).catch(() => false);
        if (!permitted || !valid) {
          htmlResponse(response, renderGate('Parola yanlış veya giriş denemesi sınırına ulaşıldı.'), permitted ? 401 : 429);
          return;
        }
        const payload = makeCookiePayload();
        const sessionKey = createHash('sha256').update(payload.nonce).digest('hex');
        sessions.set(sessionKey, { issuedAt: payload.issuedAt, interactedAt: payload.issuedAt });
        await markActivity(sessionKey);
        setGateCookie(response, config, signCookiePayload(payload, config.passwordHash));
        response.writeHead(303, { Location: '/hoca', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
        response.end();
        return;
      }
      if (pathName === '/__teacher/activity' && request.method === 'POST') {
        if (!originMatches(request, config)) { response.writeHead(403, { 'Cache-Control': 'no-store' }); response.end(); return; }
        const session = getSession(request, config, sessions);
        if (!session) { response.writeHead(401, { 'Cache-Control': 'no-store' }); response.end(); return; }
        await markActivity(session.sessionKey, request.headers['x-teacher-activity'] === 'game');
        response.writeHead(204, { 'Cache-Control': 'no-store' }); response.end(); return;
      }
      if (pathName === '/__teacher/reset' && request.method === 'POST') {
        if (!originMatches(request, config)) { response.writeHead(403, { 'Cache-Control': 'no-store' }); response.end(); return; }
        const session = getSession(request, config, sessions);
        if (!session) { response.writeHead(401, { 'Cache-Control': 'no-store' }); response.end(); return; }
        // Düğmeye basan hoca parolayı yeniden yazmaz; uygulama oturumları veriyle birlikte sıfırlanır.
        void runReset('button', session.sessionKey);
        response.writeHead(202, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ state: 'preparing' }));
        return;
      }
      if (pathName === '/__teacher/logout' && request.method === 'POST') {
        if (!originMatches(request, config)) { response.writeHead(403, { 'Cache-Control': 'no-store' }); response.end(); return; }
        const session = getSession(request, config, sessions);
        if (session) sessions.delete(session.sessionKey);
        await persistState();
        setGateCookie(response, config, '', 0);
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end('{"ok":true}');
        return;
      }
      if (pathName === '/' || pathName === '/__teacher/login') {
        if (!getSession(request, config, sessions)) { htmlResponse(response, renderGate()); return; }
      }
      const session = getSession(request, config, sessions);
      const teacherPresent = () => [...sessions.values()].some((entry) => !doorSessionExpired(entry.issuedAt));
      if (!session && !(isSandboxedGameRequest(request.method, pathName) && teacherPresent())) {
        if ((request.method === 'GET' || request.method === 'HEAD') && !pathName.startsWith('/api/')) {
          if (pathName === '/' || pathName === '/__teacher/login') { htmlResponse(response, renderGate()); return; }
          response.writeHead(303, { Location: '/', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
          response.end();
          return;
        }
        response.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end('{"error":{"code":"TEACHER_GATE_REQUIRED","message":"Hoca demosu parolası gerekli."}}');
        return;
      }
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method ?? '') && !originMatches(request, config)) {
        response.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end('{"error":{"code":"ORIGIN_REJECTED","message":"İstek kaynağı doğrulanamadı."}}');
        return;
      }
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method ?? '')) await markActivity(session.sessionKey);
      if (!(await acceptUpload(request, response))) {
        // Gövde okunmadan yanıt verilirse tarayıcı mesajı göremeden bağlantı kopar.
        request.resume().once('end', () => {
          response.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          response.end('{"error":{"code":"DEMO_STORAGE_FULL","message":"Yükleme alanı doldu. Devam etmek için “Demoyu sıfırla” düğmesini kullanın."}}');
        });
        return;
      }
      const forwardedHeaders = { ...request.headers };
      for (const name of Object.keys(forwardedHeaders)) {
        if (name.startsWith('x-forwarded-') || name === 'x-real-ip' || name === 'forwarded') delete forwardedHeaders[name];
      }
      forwardedHeaders.host = request.headers.host;
      forwardedHeaders[GATEWAY_HEADER] = gatewaySecret;
      forwardedHeaders['x-forwarded-proto'] = new URL(origin).protocol.slice(0, -1);
      const address = clientAddress(request, config);
      if (isIP(address)) forwardedHeaders['x-forwarded-for'] = address;
      const upstream = http.request({
        hostname: config.host,
        port: config.upstreamPort,
        method: request.method,
        path: request.url,
        headers: forwardedHeaders,
      }, (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
        upstreamResponse.pipe(response);
      });
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(503, { 'Cache-Control': 'no-store' });
        response.end('Hoca demosu geçici olarak kullanılamıyor.');
      });
      request.pipe(upstream);
      request.on('aborted', () => upstream.destroy());
    } catch (error) {
      console.error('Hoca kapısı isteği tamamlayamadı:', error instanceof Error ? error.message : 'bilinmeyen hata');
      if (!response.headersSent) response.writeHead(503, { 'Cache-Control': 'no-store' });
      response.end('Hoca demosu geçici olarak kullanılamıyor.');
    }
  });

  let nightlyTimer;
  function scheduleNightlyReset() {
    if (nightlyTimer) clearTimeout(nightlyTimer);
    nightlyTimer = setTimeout(() => {
      if (idleResetDue(state.lastActivityAt)) void runReset('nightly-04-istanbul');
      scheduleNightlyReset();
    }, Math.max(1000, nextIstanbulFour().getTime() - Date.now()));
  }
  scheduleNightlyReset();

  server.on('error', (error) => {
    console.error('Hoca kapısı açılamadı:', error.message);
    void shutdown(1);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.listenHost, resolve);
  });
  console.info(`Hoca kapısı ${config.listenHost}:${config.port} üzerinde açıldı (${config.publicOrigin}); Next.js yalnız 127.0.0.1:${config.upstreamPort} üzerinde dinliyor.`);
  prepareNextSnapshot();
  process.once('SIGTERM', () => void shutdown(0));
  process.once('SIGINT', () => void shutdown(0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Hoca demosu başlatılamadı:', error instanceof Error ? error.message : 'bilinmeyen hata');
    process.exitCode = 1;
  });
}
