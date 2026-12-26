import { Client } from 'pg';
import { config } from 'dotenv';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
import path, { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { hashPassword } from 'better-auth/crypto';

config({ path: '.env.local' });

function dateOffset(offset) {
  const date = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function atIstanbulTime(date, hour) {
  return `${date}T${hour}:00:00+03:00`;
}

const TODAY = dateOffset(0);
const ARCHIVE_DATE = dateOffset(-30);
const ACTIVE_DATE = TODAY;
const APPLICATION_DATE = dateOffset(14);
const DEMO_EVENT = {
  slug: 'demo-game-jam-arsiv',
  name: `Demo Game Jam ${ARCHIVE_DATE.slice(0, 4)} Arşivi`,
  year: Number(ARCHIVE_DATE.slice(0, 4)),
  description: 'Tamamlanmış, sonuçları yayımlanmış kurgusal demo Game Jam etkinliği.',
  date: ARCHIVE_DATE,
  status: 'archived',
  startsAt: atIstanbulTime(dateOffset(-31), '09'),
  endsAt: atIstanbulTime(dateOffset(-29), '18'),
};

const DEMO_LIFECYCLE_EVENTS = [
  {
    slug: 'demo-yarismasi-suruyor',
    name: `Demo Yarışması Sürüyor ${ACTIVE_DATE.slice(0, 4)}`,
    year: Number(ACTIVE_DATE.slice(0, 4)),
    description: 'Yarışma günleri devam eden kurgusal demo etkinliği.',
    date: ACTIVE_DATE,
    registrationOpen: dateOffset(-30),
    registrationClose: dateOffset(-14),
    startsAt: atIstanbulTime(dateOffset(-1), '23'),
    endsAt: atIstanbulTime(dateOffset(1), '23'),
  },
  {
    slug: 'demo-basvuru-acik',
    name: `Demo Başvurusu Açık ${APPLICATION_DATE.slice(0, 4)}`,
    year: Number(APPLICATION_DATE.slice(0, 4)),
    description: 'Başvuru dönemi açık olan kurgusal demo etkinliği.',
    date: APPLICATION_DATE,
    registrationOpen: TODAY,
    registrationClose: dateOffset(7),
    startsAt: atIstanbulTime(APPLICATION_DATE, '09'),
    endsAt: atIstanbulTime(dateOffset(16), '18'),
  },
];

const DEMO_EVENT_SLUGS = [DEMO_EVENT.slug, ...DEMO_LIFECYCLE_EVENTS.map((event) => event.slug)];

const DEMO_AUTHOR_ID = 'synthetic-game-demo-author';
const DEMO_AUTHOR_EMAIL = 'demo-author@synthetic.invalid';

const DEMO_ACCOUNTS = [
  { id: 'demo-account-organizer', name: 'Demo Organizatör', email: 'demo-organizer@gamejam.invalid', role: 'organizer', teamKey: null, roleType: null },
  { id: 'demo-account-participant', name: 'Demo Katılımcı', email: 'demo-participant@gamejam.invalid', role: 'participant', teamKey: 'kuzey', roleType: 'programmer' },
  { id: 'demo-account-participant-2', name: 'Demo Katılımcı 2', email: 'demo-participant-2@gamejam.invalid', role: 'participant', teamKey: 'fener', roleType: 'designer' },
  { id: 'demo-account-instructor', name: 'Demo Eğitmen', email: 'demo-instructor@gamejam.invalid', role: 'instructor', teamKey: null, roleType: null },
  { id: 'demo-account-jury', name: 'Demo Jüri', email: 'demo-jury@gamejam.invalid', role: 'jury', teamKey: null, roleType: null },
];

const DEMO_TEAMS = [
  { key: 'kuzey', name: 'Kuzey Atölyesi', description: 'Demo etkinlik için kurgusal geliştirme takımı.', emblemShape: 'hexagon', emblemColor: '#4f46e5' },
  { key: 'fener', name: 'Fener Stüdyo', description: 'Demo etkinlik için kurgusal tasarım ve ses takımı.', emblemShape: 'diamond', emblemColor: '#0f766e' },
];

const DEMO_ACCOUNT_IDS = DEMO_ACCOUNTS.map((account) => account.id);
const ALL_DEMO_USER_IDS = [DEMO_AUTHOR_ID, ...DEMO_ACCOUNT_IDS];

function createDeflatedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const filename = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(filename.length, 26);
    locals.push(local, filename, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, filename);

    offset += local.length + filename.length + compressed.length;
  }
  const directoryBytes = Buffer.concat(centrals);
  const localBytes = Buffer.concat(locals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, directoryBytes, end]);
}

function pngChunk(type, data) {
  const tag = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tag, data]);
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  body.copy(output, 4);
  output.writeUInt32BE(crc32(body), 8 + data.length);
  return output;
}

