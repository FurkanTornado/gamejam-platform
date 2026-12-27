import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Pool } from 'pg';
import { seedDemoData } from '../scripts/seed-demo.mjs';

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

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? [])
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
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
    env: { ...process.env, BETTER_AUTH_URL: baseUrl, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const demoPassword = process.env.DEMO_ACCOUNT_PASSWORD || 'SyntheticDemo!2026Pass';
  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-5000); });

  try {
    const seedClient = await pool.connect();
    try {
      await seedDemoData(seedClient);
    } finally {
      seedClient.release();
    }
    await waitForServer(child, baseUrl, () => logs);
    const visitorResponse = await fetch(baseUrl);
    const visitorPage = await visitorResponse.text();
    assert.equal(visitorResponse.status, 200);
    assert.equal(visitorResponse.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(visitorResponse.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(visitorResponse.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    assert.match(visitorResponse.headers.get('content-security-policy') ?? '', /frame-src 'self'/);
    assert.match(visitorResponse.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(visitorResponse.headers.get('strict-transport-security'), null, 'a local http address must not send HSTS');
    assert.match(visitorPage, /<html lang="tr"/);
    assert.match(visitorPage, /gj-color-mode/);
    assert.match(visitorPage, /prefers-color-scheme: dark/);
    assert.match(visitorPage, /href="#icerik"/);
    assert.match(visitorPage, /aria-label="Ana gezinme"/);
    assert.match(visitorPage, /href="\/winner"[^>]*>Kazanan</);
    assert.match(visitorPage, /href="\/submit"[^>]*>Oyun Ekle</);
    assert.match(visitorPage, /href="\/sign-in"[^>]*>Giriş</);
    assert.doesNotMatch(visitorPage, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i);
    assert.match(visitorPage, new RegExp(publishedName));
    assert.match(visitorPage, new RegExp(`href="/events/${publishedSlug}"`));
    assert.doesNotMatch(visitorPage, new RegExp(draftName));
    assert.doesNotMatch(visitorPage, new RegExp(archivedName));

    const latestPublicResult = await pool.query(
      `SELECT e.slug AS "eventSlug", s.results
       FROM event_result_snapshots s JOIN events e ON e.id = s.event_id
       WHERE e.status IN ('published', 'archived')
         AND COALESCE(e.settings #>> '{visibility,public}', 'false') = 'true'
         AND s.status = 'published' AND s.publish_at <= clock_timestamp()
       ORDER BY s.publish_at DESC, s.snapshot_number DESC, e.id DESC LIMIT 1`,
    );
    const currentFirstPlace = latestPublicResult.rows[0]?.results.filter((game) => game.rank === 1) ?? [];
    assert.ok(currentFirstPlace.length > 0, 'a synthetic public published winner is available');
    const currentEventSlug = latestPublicResult.rows[0].eventSlug;
    let expectedWinnerTarget;
    if (currentFirstPlace.length > 1 || currentFirstPlace.some((game) => game.tied)) {
      expectedWinnerTarget = `/events/${currentEventSlug}/results`;
    } else {
      const gameVisibility = await pool.query(
        `SELECT EXISTS (SELECT 1 FROM event_games WHERE slug = $1 AND published_version_id IS NOT NULL) AS visible`,
        [currentFirstPlace[0].slug],
      );
      expectedWinnerTarget = gameVisibility.rows[0]?.visible
        ? `/games/${currentFirstPlace[0].slug}`
        : `/events/${currentEventSlug}/results`;
    }
    const winnerResponse = await fetch(`${baseUrl}/winner`, { redirect: 'manual' });
    assert.equal(winnerResponse.status, 307);
    assert.equal(winnerResponse.headers.get('location'), expectedWinnerTarget);
    const winnerGameResponse = await fetch(`${baseUrl}/games/demo-yanki-saati`);
    const winnerGame = await winnerGameResponse.text();
    assert.equal(winnerGameResponse.status, 200);
    assert.match(winnerGame, /Dönemin Birincisi/);
    assert.match(winnerGame, /Jürinin saati/);
    assert.match(winnerGame, /Kule yeniden çalışıyor\./);
    assert.match(winnerGame, /<canvas[^>]*aria-hidden="true"/);
    assert.match(winnerGame, /Hareketleri azalt veya aç|Hareketleri azalt/);
    assert.match(winnerGame, /aria-current="page"[^>]*href="\/winner"/);
    assert.match(winnerGame, /96,00/);
    assert.match(winnerGame, /Özgünlük 97,00/);
    assert.match(winnerGame, /Oynanış 95,50/);
    assert.match(winnerGame, /Sunum 95,50/);
    assert.match(winnerGame, /Atölye Kırkiki · Demo Game Jam \d{4}<\/p>/);
    assert.doesNotMatch(winnerGame, /Atölye Kırkiki · Demo Game Jam \d{4} Arşivi/);
    assert.match(winnerGame, /href="\/games\/demo-yanki-saati\/play"/);
    assert.match(winnerGame, /href="\/events\/demo-game-jam-arsiv\/results"/);
    assert.match(winnerGame, /href="\/games"/);
    assert.doesNotMatch(winnerGame, /http:\/\/localhost/);
    assert.match(winnerGame, /Oyun ve oynanış/);
    assert.match(winnerGame, /Ekran görüntüleri/);
    assert.match(winnerGame, /Takım ve katkılar/);
    assert.match(winnerGame, /\/public\/download/);
    assert.match(winnerGame, /<footer/);
    assert.equal((winnerGame.match(/<h1(?:\s|>)/g) ?? []).length, 1, 'winner page renders exactly one h1');
    assert.equal((winnerGame.match(/<main(?:\s|>)/g) ?? []).length, 1, 'winner page renders exactly one main');
    assert.doesNotMatch(winnerGame, /Hareketi durdur/);
    const secondDemoResponse = await fetch(`${baseUrl}/games/demo-sessiz-fener`);
    const secondDemo = await secondDemoResponse.text();
    assert.equal(secondDemoResponse.status, 200);
    assert.doesNotMatch(secondDemo, /Dönemin Birincisi|Jürinin saati|class="[^"]*confetti/);

    // Verify fallback to legacy GameWinnerShowcase when another game wins or rubric has != 3 criteria.
    {
      const origSnap = await pool.query(
        `SELECT s.id::text AS id, s.event_id::text AS "eventId", s.snapshot_number AS "snapshotNumber",
                s.results, s.awards, s.peoples_choice_summary AS "peoplesChoiceSummary", s.rubric_snapshot AS "rubricSnapshot"
         FROM event_result_snapshots s
         JOIN events e ON e.id = s.event_id
         WHERE e.slug = 'demo-game-jam-arsiv' AND s.status = 'published'
         ORDER BY s.snapshot_number DESC
         LIMIT 1`,
      );
      assert.equal(origSnap.rowCount, 1);
      const snap = origSnap.rows[0];
      const maxNumRes = await pool.query(
        `SELECT COALESCE(MAX(snapshot_number), 0)::int AS "maxNum" FROM event_result_snapshots WHERE event_id = $1::bigint`,
        [snap.eventId],
      );
      const uniqueSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const tempEventSlug = `sentetik-eski-kazanan-${uniqueSuffix}`;
      const tempEventRes = await pool.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status, settings)
         SELECT $1, $2, event_year, description, event_date,
                'archived', jsonb_set(settings, '{visibility,public}', 'true'::jsonb)
         FROM events WHERE slug = 'demo-game-jam-arsiv'
         RETURNING id::text AS id`,
        [tempEventSlug, `Sentetik Eski Kazanan ${uniqueSuffix}`],
      );
      const tempEventId = tempEventRes.rows[0].id;
      const tempGameSlug = `sentetik-ikinci-kazanan-${uniqueSuffix}`;
      const tempGameRes = await pool.query(
        `INSERT INTO event_games (event_id, slug, is_demo)
         VALUES ($1::bigint, $2, true)
         RETURNING id::text AS id`,
        [tempEventId, tempGameSlug],
      );
      const tempGameId = tempGameRes.rows[0].id;
      const tempVerRes = await pool.query(
        `INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submission_key, snapshot)
         VALUES ($1::bigint, $2::bigint, 1, 'demo-account-organizer', $3, $4::jsonb)
         RETURNING id::text AS id`,
        [
          tempEventId,
          tempGameId,
          `sentetik-eski-kazanan-${uniqueSuffix}-v1`,
          JSON.stringify({ title: 'Sentetik İkinci Oyun', shortDescription: 'Eski kazanan görünümü kontrolü.', members: [] }),
        ],
      );
      await pool.query(
        `UPDATE event_games SET published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`,
        [tempGameId, tempVerRes.rows[0].id],
      );
      const tempResults = [
        {
          gameId: tempGameId,
          slug: tempGameSlug,
          title: 'Sentetik İkinci Oyun',
          versionId: tempVerRes.rows[0].id,
          versionNumber: 1,
          teamId: null,
          teamName: 'Sentetik Takım',
          members: [],
          score: '92.00',
          criterionAverages: { originality: '92.00', gameplay: '92.00', presentation: '92.00' },
          rank: 1,
          tied: false,
          evaluationCount: 1,
        },
      ];
      const tempAwards = [
        {
          categoryKey: 'rank-1',
          categoryLabel: 'Birincilik',
          kind: 'rank',
          gameId: tempGameId,
          gameSlug: tempGameSlug,
          gameTitle: 'Sentetik İkinci Oyun',
          teamName: 'Sentetik Takım',
          reason: 'Sentetik test.',
          rank: 1,
        },
      ];
      try {
        await pool.query(
          `INSERT INTO event_result_snapshots (
             event_id, snapshot_number, status, results, awards, peoples_choice_summary,
             rubric_snapshot, finalized_by, publish_at, published_by, published_at
           ) VALUES (
             $1::bigint, 1, 'published', $2::jsonb, $3::jsonb, '[]'::jsonb,
             $4::jsonb, 'demo-account-organizer', clock_timestamp(),
             'demo-account-organizer', clock_timestamp()
           )`,
          [tempEventId, JSON.stringify(tempResults), JSON.stringify(tempAwards), JSON.stringify(snap.rubricSnapshot)],
        );
        const otherWinnerHtml = await (await fetch(`${baseUrl}/games/${tempGameSlug}`)).text();
        assert.match(otherWinnerHtml, /Dönemin Birincisi/);
        assert.match(otherWinnerHtml, /Hareketi durdur/);
        assert.ok((otherWinnerHtml.match(/class="[^"]*confetti/g) ?? []).length >= 70);
        assert.doesNotMatch(otherWinnerHtml, /Jürinin saati/);
      } finally {
        await pool.query(`UPDATE event_games SET published_version_id = NULL, published_at = NULL WHERE id = $1::bigint`, [tempGameId]);
        await pool.query(
          `UPDATE events SET status = 'draft', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb) WHERE id = $1::bigint`,
          [tempEventId],
        );
      }

      // Verify future-scheduled and revoked snapshots leak zero winner info on HTML and RSC.
      assert.ok(maxNumRes.rows[0].maxNum >= 1);
      const hiddenYankiEvent = await pool.query(
        `SELECT id::text AS id FROM events WHERE slug = 'demo-game-jam-arsiv'`,
      );
      const archiveEventId = hiddenYankiEvent.rows[0].id;
      const clientForHide = await pool.connect();
      try {
        await clientForHide.query(`ALTER TABLE event_result_snapshots DISABLE TRIGGER USER`);
        await clientForHide.query(
          `UPDATE event_result_snapshots SET publish_at = clock_timestamp() + interval '1 day' WHERE id = $1::bigint`,
          [snap.id],
        );
        const futureGameHtml = await (await fetch(`${baseUrl}/games/demo-yanki-saati`)).text();
        const futureGameRsc = await (await fetch(`${baseUrl}/games/demo-yanki-saati`, { headers: { RSC: '1' } })).text();
        assert.doesNotMatch(futureGameHtml, /Dönemin Birincisi|Jürinin saati|Kule yeniden çalışıyor|96,00/);
        assert.doesNotMatch(futureGameRsc, /Dönemin Birincisi|Jürinin saati|Kule yeniden çalışıyor|96,00/);

        await clientForHide.query(
          `UPDATE event_result_snapshots
           SET status = 'revoked', revoked_by = 'demo-account-organizer', revoked_at = clock_timestamp(),
               revoke_reason = 'Sentetik gizlilik kontrolü', publish_at = clock_timestamp() - interval '1 day'
           WHERE id = $1::bigint`,
          [snap.id],
        );
        const revokedGameHtml = await (await fetch(`${baseUrl}/games/demo-yanki-saati`)).text();
        const revokedGameRsc = await (await fetch(`${baseUrl}/games/demo-yanki-saati`, { headers: { RSC: '1' } })).text();
        assert.doesNotMatch(revokedGameHtml, /Dönemin Birincisi|Jürinin saati|Kule yeniden çalışıyor|96,00/);
        assert.doesNotMatch(revokedGameRsc, /Dönemin Birincisi|Jürinin saati|Kule yeniden çalışıyor|96,00/);

        // Verify 2-criterion rubric falls back to legacy GameWinnerShowcase.
        const twoCriteria = snap.rubricSnapshot.slice(0, 2);
        await clientForHide.query(
          `UPDATE event_result_snapshots
           SET status = 'published', revoked_by = NULL, revoked_at = NULL, revoke_reason = '',
               rubric_snapshot = $2::jsonb
           WHERE id = $1::bigint`,
          [snap.id, JSON.stringify(twoCriteria)],
        );
        const twoCritHtml = await (await fetch(`${baseUrl}/games/demo-yanki-saati`)).text();
        assert.match(twoCritHtml, /Dönemin Birincisi/);
        assert.match(twoCritHtml, /Hareketi durdur/);
        assert.ok((twoCritHtml.match(/class="[^"]*confetti/g) ?? []).length >= 70);
        assert.doesNotMatch(twoCritHtml, /Jürinin saati/);
      } finally {
        await clientForHide.query(
          `UPDATE event_result_snapshots
           SET status = 'published', revoked_by = NULL, revoked_at = NULL, revoke_reason = '',
               publish_at = clock_timestamp() - interval '1 day', rubric_snapshot = $2::jsonb
           WHERE id = $1::bigint`,
          [snap.id, JSON.stringify(snap.rubricSnapshot)],
        );
        await clientForHide.query(`ALTER TABLE event_result_snapshots ENABLE TRIGGER USER`);
        clientForHide.release();
      }
      assert.ok(archiveEventId);
    }

    const submitVisitor = await fetch(`${baseUrl}/submit`);
    const submitVisitorPage = await submitVisitor.text();
    assert.equal(submitVisitor.status, 200);
    assert.match(submitVisitorPage, /Oyun ekle/);
    assert.match(submitVisitorPage, /name="email"/);
    const signInVisitor = await fetch(`${baseUrl}/sign-in`);
    const signInVisitorPage = await signInVisitor.text();
    assert.equal(signInVisitor.status, 200);
    assert.match(signInVisitorPage, /name="email"/);
    assert.doesNotMatch(signInVisitorPage + submitVisitorPage, /Organizatör olarak giriş yap/);
    const gamesPage = await (await fetch(`${baseUrl}/games`)).text();
    assert.ok(gamesPage.indexOf('Ana gezinme') > -1 && gamesPage.indexOf('Ana gezinme') < gamesPage.indexOf('id="icerik"'), 'games list keeps the shared header outside its loading state');

    async function signInDemo(email, ip) {
      const response = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          origin: baseUrl,
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({ email, password: demoPassword }),
      });
      assert.equal(response.status, 200, `demo sign-in failed for ${email}: ${await response.clone().text()}`);
      return cookieFrom(response);
    }

    const participantCookie = await signInDemo('demo-participant@gamejam.invalid', '198.51.100.31');
    const participantAccountResponse = await fetch(`${baseUrl}/sign-in`, { headers: { cookie: participantCookie } });
    const participantAccount = await participantAccountResponse.text();
    assert.equal(participantAccountResponse.status, 200);
    assert.match(participantAccount, /Hesabım/);
    assert.match(participantAccount, /href="\/events\/demo-yarismasi-suruyor\/team"/);
    const participantSubmit = await fetch(`${baseUrl}/submit`, { headers: { cookie: participantCookie }, redirect: 'manual' });
    assert.equal(participantSubmit.status, 307);
    assert.equal(participantSubmit.headers.get('location'), '/events/demo-yarismasi-suruyor/team');

    const organizerCookie = await signInDemo('demo-organizer@gamejam.invalid', '198.51.100.32');
    const organizerAccountResponse = await fetch(`${baseUrl}/sign-in`, { headers: { cookie: organizerCookie } });
    const organizerAccount = await organizerAccountResponse.text();
    assert.equal(organizerAccountResponse.status, 200);
    assert.match(organizerAccount, /Etkinlik yönetimi/);
    const organizerSubmit = await fetch(`${baseUrl}/submit`, { headers: { cookie: organizerCookie } });
    const organizerSubmitPage = await organizerSubmit.text();
    assert.equal(organizerSubmit.status, 200);
    assert.match(organizerSubmitPage, /takım üyeliğin görünmüyor/);

    {
      const hidden = await pool.query(
        `UPDATE events e SET settings = jsonb_set(e.settings, '{visibility,public}', 'false'::jsonb)
         WHERE COALESCE(e.settings #>> '{visibility,public}', 'false') = 'true'
           AND EXISTS (
             SELECT 1 FROM event_result_snapshots s
             WHERE s.event_id = e.id AND s.status = 'published' AND s.publish_at <= clock_timestamp()
           )
         RETURNING e.id::text AS "eventId"`,
      );
      assert.ok(hidden.rowCount > 0, 'synthetic visible results were hidden for the no-result checks');

      try {
        const unavailableWinner = await fetch(`${baseUrl}/winner`);
        const unavailableWinnerPage = await unavailableWinner.text();
        assert.equal(unavailableWinner.status, 404);
        assert.doesNotMatch(unavailableWinnerPage, /Kazanan/);
        const noWinnerHtml = await (await fetch(baseUrl)).text();
        const noWinnerRscResponse = await fetch(baseUrl, { headers: { RSC: '1' } });
        const noWinnerRsc = await noWinnerRscResponse.text();
        assert.equal(noWinnerRscResponse.status, 200);
        assert.doesNotMatch(noWinnerHtml, /href="\/winner"/);
        assert.doesNotMatch(noWinnerRsc, /href="\\?\/winner|href="\/winner/);

        const futureEvent = await pool.query(
          `INSERT INTO events (slug, name, event_year, description, event_date, status, settings)
           SELECT 'sentetik-ileri-tarihli-sonuc', 'Sentetik İleri Tarihli Sonuç', event_year, description, event_date,
                  'archived', jsonb_set(settings, '{visibility,public}', 'true'::jsonb)
           FROM events WHERE slug = 'demo-game-jam-arsiv'
           ON CONFLICT (slug) DO UPDATE SET settings = EXCLUDED.settings
           RETURNING id::text`,
        );
        await pool.query(
          `INSERT INTO event_result_snapshots (
             event_id, snapshot_number, status, results, awards, peoples_choice_summary,
             rubric_snapshot, finalized_by, publish_at, published_by, published_at
           ) SELECT
             $1::bigint, 1, 'published', previous.results, previous.awards,
             previous.peoples_choice_summary, previous.rubric_snapshot,
             'demo-account-organizer', clock_timestamp() + interval '10 years',
             'demo-account-organizer', clock_timestamp()
           FROM event_result_snapshots previous JOIN events e ON e.id = previous.event_id
           WHERE e.slug = 'demo-game-jam-arsiv' AND previous.status = 'published'
             AND NOT EXISTS (SELECT 1 FROM event_result_snapshots WHERE event_id = $1::bigint)`,
          [futureEvent.rows[0].id],
        );
        const futureWinner = await fetch(`${baseUrl}/winner`);
        assert.equal(futureWinner.status, 404);
        const futureWinnerHtml = await (await fetch(baseUrl)).text();
        const futureWinnerRsc = await (await fetch(baseUrl, { headers: { RSC: '1' } })).text();
        assert.doesNotMatch(futureWinnerHtml, /href="\/winner"/);
        assert.doesNotMatch(futureWinnerRsc, /href="\\?\/winner|href="\/winner/);
      } finally {
        await pool.query(
          `UPDATE events SET settings = jsonb_set(settings, '{visibility,public}', 'true'::jsonb)
           WHERE id = ANY($1::bigint[])`,
          [hidden.rows.map((row) => row.eventId)],
        );
        await pool.query("UPDATE events SET status = 'draft' WHERE slug = 'sentetik-ileri-tarihli-sonuc'");
      }
    }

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

    const unavailableDbPort = await reservePort();
    const unavailableDbUrl = `http://127.0.0.1:${unavailableDbPort}`;
    const unavailableDbServer = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(unavailableDbPort)], {
      cwd: rootDirectory,
      env: { ...process.env, DATABASE_URL: 'postgresql://synthetic@127.0.0.1:1/unavailable', NEXT_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let unavailableDbLogs = '';
    unavailableDbServer.stderr.setEncoding('utf8');
    unavailableDbServer.stderr.on('data', (chunk) => { unavailableDbLogs = `${unavailableDbLogs}${chunk}`.slice(-3000); });
    try {
      await waitForServer(unavailableDbServer, `${unavailableDbUrl}/sign-in`, () => unavailableDbLogs);
      const fallbackResponse = await fetch(`${unavailableDbUrl}/sign-in`);
      const fallbackPage = await fallbackResponse.text();
      assert.equal(fallbackResponse.status, 200, 'public sign-in page survives a short database outage');
      assert.match(fallbackPage, /Ana gezinme/);
      assert.match(fallbackPage, /name="email"/);
      assert.doesNotMatch(fallbackPage, /href="\/winner"/);
    } finally {
      unavailableDbServer.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => unavailableDbServer.once('exit', resolve)),
        delay(5000).then(() => unavailableDbServer.kill('SIGKILL')),
      ]);
    }

    const isolatedGameResponse = await fetch(`${baseUrl}/api/game-content/not-a-version/public/index.html`);
    const isolatedGamePolicy = isolatedGameResponse.headers.get('content-security-policy') ?? '';
    assert.match(isolatedGamePolicy, /^sandbox allow-scripts allow-pointer-lock;/);
    assert.match(isolatedGamePolicy, /frame-ancestors 'self'/);
    assert.doesNotMatch(isolatedGamePolicy, /frame-ancestors 'none'/);

    const countdownSource = await readFile(countdownSourceUrl, 'utf8');
    assert.match(countdownSource, /T00:00:00\+03:00/);
    assert.doesNotMatch(countdownSource, /T00:00:00Z/);
  } finally {
    await pool.end();
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5000).then(() => child.kill('SIGKILL')),
    ]);
  }
});
