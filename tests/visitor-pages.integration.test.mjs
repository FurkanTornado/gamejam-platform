import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

config({ path: '.env.local' });

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const countdownSourceUrl = new URL('../src/app/components/event-countdown.tsx', import.meta.url);
const draftName = 'Yerel Game Jam 2027 Taslağı';
const publishedName = 'Yerel Game Jam 2026';
const archivedName = 'Yerel Game Jam 2025 Arşivi';
const publishedSlug = 'yerel-game-jam-yayinlandi';
const draftSlug = 'yerel-game-jam-taslak';
const archivedSlug = 'yerel-game-jam-arsiv';

function relativeLuminance(hex) {
  const raw = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const v = Number.parseInt(raw.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readCssVar(html, varName) {
  const match = html.match(new RegExp(`${varName}:\\s*(#[0-9a-fA-F]{6})`));
  return match ? match[1] : null;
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

async function waitForServer(child, url, getLogs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Next.js server exited early. ${getLogs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready. ${getLogs()}`);
}

test('visitor routes show published events and keep drafts and archives in their own views', async () => {
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: rootDirectory,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-5000); });

  try {
    await waitForServer(child, baseUrl, () => logs);
    const visitorResponse = await fetch(baseUrl);
    const visitorPage = await visitorResponse.text();
    assert.equal(visitorResponse.status, 200);
    assert.equal(visitorResponse.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(visitorResponse.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(visitorResponse.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    assert.match(visitorResponse.headers.get('content-security-policy') ?? '', /frame-src 'self'/);
    assert.match(visitorResponse.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    const appUrlUsesHttps = /^https:\/\//i.test(process.env.BETTER_AUTH_URL ?? '');
    assert.equal(Boolean(visitorResponse.headers.get('strict-transport-security')), appUrlUsesHttps);
    assert.match(visitorPage, /<html lang="tr"/);
    assert.match(visitorPage, /gj-color-mode/);
    assert.match(visitorPage, /prefers-color-scheme: dark/);
    assert.match(visitorPage, /href="#icerik"/);
    assert.doesNotMatch(visitorPage, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i);
    assert.match(visitorPage, new RegExp(publishedName));
    assert.match(visitorPage, new RegExp(`href="/events/${publishedSlug}"`));
    assert.doesNotMatch(visitorPage, new RegExp(draftName));
    assert.doesNotMatch(visitorPage, new RegExp(archivedName));

    const archiveResponse = await fetch(`${baseUrl}/archive`);
    const archivePage = await archiveResponse.text();
    assert.equal(archiveResponse.status, 200);
    assert.match(archivePage, new RegExp(archivedName));
    assert.match(archivePage, new RegExp(`href="/events/${archivedSlug}"`));
    assert.doesNotMatch(archivePage, new RegExp(draftName));
    assert.doesNotMatch(archivePage, new RegExp(publishedName));

    const publishedDetailResponse = await fetch(`${baseUrl}/events/${publishedSlug}`);
    const publishedDetail = await publishedDetailResponse.text();
    assert.equal(publishedDetailResponse.status, 200);
    assert.match(publishedDetail, new RegExp(publishedName));
    assert.match(publishedDetail, /17 Ekim 2026/);
    assert.match(publishedDetail, /Katılımcıların kısa sürede özgün oyunlar geliştirdiği sentetik bir etkinlik\./);
    assert.match(publishedDetail, /YAYINDA/);
    assert.match(publishedDetail, new RegExp(`data-event-slug="${publishedSlug}"`));
    assert.doesNotMatch(publishedDetail, /Etkinlik aşamaları|Destekçiler|Sık sorulan sorular/);

    // Verify dual-mode event theme contrast stays >= 4.5:1.
    for (const mode of ['light', 'dark']) {
      const bg = readCssVar(publishedDetail, `--ev-${mode}-bg`);
      const surface = readCssVar(publishedDetail, `--ev-${mode}-surface`);
      const text = readCssVar(publishedDetail, `--ev-${mode}-text`);
      const muted = readCssVar(publishedDetail, `--ev-${mode}-muted`);
      const accent = readCssVar(publishedDetail, `--ev-${mode}-accent`);
      const accentInk = readCssVar(publishedDetail, `--ev-${mode}-accent-ink`);
      assert.ok(bg && surface && text && muted && accent && accentInk, `missing ${mode} theme vars`);
      assert.ok(contrastRatio(text, bg) >= 4.5, `${mode} text/bg contrast < 4.5`);
      assert.ok(contrastRatio(text, surface) >= 4.5, `${mode} text/surface contrast < 4.5`);
      assert.ok(contrastRatio(muted, surface) >= 4.5, `${mode} muted/surface contrast < 4.5`);
      assert.ok(contrastRatio(accent, surface) >= 4.5, `${mode} accent/surface contrast < 4.5`);
      assert.ok(contrastRatio(accentInk, accent) >= 4.5, `${mode} accentInk/accent contrast < 4.5`);
    }

    const archivedDetailResponse = await fetch(`${baseUrl}/events/${archivedSlug}`);
    const archivedDetail = await archivedDetailResponse.text();
    assert.equal(archivedDetailResponse.status, 200);
    assert.match(archivedDetail, new RegExp(archivedName));
    assert.match(archivedDetail, /21 Haziran 2025/);
    assert.match(archivedDetail, /Tamamlanmış ve ziyaretçi arşivinde gösterilen sentetik etkinlik\./);
    assert.match(archivedDetail, /ARŞİV/);
    assert.match(archivedDetail, new RegExp(`data-event-slug="${archivedSlug}"`));

    for (const unavailableSlug of [draftSlug, 'bulunmayan-etkinlik']) {
      const unavailableResponse = await fetch(`${baseUrl}/events/${unavailableSlug}`);
      const unavailablePage = await unavailableResponse.text();
      assert.equal(unavailableResponse.status, 404, `${unavailableSlug} should return 404`);
      assert.match(unavailablePage, /Bu sayfa burada yok\./);
      assert.match(unavailablePage, /href="\/"|\\"href\\":\\"\/\\"/);
      assert.doesNotMatch(unavailablePage, new RegExp(draftName));
    }

    const unavailableApplicantRoute = await fetch(`${baseUrl}/events/bulunmayan-etkinlik/apply`);
    assert.equal(unavailableApplicantRoute.status, 404, 'participant loading UI must preserve a missing event 404');

    const isolatedGameResponse = await fetch(`${baseUrl}/api/game-content/not-a-version/public/index.html`);
    const isolatedGamePolicy = isolatedGameResponse.headers.get('content-security-policy') ?? '';
    assert.match(isolatedGamePolicy, /^sandbox allow-scripts allow-pointer-lock;/);
    assert.match(isolatedGamePolicy, /frame-ancestors 'self'/);
    assert.doesNotMatch(isolatedGamePolicy, /frame-ancestors 'none'/);

    const countdownSource = await readFile(countdownSourceUrl, 'utf8');
    assert.match(countdownSource, /T00:00:00\+03:00/);
    assert.doesNotMatch(countdownSource, /T00:00:00Z/);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5000).then(() => child.kill('SIGKILL')),
    ]);
  }
});
