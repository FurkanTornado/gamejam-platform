import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));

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
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Next.js server exited early. ${getLogs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Keep waiting while the local server starts.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready. ${getLogs()}`);
}

function databaseUrlFor(baseUrl, databaseName) {
  const url = new URL(baseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function assertListedCount(html, count) {
  const text = html.replace(/<!--.*?-->/gs, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, new RegExp(`${count} oyun listeleniyor`));
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    delay(5000).then(() => child.kill('SIGKILL')),
  ]);
}

test('home game showcase, safe winner priority, server genre filter, and empty game state', { timeout: 180_000 }, async () => {
  const baseDatabaseUrl = process.env.DATABASE_URL;
  assert.ok(baseDatabaseUrl, 'DATABASE_URL must point to the temporary integration cluster');
  const databaseName = `gamejam_home_${crypto.randomUUID().replaceAll('-', '')}`;
  const databaseUrl = databaseUrlFor(baseDatabaseUrl, databaseName);
  const adminPool = new Pool({ connectionString: baseDatabaseUrl });
  const tempRoot = await mkdtemp(join(tmpdir(), 'gamejam-home-showcase-'));
  const storageDirs = {
    PRIVATE_DOCUMENT_STORAGE_DIR: join(tempRoot, 'private-documents'),
    GAME_STORAGE_DIR: join(tempRoot, 'games'),
    SOCIAL_STORAGE_DIR: join(tempRoot, 'social'),
  };
  await Promise.all(Object.values(storageDirs).map((directory) => mkdir(directory)));

  let appPool;
  let child;
  let logs = '';
  let databaseCreated = false;
  try {
    await adminPool.query(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;
    const environment = {
      ...process.env,
      ...storageDirs,
      DATABASE_URL: databaseUrl,
      BETTER_AUTH_SECRET: 'synthetic-home-showcase-secret-0123456789abcdef',
      GAME_SCANNER_ADAPTER: 'synthetic_dev',
      SOCIAL_SCANNER_ADAPTER: 'synthetic_dev',
      NEXT_TELEMETRY_DISABLED: '1',
    };
    execFileSync(process.execPath, ['scripts/migrate.mjs'], { cwd: rootDirectory, env: environment, stdio: 'pipe' });

    appPool = new Pool({ connectionString: databaseUrl });
    const suffix = crypto.randomUUID().slice(0, 8);
    const eventSlug = `showcase-event-${suffix}`;
    const event = await appPool.query(
      `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
       VALUES ($1, $2, EXTRACT(YEAR FROM CURRENT_DATE)::int, CURRENT_DATE, 'Sentetik Alan', 'Yayımlanmış sentetik etkinlik.', 'published')
       RETURNING id::text AS id`,
      [eventSlug, `Sentetik Vitrin Etkinliği ${suffix}`],
    );
    const eventId = event.rows[0].id;
    const organizerId = `home-showcase-${suffix}`;
    await appPool.query(
      `INSERT INTO "user"(id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`,
      [organizerId, 'Sentetik Vitrin Organizatörü', `${organizerId}@example.test`],
    );

    const port = await reservePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: rootDirectory,
      env: { ...environment, BETTER_AUTH_URL: baseUrl },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-6000); });
    await waitForServer(child, baseUrl, () => logs);

    const emptyHomeResponse = await fetch(baseUrl);
    const emptyHome = await emptyHomeResponse.text();
    assert.equal(emptyHomeResponse.status, 200);
    assert.match(emptyHome, /Sentetik Vitrin Etkinliği/);
    assert.doesNotMatch(emptyHome, /home-game-showcase-track|Katılan oyunlardan bir seçki/);
    const eventResponse = await fetch(`${baseUrl}/events/${eventSlug}`);
    assert.equal(eventResponse.status, 200, 'the published event still opens when there are no published games');

    async function makeGame(suffixPart, title, genre) {
      const slug = `showcase-${suffixPart}-${suffix}`;
      const game = await appPool.query(
        `INSERT INTO event_games(event_id, slug, is_demo)
         VALUES ($1::bigint, $2, false) RETURNING id::text AS id`,
        [eventId, slug],
      );
      const version = await appPool.query(
        `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
         VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
        [eventId, game.rows[0].id, organizerId, `home-${suffixPart}-${suffix}`, JSON.stringify({ title, genre, shortDescription: `Sentetik tanıtım: ${title}` })],
      );
      await appPool.query(
        `UPDATE event_games SET published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`,
        [game.rows[0].id, version.rows[0].id],
      );
      return { slug, title };
    }

    const first = await makeGame('first', `Sentetik Platform A ${suffix}`, 'İzometrik');
    const second = await makeGame('second', `Sentetik Platform B ${suffix}`, ' izometrik  ');
    const third = await makeGame('future', `Sentetik Bulmaca C ${suffix}`, 'Puzzle');
    const dueResults = [
      { slug: first.slug, rank: 1, tied: true },
      { slug: second.slug, rank: 1, tied: true },
      { slug: third.slug, rank: 3, tied: false },
    ];
    const futureResults = [
      { slug: third.slug, rank: 1, tied: false },
      { slug: first.slug, rank: 2, tied: false },
      { slug: second.slug, rank: 3, tied: false },
    ];
    const rubric = [{ key: 'design', name: 'Tasarım', weight: 100 }];
    await appPool.query(
      `INSERT INTO event_result_snapshots(event_id, snapshot_number, status, results, awards, peoples_choice_summary, rubric_snapshot, finalized_by, publish_at, published_by, published_at)
       VALUES ($1::bigint, 1, 'published', $2::jsonb, '[]'::jsonb, '[]'::jsonb, $3::jsonb, $4, clock_timestamp() - interval '1 day', $4, clock_timestamp())`,
      [eventId, JSON.stringify(dueResults), JSON.stringify(rubric), organizerId],
    );
    await appPool.query(
      `INSERT INTO event_result_snapshots(event_id, snapshot_number, status, results, awards, peoples_choice_summary, rubric_snapshot, finalized_by, publish_at, published_by, published_at)
       VALUES ($1::bigint, 2, 'published', $2::jsonb, '[]'::jsonb, '[]'::jsonb, $3::jsonb, $4, clock_timestamp() + interval '10 years', $4, clock_timestamp())`,
      [eventId, JSON.stringify(futureResults), JSON.stringify(rubric), organizerId],
    );

    const homeResponse = await fetch(baseUrl);
    const home = await homeResponse.text();
    assert.equal(homeResponse.status, 200);
    const showcaseSlugs = [...home.matchAll(/data-showcase-index="\d+" data-game-slug="([a-z0-9-]+)"/g)].map((match) => match[1]);
    assert.deepEqual(showcaseSlugs.slice(0, 3), [first.slug, second.slug, third.slug], 'visible first-place games lead the showcase and the scheduled winner does not');
    assert.match(home, /href="\/events\/showcase-event-[a-f0-9-]+\/results"[^>]*>Kazanan sayfasını gör/);
    const selectedGames = home.match(/<section[^>]*aria-labelledby="home-games-heading"[\s\S]*?<\/section>/)?.[0] ?? '';
    assert.equal((selectedGames.match(/data-game-winner="true"/g) ?? []).length, 2, 'all shared first-place cards receive the winner mark');
    assert.doesNotMatch(selectedGames, new RegExp(`data-game-slug="${third.slug}" data-game-winner="true"`));

    const filteredResponse = await fetch(`${baseUrl}/games?tur=${encodeURIComponent('İZOMETRİK')}`);
    const filtered = await filteredResponse.text();
    assert.equal(filteredResponse.status, 200);
    assertListedCount(filtered, 2);
    assert.match(filtered, new RegExp(first.title));
    assert.match(filtered, new RegExp(second.title));
    assert.doesNotMatch(filtered, new RegExp(third.title));
    const genreOptions = [...filtered.matchAll(/<a[^>]*href="\/games\?tur=[^"]+"[^>]*>([^<]+)<\/a>/g)].map((match) => match[1]);
    assert.equal(genreOptions.filter((label) => label.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR') === 'izometrik').length, 1, 'Turkish case and whitespace variants collapse to one option');
    const activeChoices = [...filtered.matchAll(/<a[^>]*aria-current="true"[^>]*>([^<]+)<\/a>/g)].map((match) => match[1]);
    assert.equal(activeChoices.length, 1, 'exactly one genre choice is marked as active');
    assert.equal(activeChoices[0].trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR'), 'izometrik');

    const allGames = await (await fetch(`${baseUrl}/games`)).text();
    const listedSlugs = [...allGames.matchAll(/data-game-slug="([^"]+)" data-game-winner="(true|false)"/g)].map((match) => match[2]);
    assert.deepEqual(listedSlugs, ['true', 'true', 'false'], 'first-place games open the games list');

    const unknownResponse = await fetch(`${baseUrl}/games?tur=not-a-real-genre`);
    const unknown = await unknownResponse.text();
    assert.equal(unknownResponse.status, 200);
    assertListedCount(unknown, 3);
    assert.match(unknown, new RegExp(third.title));

    const malformedResponse = await fetch(`${baseUrl}/games?tur=${encodeURIComponent('İzometrik')}&tur=Puzzle`);
    const malformed = await malformedResponse.text();
    assert.equal(malformedResponse.status, 200);
    assertListedCount(malformed, 3);
    assert.match(malformed, new RegExp(first.title));
    assert.match(malformed, new RegExp(third.title));
  } finally {
    await stopChild(child);
    if (appPool) await appPool.end();
    if (databaseCreated) {
      await adminPool.query(`DROP DATABASE "${databaseName}"`);
    }
    await adminPool.end();
    await rm(tempRoot, { recursive: true, force: true });
  }
});