function makeCover(upper, lower) {
  const width = 480;
  const height = 300;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 4);
    raw[row] = 0;
    const mix = y / height;
    for (let x = 0; x < width; x += 1) {
      const i = row + 1 + x * 4;
      raw[i] = Math.round(upper[0] * (1 - mix) + lower[0] * mix);
      raw[i + 1] = Math.round(upper[1] * (1 - mix) + lower[1] * mix);
      raw[i + 2] = Math.round(upper[2] * (1 - mix) + lower[2] * mix);
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function demoManifest() {
  const playableHtml = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Yıldız Patikası</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #10172b; color: #f8fafc; font: 16px/1.4 system-ui, sans-serif; display: grid; min-height: 100vh; place-items: center; }
  main { text-align: center; padding: 16px; width: min(100%, 760px); }
  h1 { margin: 0 0 6px; font-size: 1.4rem; }
  p { margin: 0 0 12px; color: #cbd5e1; }
  canvas { display: block; width: 100%; height: auto; background: linear-gradient(#13234a, #2d204a); border: 2px solid #f3cc7a; border-radius: 14px; }
  .bar { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 12px; margin-top: 12px; }
  button { padding: 8px 16px; border-radius: 999px; border: 0; background: #f3cc7a; color: #17213d; font-weight: 700; cursor: pointer; }
  #score { font-weight: 700; }
</style>
</head>
<body>
<main>
  <h1>Yıldız Patikası</h1>
  <p>Ok tuşları veya WASD ile hareket et, parlak yıldızları topla.</p>
  <canvas id="game" width="720" height="360" aria-label="Yıldız toplama oyun alanı"></canvas>
  <div class="bar">
    <button id="restart" type="button">Yeniden başlat</button>
    <span id="score" aria-live="polite">Yıldız: 0</span>
  </div>
</main>
<script type="module" src="game.js"></script>
</body>
</html>`;

  const gameJs = `const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
const scoreEl = document.querySelector('#score');
const restartBtn = document.querySelector('#restart');

const stars = Array.from({ length: 28 }, (_, i) => ({
  x: (i * 157 + 23) % 720,
  y: (i * 83 + 17) % 360,
  size: (i % 3) + 1.5,
}));

const state = {
  player: { x: 80, y: 180 },
  target: { x: 520, y: 140 },
  hazard: { x: 360, y: 80, vy: 2.2 },
  score: 0,
  keys: new Set(),
};

function placeTarget() {
  state.target.x = 50 + Math.random() * 620;
  state.target.y = 45 + Math.random() * 270;
}

function reset() {
  state.player.x = 80;
  state.player.y = 180;
  state.hazard.x = 360;
  state.hazard.y = 80;
  state.score = 0;
  scoreEl.textContent = 'Yıldız: 0';
  placeTarget();
}

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
    e.preventDefault();
  }
  state.keys.add(e.key.toLowerCase());
});
window.addEventListener('keyup', (e) => state.keys.delete(e.key.toLowerCase()));
restartBtn.addEventListener('click', reset);

function step() {
  const speed = 3.6;
  if (state.keys.has('arrowup') || state.keys.has('w')) state.player.y -= speed;
  if (state.keys.has('arrowdown') || state.keys.has('s')) state.player.y += speed;
  if (state.keys.has('arrowleft') || state.keys.has('a')) state.player.x -= speed;
  if (state.keys.has('arrowright') || state.keys.has('d')) state.player.x += speed;

  state.player.x = Math.max(22, Math.min(698, state.player.x));
  state.player.y = Math.max(22, Math.min(338, state.player.y));

  state.hazard.y += state.hazard.vy;
  if (state.hazard.y < 32 || state.hazard.y > 328) state.hazard.vy *= -1;

  if (Math.hypot(state.player.x - state.target.x, state.player.y - state.target.y) < 30) {
    state.score += 1;
    scoreEl.textContent = 'Yıldız: ' + state.score;
    placeTarget();
  }

  if (Math.hypot(state.player.x - state.hazard.x, state.player.y - state.hazard.y) < 32) {
    reset();
  }

  ctx.clearRect(0, 0, 720, 360);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  for (const s of stars) ctx.fillRect(s.x, s.y, s.size, s.size);

  ctx.fillStyle = '#f3cc7a';
  ctx.beginPath();
  ctx.arc(state.target.x, state.target.y, 13, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f97373';
  ctx.beginPath();
  ctx.arc(state.hazard.x, state.hazard.y, 16, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#7de2d1';
  ctx.beginPath();
  ctx.arc(state.player.x, state.player.y, 18, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#10172b';
  ctx.font = 'bold 18px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★', state.player.x, state.player.y + 1);

  requestAnimationFrame(step);
}

requestAnimationFrame(step);`;

  return [
    {
      slug: 'demo-yildiz-patikasi',
      title: 'Yıldız Patikası',
      shortDescription: 'Kısa bir gece yolculuğunda yıldızları topla.',
      description: 'Takımın özgün, küçük HTML5 demo oyunu. Ok tuşları veya WASD ile keşfet, hareketli engelden kaç ve yıldızları yakala.',
      genre: 'Arcade',
      engine: 'HTML5 Canvas',
      technologies: ['JavaScript', 'Canvas'],
      instructions: 'Ok tuşları veya WASD ile hareket et. Yıldızlara dokununca puan kazanırsın; kırmızı küreye değersen oyun sıfırlanır.',
      members: [
        { userId: 'demo-member-a', name: 'Deniz Kaya', roleType: 'programmer' },
        { userId: 'demo-member-b', name: 'Ece Yalın', roleType: 'designer' },
      ],
      memberTasks: [
        { userId: 'demo-member-a', task: 'Hareket ve yıldız toplama mekaniği' },
        { userId: 'demo-member-b', task: 'Renk paleti ve ekran düzeni' },
      ],
      html5: { 'index.html': playableHtml, 'game.js': gameJs },
      cover: [[35, 53, 103], [103, 77, 153]],
      screenshot: true,
    },
    {
      slug: 'demo-sisli-raflar',
      title: 'Sisli Raflar',
      shortDescription: 'Bir kütüphanede kaybolan notları bul.',
      description: '',
      genre: 'Bulmaca',
      engine: '',
      technologies: [],
      instructions: '',
      members: [{ userId: 'demo-member-c', name: 'Mert Aral', roleType: 'other' }],
      memberTasks: [],
      cover: null,
      screenshot: false,
    },
    {
      slug: 'demo-kiyidaki-fener',
      title: 'Kıyıdaki Fener',
      shortDescription: 'Fırtınalı sahilde ışığı açık tut.',
      description: 'Kıyıdaki küçük adaları keşfet ve feneri onar.',
      genre: 'Macera',
      engine: 'Godot',
      technologies: ['GDScript', 'Tilemap'],
      instructions: 'WASD ile hareket et; nesnelerle etkileşmek için E tuşuna bas.',
      members: [
        { userId: 'demo-member-d', name: 'Ada Sönmez', roleType: 'designer' },
        { userId: 'demo-member-e', name: 'Bora Er', roleType: 'programmer' },
      ],
      memberTasks: [
        { userId: 'demo-member-d', task: 'Ada ve çevre tasarımı' },
        { userId: 'demo-member-e', task: 'Etkileşim sistemi' },
      ],
      cover: [[38, 84, 95], [216, 146, 103]],
      screenshot: true,
    },
    {
      slug: 'demo-kucuk-yagmur',
      title: 'Küçük Yağmur',
      shortDescription: 'Yağmur damlalarını ritimle yönlendir.',
      description: 'Sakin bir ritim ve zamanlama denemesi.',
      genre: 'Ritim',
      engine: 'Web Audio',
      technologies: ['JavaScript'],
      instructions: 'Ekrana tıklayarak damlaları karşıla.',
      members: [{ userId: 'demo-member-f', name: 'Lara Işık', roleType: 'programmer' }],
      memberTasks: [],
      cover: [[54, 66, 112], [114, 157, 187]],
      screenshot: false,
    },
  ].map((game) => ({ ...game, coverBytes: game.cover ? makeCover(game.cover[0], game.cover[1]) : null }));
}

function gameStorageRoot() {
  const cwd = path.resolve(process.cwd());
  const root = process.env.GAME_STORAGE_DIR?.trim()
    ? path.resolve(process.env.GAME_STORAGE_DIR.trim())
    : path.resolve(cwd, '.local-private-storage/games');
  if (root === cwd) throw new Error('GAME_STORAGE_DIR depo kökü olamaz.');
  for (const name of ['public', '.git', 'src', 'project_context']) {
    const target = path.resolve(cwd, name);
    const relative = path.relative(target, root);
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error('GAME_STORAGE_DIR korunan bir klasörün içinde olamaz.');
    }
  }
  return root;
}

async function ensureGameStorageRoot() {
  const root = gameStorageRoot();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Güvenli olmayan GAME_STORAGE_DIR.');
  await chmod(root, 0o700);
  const actual = await realpath(root);
  const cwd = await realpath(process.cwd());
  for (const name of ['public', '.git', 'src', 'project_context']) {
    const protectedPath = path.resolve(cwd, name);
    const relative = path.relative(protectedPath, actual);
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error('GAME_STORAGE_DIR korunan bir klasöre çözümleniyor.');
    }
  }
  return actual;
}

async function storeDemoBytes(bytes, extension) {
  const root = await ensureGameStorageRoot();
  const name = `${randomBytes(16).toString('hex')}.${extension}`;
  await writeFile(path.join(root, name), bytes, { mode: 0o600 });
  return name;
}

async function ensureDemoFile(bytes, extension, existingPath) {
  const root = await ensureGameStorageRoot();
  const name = existingPath || `${randomBytes(16).toString('hex')}.${extension}`;
  if (!/^[a-f0-9]{32}\.(?:zip|img)$/.test(name)) throw new Error('Güvenli olmayan demo dosya adı.');
  await writeFile(path.join(root, name), bytes, { mode: 0o600 });
  return name;
}

function demoFiles(game) {
  const files = [];
  if (game.html5) {
    files.push({
      kind: 'html5_zip',
      name: 'yildiz-patikasi-html5.zip',
      bytes: createDeflatedZip(game.html5),
      entries: Object.entries(game.html5).map(([asset, content]) => [asset, Buffer.byteLength(content, 'utf8')]),
    });
  }
  if (game.coverBytes) files.push({ kind: 'cover', name: `${game.slug}-kapak.png`, bytes: game.coverBytes });
  if (game.screenshot) files.push({ kind: 'screenshot', name: `${game.slug}-ekran.png`, bytes: makeCover([230, 190, 112], [44, 59, 92]) });
  return files;
}

async function resolveDemoPasswordHash() {
  const raw = process.env.DEMO_ACCOUNT_PASSWORD;
  if (!raw) return null;
  if (raw.length < 10 || raw.length > 128) {
    throw new Error('DEMO_ACCOUNT_PASSWORD en az 10, en çok 128 karakter olmalıdır.');
  }
  return hashPassword(raw);
}

async function upsertLifecycleEvent(client, event) {
  const result = await client.query(
    `INSERT INTO events (
       slug, name, event_year, description, event_date, status,
       registration_open_date, registration_close_date
     )
     VALUES ($1, $2, $3, $4, $5::date, 'published', $6::date, $7::date)
     ON CONFLICT (slug) DO UPDATE SET
       name = EXCLUDED.name,
       event_year = EXCLUDED.event_year,
       description = EXCLUDED.description,
       event_date = EXCLUDED.event_date,
       status = 'published',
       registration_open_date = EXCLUDED.registration_open_date,
       registration_close_date = EXCLUDED.registration_close_date
     RETURNING id::text`,
    [event.slug, event.name, event.year, event.description, event.date, event.registrationOpen, event.registrationClose],
  );
  const eventId = result.rows[0].id;
  await client.query(
    `INSERT INTO event_jam_settings (event_id, theme, description, rules, starts_at, ends_at)
     VALUES ($1::bigint, 'Gece ve Işık', $2, 'Demo verisidir; kurgusal etkinlik akışı.', $3::timestamptz, $4::timestamptz)
     ON CONFLICT (event_id) DO UPDATE SET
       description = EXCLUDED.description,
       starts_at = EXCLUDED.starts_at,
       ends_at = EXCLUDED.ends_at`,
    [eventId, event.description, event.startsAt, event.endsAt],
  );
  await client.query(
    'INSERT INTO event_application_configs (event_id) VALUES ($1::bigint) ON CONFLICT (event_id) DO NOTHING',
    [eventId],
  );
}

async function seedArchivedOutcome(client, eventId) {
  const gameResult = await client.query(
    `SELECT g.id::text AS "gameId", g.slug, v.id::text AS "versionId",
            v.snapshot->>'title' AS title, t.id::text AS "teamId", t.name AS "teamName"
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.published_version_id AND v.event_id = g.event_id
     LEFT JOIN event_teams t ON t.event_id = g.event_id AND t.created_by = $2
     WHERE g.event_id = $1::bigint AND g.is_demo
     ORDER BY g.slug ASC
     LIMIT 1`,
    [eventId, DEMO_AUTHOR_ID],
  );
  const game = gameResult.rows[0];
  if (!game) throw new Error('Arşiv etkinliği için yayımlanmış demo oyunu bulunamadı.');

  const existingSnapshot = await client.query(
    'SELECT id::text FROM event_result_snapshots WHERE event_id = $1::bigint AND snapshot_number = 1',
    [eventId],
  );
  let snapshotId = existingSnapshot.rows[0]?.id;
  if (!snapshotId) {
    const result = await client.query(
      `INSERT INTO event_result_snapshots (
         event_id, snapshot_number, status, results, awards, peoples_choice_summary,
         rubric_snapshot, finalized_by, publish_at, published_by, published_at
       ) VALUES (
         $1::bigint, 1, 'published', $2::jsonb, $3::jsonb, '[]'::jsonb,
         $4::jsonb, $5, clock_timestamp() - interval '1 day', $5, clock_timestamp()
       ) RETURNING id::text`,
      [
        eventId,
        JSON.stringify([{
          gameId: game.gameId,
          slug: game.slug,
          title: game.title,
          versionId: game.versionId,
          versionNumber: 1,
          teamId: game.teamId,
          teamName: game.teamName ?? DEMO_TEAMS[0].name,
          members: [{ name: 'Demo Katılımcı', roleType: 'programmer' }],
          score: '95.00',
          criterionAverages: { originality: '96.00', craft: '94.00' },
          rank: 1,
          tied: false,
          evaluationCount: 3,
        }]),
        JSON.stringify([{
          categoryKey: 'rank-1',
          categoryLabel: 'Birincilik',
          kind: 'rank',
          gameId: game.gameId,
          gameSlug: game.slug,
          gameTitle: game.title,
          teamName: game.teamName ?? DEMO_TEAMS[0].name,
          reason: 'Kurgusal demo sonucu.',
          rank: 1,
        }]),
        JSON.stringify([
          { key: 'originality', name: 'Özgünlük', description: 'Kurgusal demo ölçütü.', minScore: 0, maxScore: 100, weight: 50 },
          { key: 'craft', name: 'Uygulama', description: 'Kurgusal demo ölçütü.', minScore: 0, maxScore: 100, weight: 50 },
        ]),
        DEMO_ACCOUNTS[0].id,
      ],
    );
    snapshotId = result.rows[0].id;
  }

  const awardExists = await client.query(
    `SELECT 1 FROM event_award_definitions
     WHERE event_id = $1::bigint AND kind = 'rank' AND rank_position = 1 AND label = 'Birincilik'
     LIMIT 1`,
    [eventId],
  );
  if (!awardExists.rowCount) {
    await client.query(
      `INSERT INTO event_award_definitions (event_id, kind, label, rank_position, created_by)
       VALUES ($1::bigint, 'rank', 'Birincilik', 1, $2)`,
      [eventId, DEMO_ACCOUNTS[0].id],
    );
  }

  await client.query(
    `INSERT INTO event_sponsors (event_id, name, category, website_url, support_type, cash_amount_cents, show_on_public_page, created_by)
     SELECT $1::bigint, 'Kurgusal Işık Atölyesi', 'Teknoloji', 'https://isik-atolyesi.invalid',
            'cash', 125000, true, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM event_sponsors WHERE event_id = $1::bigint AND name = 'Kurgusal Işık Atölyesi'
     )`,
    [eventId, DEMO_ACCOUNTS[0].id],
  );

  await client.query(
    `INSERT INTO event_certificate_templates (event_id, title, signer_name, signer_title, updated_by)
     VALUES ($1::bigint, 'Demo Başarı Belgesi', 'Demo Organizasyon Ekibi', 'Kurgusal Koordinatör', $2)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, DEMO_ACCOUNTS[0].id],
  );
  const certificateNumber = `GJ-D3M0-${String(DEMO_EVENT.year).padStart(4, '0').slice(-4)}-W1NN-AW01`;
  const existingCertificate = await client.query(
    'SELECT id::text FROM event_certificates WHERE certificate_number = $1',
    [certificateNumber],
  );
  if (!existingCertificate.rowCount) {
    const certificate = await client.query(
      `INSERT INTO event_certificates (
         event_id, certificate_number, user_id, certificate_type, award_key,
         result_snapshot_id, recipient_name, event_name, event_year, award_label,
         game_title, template_snapshot, issued_by
       ) VALUES (
         $1::bigint, $2, $3, 'award', 'rank-1', $4::bigint,
         'Demo Katılımcı', $5, $6, 'Birincilik', $7,
         '{"title":"Demo Başarı Belgesi","signerName":"Demo Organizasyon Ekibi","signerTitle":"Kurgusal Koordinatör"}'::jsonb,
         $8
       ) RETURNING id::text`,
      [eventId, certificateNumber, DEMO_ACCOUNTS[1].id, snapshotId, DEMO_EVENT.name, DEMO_EVENT.year, game.title, DEMO_ACCOUNTS[0].id],
    );
    await client.query(
      `INSERT INTO event_certificate_history (event_id, certificate_id, action, actor_user_id)
       VALUES ($1::bigint, $2::bigint, 'issued', $3)`,
      [eventId, certificate.rows[0].id, DEMO_ACCOUNTS[0].id],
    );
  }
}

export async function seedDemoData(client) {
  const passwordHash = await resolveDemoPasswordHash();
  const createdPaths = [];
  await client.query('BEGIN');
  try {
    const eventResult = await client.query(
      `INSERT INTO events (slug, name, event_year, description, event_date, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name,
         event_year = EXCLUDED.event_year,
         description = EXCLUDED.description,
         event_date = EXCLUDED.event_date,
         status = EXCLUDED.status
       RETURNING id::text`,
      [DEMO_EVENT.slug, DEMO_EVENT.name, DEMO_EVENT.year, DEMO_EVENT.description, DEMO_EVENT.date, DEMO_EVENT.status],
    );
    const eventId = eventResult.rows[0].id;

    for (const lifecycleEvent of DEMO_LIFECYCLE_EVENTS) {
      await upsertLifecycleEvent(client, lifecycleEvent);
    }

    await client.query(
      `INSERT INTO event_jam_settings (event_id, theme, description, rules, starts_at, ends_at)
       VALUES ($1::bigint, $2, $3, $4, $5::timestamptz, $6::timestamptz)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        eventId,
        'Gece ve Işık',
        'Demo etkinliği için kurgusal yarışma teması.',
        'Demo verisidir; gerçek yarışma kuralı değildir.',
        DEMO_EVENT.startsAt,
        DEMO_EVENT.endsAt,
      ],
    );

    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified")
       VALUES ($1, 'Sentetik Demo Yazarı', $2, true)
       ON CONFLICT ("id") DO NOTHING`,
      [DEMO_AUTHOR_ID, DEMO_AUTHOR_EMAIL],
    );
    await client.query(
      `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at)
       VALUES ($1, 'Sentetik Demo Yazarı', 'inactive', CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO NOTHING`,
      [DEMO_AUTHOR_ID],
    );

    let lockedWithoutPasswordCount = 0;
    for (const account of DEMO_ACCOUNTS) {
      await client.query(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified")
         VALUES ($1, $2, $3, true)
         ON CONFLICT ("id") DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email`,
        [account.id, account.name, account.email],
      );

      if (passwordHash) {
        await client.query(
          `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at, deactivated_by)
           VALUES ($1, $2, 'active', NULL, NULL)
           ON CONFLICT (user_id) DO UPDATE SET
             display_name = EXCLUDED.display_name,
             account_status = 'active',
             deactivated_at = NULL,
             deactivated_by = NULL,
             updated_at = CURRENT_TIMESTAMP`,
          [account.id, account.name],
        );
        const existingCred = await client.query(
          `SELECT "id" FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' LIMIT 1`,
          [account.id],
        );
        if (existingCred.rows[0]) {
          await client.query(
            `UPDATE "account" SET "password" = $2, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
            [existingCred.rows[0].id, passwordHash],
          );
        } else {
          await client.query(
            `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
             VALUES ($1, $2, 'credential', $2, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [randomUUID(), account.id, passwordHash],
          );
        }
      } else {
        await client.query(
          `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at)
           VALUES ($1, $2, 'inactive', CURRENT_TIMESTAMP)
           ON CONFLICT (user_id) DO NOTHING`,
          [account.id, account.name],
        );
        const credCheck = await client.query(
          `SELECT 1 FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential' AND "password" IS NOT NULL`,
          [account.id],
        );
        if (!credCheck.rowCount) {
          lockedWithoutPasswordCount += 1;
        }
      }

      await client.query(
        `INSERT INTO event_memberships (event_id, user_id, role_code, status, assigned_by)
         VALUES ($1::bigint, $2, $3, 'active', $4)
         ON CONFLICT (event_id, user_id, role_code) DO UPDATE SET status = 'active', revoked_at = NULL`,
        [eventId, account.id, account.role, DEMO_AUTHOR_ID],
      );
    }

    const teamIds = new Map();
    for (const team of DEMO_TEAMS) {
      const existingTeam = await client.query(
        `SELECT id::text FROM event_teams WHERE event_id = $1::bigint AND name = $2 AND created_by = $3 LIMIT 1`,
        [eventId, team.name, DEMO_AUTHOR_ID],
      );
      let teamId = existingTeam.rows[0]?.id;
      if (!teamId) {
        const inserted = await client.query(
          `INSERT INTO event_teams (event_id, generation, name, description, emblem_shape, emblem_color, created_by, distribution_reason)
           VALUES ($1::bigint, 1, $2, $3, $4, $5, $6, 'Demo veri kurulumu')
           RETURNING id::text`,
          [eventId, team.name, team.description, team.emblemShape, team.emblemColor, DEMO_AUTHOR_ID],
        );
        teamId = inserted.rows[0].id;
      }
      teamIds.set(team.key, teamId);
    }

    for (const account of DEMO_ACCOUNTS) {
      if (!account.teamKey) continue;
      const teamId = teamIds.get(account.teamKey);
      const exists = await client.query(
        `SELECT 1 FROM event_team_memberships WHERE event_id = $1::bigint AND user_id = $2 AND active`,
        [eventId, account.id],
      );
      if (!exists.rowCount) {
        await client.query(
          `INSERT INTO event_team_memberships (event_id, team_id, user_id, role_type)
           VALUES ($1::bigint, $2::bigint, $3, $4)`,
          [eventId, teamId, account.id, account.roleType],
        );
      }
    }

    for (const game of demoManifest()) {
      const existing = await client.query(
        'SELECT id::text, event_id::text AS "eventId", published_version_id::text FROM event_games WHERE slug = $1',
        [game.slug],
      );
      if (existing.rows[0] && existing.rows[0].eventId !== eventId) {
        throw new Error(`Demo oyunu "${game.slug}" başka bir etkinliğe bağlı görünüyor; önce eski demo verisini temizleyin.`);
      }
      const row =
        existing.rows[0] ||
        (
          await client.query(
            `INSERT INTO event_games (event_id, team_id, slug, is_demo, draft)
             VALUES ($1::bigint, NULL, $2, true, '{}'::jsonb)
             RETURNING id::text, published_version_id::text`,
            [eventId, game.slug],
          )
        ).rows[0];

      const storedVersion = await client.query(
        'SELECT id::text FROM event_game_versions WHERE game_id = $1::bigint AND submission_key = $2',
        [row.id, `demo-seed:${game.slug}`],
      );
      if (storedVersion.rows[0]) {
        const oldFiles = await client.query(
          `SELECT f.id::text, f.file_kind AS kind, f.storage_relative_path AS path
           FROM event_game_version_files vf
           JOIN event_game_files f ON f.id = vf.file_id
           WHERE vf.version_id = $1::bigint`,
          [storedVersion.rows[0].id],
        );
        const wanted = demoFiles(game);
        for (const file of oldFiles.rows) {
          const match = wanted.find((item) => item.kind === file.kind);
          if (match) await ensureDemoFile(match.bytes, file.kind === 'cover' || file.kind === 'screenshot' ? 'img' : 'zip', file.path);
        }
        await client.query(
          'UPDATE event_games SET is_demo = true, published_version_id = $2::bigint, published_at = COALESCE(published_at, clock_timestamp()) WHERE id = $1::bigint',
          [row.id, storedVersion.rows[0].id],
        );
        continue;
      }

      const prepared = [];
      for (const file of demoFiles(game)) {
        const extension = file.kind === 'cover' || file.kind === 'screenshot' ? 'img' : 'zip';
        const storagePath = await storeDemoBytes(file.bytes, extension);
        const id = randomUUID();
        createdPaths.push(storagePath);
        await client.query(
          `INSERT INTO event_game_files (id, event_id, game_id, file_kind, original_name, storage_relative_path, detected_mime_type, byte_size, sha256, scan_status, scan_adapter, scan_detail)
           VALUES ($1::uuid, $2::bigint, $3::bigint, $4, $5, $6, $7, $8, $9, 'clean', 'demo_seed', 'Özgün, sentetik demo içeriği.')`,
          [
            id,
            eventId,
            row.id,
            file.kind,
            file.name,
            storagePath,
            extension === 'img' ? 'image/png' : 'application/zip',
            file.bytes.length,
            createHash('sha256').update(file.bytes).digest('hex'),
          ],
        );
        for (const [asset, size] of file.entries || []) {
          await client.query(
            'INSERT INTO event_game_zip_entries (file_id, asset_path, uncompressed_size) VALUES ($1::uuid, $2, $3)',
            [id, asset, size],
          );
        }
        prepared.push({ id, ...file });
      }

      const cover = prepared.find((file) => file.kind === 'cover');
      const screenshots = prepared.filter((file) => file.kind === 'screenshot');
      const snapshot = {
        title: game.title,
        shortDescription: game.shortDescription,
        description: game.description,
        genre: game.genre,
        engine: game.engine,
        technologies: game.technologies,
        instructions: game.instructions,
        videoUrl: '',
        githubUrl: '',
        downloadUrl: '',
        coverFileId: cover?.id ?? null,
        screenshotFileIds: screenshots.map((file) => file.id),
        members: game.members,
        memberTasks: game.memberTasks,
        files: prepared.map((file) => file.id),
        demo: true,
      };
      const version = await client.query(
        `INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submission_key, snapshot)
         VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb)
         RETURNING id::text`,
        [eventId, row.id, DEMO_AUTHOR_ID, `demo-seed:${game.slug}`, JSON.stringify(snapshot)],
      );
      for (const file of prepared) {
        await client.query(
          'INSERT INTO event_game_version_files (event_id, game_id, version_id, file_id) VALUES ($1::bigint, $2::bigint, $3::bigint, $4::uuid)',
          [eventId, row.id, version.rows[0].id, file.id],
        );
      }
      await client.query(
        'UPDATE event_games SET is_demo = true, published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint',
        [row.id, version.rows[0].id],
      );
    }

    await seedArchivedOutcome(client, eventId);

    await client.query('COMMIT');
    return {
      eventSlug: DEMO_EVENT.slug,
      gamesCount: 4,
      teamsCount: DEMO_TEAMS.length,
      accountsCount: DEMO_ACCOUNTS.length,
      lifecycleEventsCount: DEMO_LIFECYCLE_EVENTS.length,
      passwordConfigured: Boolean(passwordHash),
      lockedWithoutPasswordCount,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    const root = await ensureGameStorageRoot().catch(() => null);
    if (root) {
      for (const name of createdPaths) {
        await unlink(path.join(root, name)).catch(() => undefined);
      }
    }
    throw error;
  }
}

export async function removeDemoData(client) {
  let filePaths = [];
  await client.query('BEGIN');
  try {
    await client.query('UPDATE events SET status = \'draft\' WHERE slug = ANY($1::text[])', [DEMO_EVENT_SLUGS]);
    const permanentArchive = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM event_result_snapshots s JOIN events e ON e.id = s.event_id
         WHERE e.slug = ANY($1::text[])
       ) OR EXISTS (
         SELECT 1 FROM event_certificates c JOIN events e ON e.id = c.event_id
         WHERE e.slug = ANY($1::text[])
       ) OR EXISTS (
         SELECT 1 FROM event_sponsors s JOIN events e ON e.id = s.event_id
         WHERE e.slug = ANY($1::text[])
       ) AS has_permanent_records`,
      [DEMO_EVENT_SLUGS],
    );
    if (permanentArchive.rows[0]?.has_permanent_records) {
      await client.query('COMMIT');
      return { removedFiles: 0, hidden: true };
    }

    const eventRow = await client.query('SELECT id::text FROM events WHERE slug = $1', [DEMO_EVENT.slug]);
    const eventId = eventRow.rows[0]?.id ?? null;

    if (eventId) {
      const files = await client.query(
        `SELECT f.storage_relative_path AS path
         FROM event_games g
         JOIN event_game_files f ON f.game_id = g.id AND f.event_id = g.event_id
         WHERE g.event_id = $1::bigint AND g.is_demo`,
        [eventId],
      );
      filePaths = files.rows.map((row) => row.path);

      await client.query("SELECT set_config('gamejam.remove_demo_games', 'on', true)");
      await client.query(
        'DELETE FROM event_game_pin_history h USING event_games g WHERE h.game_id = g.id AND g.event_id = $1::bigint AND g.is_demo',
        [eventId],
      );
      await client.query(
        'DELETE FROM event_game_publication_history h USING event_games g WHERE h.game_id = g.id AND g.event_id = $1::bigint AND g.is_demo',
        [eventId],
      );
      await client.query(
        'UPDATE event_games SET pinned_version_id = NULL, published_version_id = NULL, published_at = NULL WHERE event_id = $1::bigint AND is_demo',
        [eventId],
      );
      await client.query(
        'DELETE FROM event_game_version_files vf USING event_games g WHERE vf.game_id = g.id AND g.event_id = $1::bigint AND g.is_demo',
        [eventId],
      );
      await client.query(
        'DELETE FROM event_game_versions v USING event_games g WHERE v.game_id = g.id AND g.event_id = $1::bigint AND g.is_demo',
        [eventId],
      );
      await client.query(
        'DELETE FROM event_game_files f USING event_games g WHERE f.game_id = g.id AND g.event_id = $1::bigint AND g.is_demo',
        [eventId],
      );
      await client.query('DELETE FROM event_games WHERE event_id = $1::bigint AND is_demo', [eventId]);

      await client.query(
        `DELETE FROM event_team_memberships tm
         USING event_teams t
         WHERE tm.event_id = $1::bigint AND tm.team_id = t.id
           AND t.created_by = $2
           AND NOT EXISTS (SELECT 1 FROM event_games g WHERE g.team_id = t.id)`,
        [eventId, DEMO_AUTHOR_ID],
      );
      await client.query(
        `DELETE FROM event_teams t
         WHERE t.event_id = $1::bigint
           AND t.created_by = $2
           AND NOT EXISTS (SELECT 1 FROM event_games g WHERE g.team_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM event_team_memberships tm WHERE tm.team_id = t.id)`,
        [eventId, DEMO_AUTHOR_ID],
      );
      await client.query(
        `DELETE FROM event_memberships
         WHERE event_id = $1::bigint AND user_id = ANY($2::text[])
           AND NOT EXISTS (
             SELECT 1 FROM event_team_memberships tm WHERE tm.event_id = $1::bigint AND tm.user_id = event_memberships.user_id
           )`,
        [eventId, ALL_DEMO_USER_IDS],
      );

      const remaining = await client.query(
        `SELECT (
           (SELECT count(*) FROM event_games WHERE event_id = $1::bigint) +
           (SELECT count(*) FROM event_teams WHERE event_id = $1::bigint) +
           (SELECT count(*) FROM event_applications WHERE event_id = $1::bigint) +
           (SELECT count(*) FROM event_memberships WHERE event_id = $1::bigint)
         )::int AS total`,
        [eventId],
      );
      if (remaining.rows[0].total === 0) {
        await client.query('DELETE FROM event_jam_settings WHERE event_id = $1::bigint', [eventId]);
        await client.query(
          "UPDATE events SET status = 'draft' WHERE id = $1::bigint AND slug = $2",
          [eventId, DEMO_EVENT.slug],
        );
      }
    }

    for (const userId of ALL_DEMO_USER_IDS) {
      const refs = await client.query(
        `SELECT (
           (SELECT count(*) FROM event_memberships WHERE user_id = $1) +
           (SELECT count(*) FROM event_team_memberships WHERE user_id = $1) +
           (SELECT count(*) FROM event_teams WHERE created_by = $1) +
           (SELECT count(*) FROM event_game_versions WHERE submitted_by = $1) +
           (SELECT count(*) FROM event_game_pin_history WHERE actor_user_id = $1) +
           (SELECT count(*) FROM event_game_publication_history WHERE actor_user_id = $1)
         )::int AS total`,
        [userId],
      );
      if (refs.rows[0].total === 0) {
        await client.query('DELETE FROM "session" WHERE "userId" = $1', [userId]);
        await client.query('DELETE FROM "account" WHERE "userId" = $1', [userId]);
        await client.query('DELETE FROM user_profiles WHERE user_id = $1', [userId]);
        await client.query('DELETE FROM "user" WHERE "id" = $1', [userId]);
      }
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  if (filePaths.length > 0) {
    const root = await ensureGameStorageRoot();
    for (const filePath of filePaths) {
      if (/^[a-f0-9]{32}\.(?:zip|img)$/.test(filePath)) {
        await unlink(path.join(root, filePath)).catch(() => undefined);
      }
    }
  }
  return { removedFiles: filePaths.length, hidden: false };
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Set it in .env.local or the environment.');
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    if (process.argv.includes('--kaldir')) {
      const result = await removeDemoData(client);
      if (result.hidden) {
        console.info('Demo etkinlikleri taslak duruma alındı; değiştirilemez sonuç, sponsor veya sertifika kayıtları korundu.');
      } else {
        console.info(`Demo oyunları, takımları, hesapları ve dosyaları kaldırıldı (${result.removedFiles} dosya silindi).`);
      }
    } else {
      const result = await seedDemoData(client);
      console.info(
        `Demo verisi hazır: etkinlik=${result.eventSlug}, oyun=${result.gamesCount}, takım=${result.teamsCount}, hesap=${result.accountsCount}.`,
      );
      if (!result.passwordConfigured) {
        console.info(
          `DEMO_ACCOUNT_PASSWORD ayarlanmadı; ${result.lockedWithoutPasswordCount} demo hesabı girişe kapalı durumda.`,
        );
      } else {
        console.info('Demo hesap parolaları DEMO_ACCOUNT_PASSWORD ortam değişkeninden güncellendi.');
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Demo seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
