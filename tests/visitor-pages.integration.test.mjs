import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

config({ path: '.env.local' });

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const draftName = 'Yerel Game Jam 2027 Taslağı';
const publishedName = 'Yerel Game Jam 2026';
const archivedName = 'Yerel Game Jam 2025 Arşivi';
const publishedSlug = 'yerel-game-jam-yayinlandi';
const draftSlug = 'yerel-game-jam-taslak';
const archivedSlug = 'yerel-game-jam-arsiv';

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

    const archivedDetailResponse = await fetch(`${baseUrl}/events/${archivedSlug}`);
    const archivedDetail = await archivedDetailResponse.text();
    assert.equal(archivedDetailResponse.status, 200);
    assert.match(archivedDetail, new RegExp(archivedName));
    assert.match(archivedDetail, /21 Haziran 2025/);
    assert.match(archivedDetail, /Tamamlanmış ve ziyaretçi arşivinde gösterilen sentetik etkinlik\./);
    assert.match(archivedDetail, /ARŞİV/);

    for (const unavailableSlug of [draftSlug, 'bulunmayan-etkinlik']) {
      const unavailableResponse = await fetch(`${baseUrl}/events/${unavailableSlug}`);
      const unavailablePage = await unavailableResponse.text();
      assert.equal(unavailableResponse.status, 404, `${unavailableSlug} should return 404`);
      assert.doesNotMatch(unavailablePage, new RegExp(draftName));
    }
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5000).then(() => child.kill('SIGKILL')),
    ]);
  }
});
