import { Client } from 'pg';
import { config } from 'dotenv';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path, { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { hashPassword } from 'better-auth/crypto';
import { makeYankiSaatiCover, makeYankiSaatiScreenshot } from './demo-yanki-saati-art.mjs';
import { buildYankiSaatiHtml5Entries } from './demo-yanki-saati-game.mjs';

config({ path: '.env.local', override: false, quiet: true });

function istanbulToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function dateOffset(baseDate, offset) {
  const date = new Date(`${baseDate}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function atIstanbulTime(date, hour) {
  return `${date}T${hour}:00:00+03:00`;
}

function buildDemoDates(now = new Date()) {
  const today = istanbulToday(now);
  const archiveDate = dateOffset(today, -30);
  const applicationDate = dateOffset(today, 14);
  return {
    today,
    archive: {
      slug: 'demo-game-jam-arsiv',
      name: `Demo Game Jam ${archiveDate.slice(0, 4)} Arşivi`,
      year: Number(archiveDate.slice(0, 4)),
      description: 'Tamamlanmış, sonuçları yayımlanmış kurgusal demo Game Jam etkinliği.',
      date: archiveDate,
      status: 'archived',
      registrationOpen: dateOffset(today, -60),
      registrationClose: dateOffset(today, -45),
      startsAt: atIstanbulTime(dateOffset(today, -31), '09'),
      endsAt: atIstanbulTime(dateOffset(today, -29), '18'),
    },
    active: {
      slug: 'demo-yarismasi-suruyor',
      name: `Demo Yarışması Sürüyor ${today.slice(0, 4)}`,
      year: Number(today.slice(0, 4)),
      description: 'Yarışma günleri devam eden kurgusal demo etkinliği.',
      date: today,
      status: 'published',
      registrationOpen: dateOffset(today, -30),
      registrationClose: dateOffset(today, -14),
      opensAt: atIstanbulTime(dateOffset(today, -2), '18'),
      startsAt: atIstanbulTime(dateOffset(today, -1), '23'),
      endsAt: atIstanbulTime(dateOffset(today, 1), '23'),
      completedTrainingAt: atIstanbulTime(dateOffset(today, -3), '14'),
      upcomingTrainingAt: atIstanbulTime(dateOffset(today, 1), '14'),
      dueTomorrow: dateOffset(today, 1),
    },
    application: {
      slug: 'demo-basvuru-acik',
      name: `Demo Başvurusu Açık ${applicationDate.slice(0, 4)}`,
      year: Number(applicationDate.slice(0, 4)),
      description: 'Başvuru dönemi açık olan kurgusal demo etkinliği.',
      date: applicationDate,
      status: 'published',
      registrationOpen: today,
      registrationClose: dateOffset(today, 7),
      startsAt: atIstanbulTime(applicationDate, '09'),
      endsAt: atIstanbulTime(dateOffset(today, 16), '18'),
    },
  };
}

const DEMO_EVENT_SLUGS = [
  'demo-game-jam-arsiv',
  'demo-yarismasi-suruyor',
  'demo-basvuru-acik',
];

const DEMO_AUTHOR_ID = 'synthetic-game-demo-author';
const DEMO_AUTHOR_EMAIL = 'demo-author@synthetic.invalid';

const DEMO_ORGANIZER_ID = 'demo-account-organizer';
const DEMO_PARTICIPANT_ID = 'demo-account-participant';
const DEMO_PARTICIPANT_2_ID = 'demo-account-participant-2';
const DEMO_PARTICIPANT_3_ID = 'demo-account-participant-3';
const DEMO_INSTRUCTOR_ID = 'demo-account-instructor';
const DEMO_JURY_ID = 'demo-account-jury';
const DEMO_APPLICANT_ID = 'demo-account-applicant';

const DEMO_ACCOUNTS = [
  { id: DEMO_ORGANIZER_ID, name: 'Demo Organizatör', email: 'demo-organizer@gamejam.invalid' },
  { id: DEMO_PARTICIPANT_ID, name: 'Demo Katılımcı', email: 'demo-participant@gamejam.invalid' },
  { id: DEMO_PARTICIPANT_2_ID, name: 'Demo Katılımcı 2', email: 'demo-participant-2@gamejam.invalid' },
  { id: DEMO_PARTICIPANT_3_ID, name: 'Demo Katılımcı 3', email: 'demo-participant-3@gamejam.invalid' },
  { id: DEMO_INSTRUCTOR_ID, name: 'Demo Eğitmen', email: 'demo-instructor@gamejam.invalid' },
  { id: DEMO_JURY_ID, name: 'Demo Jüri', email: 'demo-jury@gamejam.invalid' },
  { id: DEMO_APPLICANT_ID, name: 'Demo Aday', email: 'demo-applicant@gamejam.invalid' },
];

const DEMO_APPLICANT_FIXTURES = [
  {
    userId: 'demo-seed-applicant-1',
    name: 'Ece Aydın',
    email: 'demo-aday-1@gamejam.invalid',
    universityEmail: 'demo-aday-1@ogr.balikesir.edu.tr',
    mailboxChannel: 'baun_outlook',
    studentNumber: 'DEMO-APP-001',
    phone: '0500 000 00 01',
    faculty: 'Mühendislik Fakültesi',
    department: 'Bilgisayar Mühendisliği',
    classYear: 1,
    gpa: 3.15,
    category: 'Programlama',
    status: 'draft',
    emailStatus: 'unverified',
    studentStatus: 'unverified',
    documents: [],
  },
  {
    userId: 'demo-seed-applicant-2',
    name: 'Mert Kaya',
    email: 'demo-aday-2@gamejam.invalid',
    universityEmail: 'demo-aday-2@baun.edu.tr',
    mailboxChannel: 'baun_student_mail',
    studentNumber: 'DEMO-APP-002',
    phone: '0500 000 00 02',
    faculty: 'Güzel Sanatlar Fakültesi',
    department: 'Grafik Sanatlar',
    classYear: 2,
    gpa: 3.42,
    category: 'Tasarım',
    status: 'submitted',
    emailStatus: 'pending',
    studentStatus: 'pending_review',
    documents: [{ kind: 'student_certificate', name: 'sentetik-ogrenci-belgesi.pdf' }],
  },
  {
    userId: 'demo-seed-applicant-3',
    name: 'Zeynep Karaca',
    email: 'demo-aday-3@gamejam.invalid',
    universityEmail: 'demo-aday-3@ogr.balikesir.edu.tr',
    mailboxChannel: 'baun_outlook',
    studentNumber: 'DEMO-APP-003',
    phone: '0500 000 00 03',
    faculty: 'Fen-Edebiyat Fakültesi',
    department: 'Matematik',
    classYear: 3,
    gpa: 3.68,
    category: 'Programlama',
    status: 'under_review',
    emailStatus: 'verified',
    studentStatus: 'pending_review',
    documents: [
      { kind: 'student_certificate', name: 'sentetik-ogrenci-belgesi.pdf' },
      { kind: 'transcript', name: 'sentetik-transkript.pdf' },
    ],
  },
  {
    userId: 'demo-seed-applicant-4',
    name: 'Can Yıldız',
    email: 'demo-aday-4@gamejam.invalid',
    universityEmail: 'demo-aday-4@baun.edu.tr',
    mailboxChannel: 'baun_student_mail',
    studentNumber: 'DEMO-APP-004',
    phone: '0500 000 00 04',
    faculty: 'Balıkesir Meslek Yüksekokulu',
    department: 'Bilgisayar Programcılığı',
    classYear: 2,
    gpa: 3.55,
    category: 'Programlama',
    status: 'accepted',
    emailStatus: 'verified',
    studentStatus: 'verified',
    reviewNote: 'Kurgusal demo doğrulaması tamamlandı.',
    resultSummary: 'Demo kabul kaydı.',
    documents: [{ kind: 'student_certificate', name: 'sentetik-ogrenci-belgesi.pdf' }],
  },
  {
    userId: 'demo-seed-applicant-5',
    name: 'Selin Arslan',
    email: 'demo-aday-5@gamejam.invalid',
    universityEmail: 'demo-aday-5@ogr.balikesir.edu.tr',
    mailboxChannel: 'baun_outlook',
    studentNumber: 'DEMO-APP-005',
    phone: '0500 000 00 05',
    faculty: 'Mühendislik Fakültesi',
    department: 'Endüstri Mühendisliği',
    classYear: 4,
    gpa: 3.24,
    category: 'Tasarım',
    status: 'waitlisted',
    emailStatus: 'verified',
    studentStatus: 'verified',
    reviewNote: 'Kurgusal demo doğrulaması tamamlandı.',
    resultSummary: 'Demo yedek liste kaydı.',
    documents: [{ kind: 'student_certificate', name: 'sentetik-ogrenci-belgesi.pdf' }],
  },
  {
    userId: 'demo-seed-applicant-6',
    name: 'Emre Aksoy',
    email: 'demo-aday-6@gamejam.invalid',
    universityEmail: 'demo-aday-6@baun.edu.tr',
    mailboxChannel: 'baun_student_mail',
    studentNumber: 'DEMO-APP-006',
    phone: '0500 000 00 06',
    faculty: 'Güzel Sanatlar Fakültesi',
    department: 'Resim',
    classYear: 1,
    gpa: 2.95,
    category: 'Ses ve Müzik',
    status: 'rejected',
    emailStatus: 'verified',
    studentStatus: 'rejected',
    reviewNote: 'Kurgusal örnek ret gerekçesi.',
    resultSummary: 'Demo değerlendirme sonucu.',
    documents: [],
  },
];

const DEMO_ARCHIVE_TEAMS = [
  { key: 'atolye', name: 'Atölye Kırkiki', description: 'Yankı Saati için kurgusal demo geliştirme takımı.', emblemShape: 'hexagon', emblemColor: '#d97706' },
  { key: 'fener', name: 'Fener Stüdyo', description: 'Demo etkinlik için kurgusal tasarım ve ses takımı.', emblemShape: 'diamond', emblemColor: '#0f766e' },
  { key: 'marti', name: 'Martı Stüdyo', description: 'Demo etkinlik için kurgusal bulmaca ve anlatı takımı.', emblemShape: 'star', emblemColor: '#b45309' },
];

const DEMO_ACTIVE_TEAMS = [
  { key: 'kuzey', name: 'Kuzey Atölyesi', description: 'Yarışması süren demo geliştirme takımı.', emblemShape: 'hexagon', emblemColor: '#4f46e5' },
  { key: 'fener', name: 'Fener Stüdyo', description: 'Teslim hazırlığındaki demo tasarım takımı.', emblemShape: 'diamond', emblemColor: '#0f766e' },
];

const DEMO_ARCHIVE_MEMBERSHIPS = [
  { userId: DEMO_ORGANIZER_ID, role: 'organizer' },
  { userId: DEMO_INSTRUCTOR_ID, role: 'instructor' },
  { userId: DEMO_JURY_ID, role: 'jury' },
  { userId: DEMO_PARTICIPANT_ID, role: 'participant', teamKey: 'atolye', roleType: 'programmer' },
  { userId: DEMO_PARTICIPANT_2_ID, role: 'participant', teamKey: 'fener', roleType: 'designer' },
  { userId: DEMO_PARTICIPANT_3_ID, role: 'participant', teamKey: 'marti', roleType: 'other' },
];

const DEMO_ACTIVE_MEMBERSHIPS = [
  { userId: DEMO_ORGANIZER_ID, role: 'organizer' },
  { userId: DEMO_INSTRUCTOR_ID, role: 'instructor' },
  { userId: DEMO_JURY_ID, role: 'jury' },
  { userId: DEMO_PARTICIPANT_ID, role: 'participant', teamKey: 'kuzey', roleType: 'programmer' },
  { userId: DEMO_PARTICIPANT_3_ID, role: 'participant', teamKey: 'kuzey', roleType: 'designer' },
  { userId: DEMO_PARTICIPANT_2_ID, role: 'participant', teamKey: 'fener', roleType: 'designer' },
];

const DEMO_RUBRIC_CRITERIA = [
  { key: 'originality', name: 'Özgünlük', description: 'Fikrin ve tema yorumunun özgünlüğü.', minScore: 0, maxScore: 100, weight: 35 },
  { key: 'gameplay', name: 'Oynanış', description: 'Mekaniklerin akıcılığı ve anlaşılırlığı.', minScore: 0, maxScore: 100, weight: 40 },
  { key: 'presentation', name: 'Sunum', description: 'Görsel ve işitsel bütünlük.', minScore: 0, maxScore: 100, weight: 25 },
];

const DEMO_ACCOUNT_IDS = DEMO_ACCOUNTS.map((account) => account.id);
const DEMO_APPLICANT_USER_IDS = DEMO_APPLICANT_FIXTURES.map((applicant) => applicant.userId);
const ALL_DEMO_USER_IDS = [DEMO_AUTHOR_ID, ...DEMO_ACCOUNT_IDS, ...DEMO_APPLICANT_USER_IDS];

const DEMO_CATEGORIES = [
  { name: 'Programlama', capacity: 20 },
  { name: 'Tasarım', capacity: 15 },
  { name: 'Ses ve Müzik', capacity: 10 },
];

const DEMO_ACTIVE_SUBMITTED_SLUG = 'demo-yarisma-gece-pusulasi';
const DEMO_ACTIVE_DRAFT_SLUG = 'demo-yarisma-fener-taslak';

const DEMO_ANNOUNCEMENT_TITLE = 'Tema açıklandı: Gece ve Işık';
const DEMO_SOCIAL_CAPTION = 'Kuzey Atölyesi ilk gece prototipini tamamladı; ışık denemelerinden kurgusal bir kare.';

function buildEventSettings({ eventDate, registrationOpen, registrationClose, isArchived = false }) {
  return {
    stages: [
      { name: 'Başvuru Dönemi', startDate: registrationOpen, endDate: registrationClose },
      { name: isArchived ? 'Tamamlanan Yarışma' : 'Yarışma Günleri', startDate: eventDate, endDate: eventDate },
    ],
    categories: DEMO_CATEGORIES,
    calendar: [
      { label: 'Başvuru açılışı', date: registrationOpen, details: 'Kurgusal demo takvimi kaydı.' },
      { label: 'Etkinlik günü', date: eventDate, details: 'Kurgusal demo etkinlik günü.' },
    ],
    sponsors: [],
    instructors: [{ name: 'Demo Eğitmen', role: 'Atölye Yürütücüsü', bio: 'Kurgusal demo eğitmen profili.' }],
    organizers: [{ name: 'Demo Organizatör', role: 'Etkinlik Koordinatörü', bio: 'Kurgusal demo organizatör profili.' }],
    faqs: [
      { question: 'Bu veriler gerçek mi?', answer: 'Hayır, tüm kayıtlar kurgusal demo verisidir.' },
    ],
    visibility: {
      public: true,
      showSponsors: true,
      showInstructors: true,
      showOrganizers: true,
      showCountdown: true,
    },
  };
}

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

function buildSyntheticPdf(label) {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Sentetik demo ornegi (${label}) - gercek kisi veya kimlik bilgisi icermez.\n%%EOF\n`,
    'ascii',
  );
}

function buildPlayableHtml5Entries(title) {
  const playableHtml = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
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
  <h1>${title}</h1>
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

  return { 'index.html': playableHtml, 'game.js': gameJs };
}

function demoManifest() {
  const games = [
    {
      slug: 'demo-yanki-saati',
      title: 'Yankı Saati',
      shortDescription: 'Üç saniye önceki adımlarının yankısıyla dev saat kulesindeki dişlileri senkronize et.',
      description: 'Yankı Saati, sessiz bir saat kulesinde kendi geçmiş adımlarınla iş birliği yaptığın tek odalı bir bulmaca oyunu. Her hareketin üç saniye gecikmeyle altın bir ışık yankısına dönüşür. Yankının ağırlık plakasına basıp karşı ağırlıklı tunç kapıyı açmasını sağlarken sen kapıdan geçer ve kule saatini 12:00\'ye senkronize edersin. HTML5 Canvas ile hazırlanan bu kısa demo tarayıcıda doğrudan oynanır.',
      genre: 'Bulmaca',
      engine: 'HTML5 Canvas',
      technologies: ['HTML5', 'CSS', 'JavaScript', 'Canvas'],
      instructions: 'WASD veya ok tuşları ile hareket et (W / ↑ zıpla). Boşluk tuşu ile sabit yankı bırak, R ile odayı yeniden başlat. Telefonda ekranın alt köşelerindeki dokunmatik düğmeleri kullan.',
      members: [
        { userId: 'demo-yanki-member-1', name: 'Defne Karahan', roleType: 'designer' },
        { userId: 'demo-yanki-member-2', name: 'Mert Aksoy', roleType: 'programmer' },
        { userId: 'demo-yanki-member-3', name: 'Selin Demirtaş', roleType: 'designer' },
        { userId: 'demo-yanki-member-4', name: 'Kerem Yılmazer', roleType: 'other' },
      ],
      memberTasks: [
        { userId: 'demo-yanki-member-1', task: 'Oyun Tasarımı & Seviye' },
        { userId: 'demo-yanki-member-2', task: 'Programlama (HTML5 Canvas)' },
        { userId: 'demo-yanki-member-3', task: '2B Sanat & Animasyon' },
        { userId: 'demo-yanki-member-4', task: 'Ses Tasarımı' },
      ],
      html5: buildYankiSaatiHtml5Entries(),
      coverBytes: makeYankiSaatiCover(),
      screenshots: [
        makeYankiSaatiScreenshot(1),
        makeYankiSaatiScreenshot(2),
        makeYankiSaatiScreenshot(3),
      ],
    },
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
      html5: buildPlayableHtml5Entries('Yıldız Patikası'),
      cover: [[35, 53, 103], [103, 77, 153]],
      screenshot: true,
    },
    {
      slug: 'demo-sisli-raflar',
      title: 'Sisli Raflar',
      shortDescription: 'Bir kütüphanede kaybolan notları bul.',
      description: 'Kütüphane labirentinde notları eşleştirerek çıkışa ulaş.',
      genre: 'Bulmaca',
      engine: 'HTML5',
      technologies: ['JavaScript'],
      instructions: 'Yön tuşları ile raflar arasında ilerle.',
      members: [{ userId: 'demo-member-c', name: 'Mert Aral', roleType: 'other' }],
      memberTasks: [],
      cover: [[68, 79, 98], [148, 126, 98]],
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
  ];
  return games.map((game) => ({
    ...game,
    coverBytes: game.coverBytes ?? (game.cover ? makeCover(game.cover[0], game.cover[1]) : null),
  }));
}

function resolveSafeStorageRoot(envName, fallbackPath) {
  const cwd = path.resolve(process.cwd());
  const configured = process.env[envName]?.trim();
  const root = configured ? path.resolve(configured) : path.resolve(fallbackPath);
  if (root === cwd) throw new Error(`${envName} depo kökü olamaz.`);
  for (const name of ['public', '.git', 'src', 'project_context']) {
    const target = path.resolve(cwd, name);
    const relative = path.relative(target, root);
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error(`${envName} korunan bir klasörün içinde olamaz.`);
    }
  }
  return root;
}

async function ensureSafeStorageRoot(envName, fallbackPath) {
  const root = resolveSafeStorageRoot(envName, fallbackPath);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Güvenli olmayan ${envName}.`);
  await chmod(root, 0o700);
  const actual = await realpath(root);
  const cwd = await realpath(process.cwd());
  for (const name of ['public', '.git', 'src', 'project_context']) {
    const protectedPath = path.resolve(cwd, name);
    const relative = path.relative(protectedPath, actual);
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error(`${envName} korunan bir klasöre çözümleniyor.`);
    }
  }
  return actual;
}

async function ensureGameStorageRoot() {
  return ensureSafeStorageRoot('GAME_STORAGE_DIR', path.resolve(process.cwd(), '.local-private-storage/games'));
}

async function ensurePrivateDocumentStorageRoot() {
  return ensureSafeStorageRoot(
    'PRIVATE_DOCUMENT_STORAGE_DIR',
    path.join(os.tmpdir(), 'gamejam-platform-private-storage'),
  );
}

async function ensureSocialStorageRoot() {
  return ensureSafeStorageRoot('SOCIAL_STORAGE_DIR', path.resolve(process.cwd(), '.local-private-storage/social'));
}

async function ensureFileInRoot(root, relativeName, bytes, pattern, label) {
  if (!pattern.test(relativeName)) throw new Error(`Güvenli olmayan ${label} dosya adı.`);
  const fullPath = path.join(root, relativeName);
  await mkdir(path.dirname(fullPath), { recursive: true, mode: 0o700 });
  await writeFile(fullPath, bytes, { mode: 0o600 });
  return fullPath;
}

function demoFiles(game) {
  const files = [];
  if (game.html5) {
    files.push({
      kind: 'html5_zip',
      name: `${game.slug}-html5.zip`,
      bytes: createDeflatedZip(game.html5),
      entries: Object.entries(game.html5).map(([asset, content]) => [asset, Buffer.byteLength(content, 'utf8')]),
    });
  }
  if (game.coverBytes) files.push({ kind: 'cover', name: `${game.slug}-kapak.png`, bytes: game.coverBytes });
  if (Array.isArray(game.screenshots) && game.screenshots.length > 0) {
    game.screenshots.forEach((bytes, index) => {
      files.push({ kind: 'screenshot', name: `${game.slug}-ekran-${index + 1}.png`, bytes });
    });
  } else if (game.screenshot) {
    files.push({ kind: 'screenshot', name: `${game.slug}-ekran.png`, bytes: makeCover([230, 190, 112], [44, 59, 92]) });
  }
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

async function upsertEvent(client, event, settings, extra = {}) {
  const result = await client.query(
    `INSERT INTO events (
       slug, name, event_year, description, event_date, status,
       location, contact_email, rules,
       registration_open_date, registration_close_date, settings
     )
     VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10::date, $11::date, $12::jsonb)
     ON CONFLICT (slug) DO UPDATE SET
       name = EXCLUDED.name,
       event_year = EXCLUDED.event_year,
       description = EXCLUDED.description,
       event_date = EXCLUDED.event_date,
       status = EXCLUDED.status,
       location = EXCLUDED.location,
       contact_email = EXCLUDED.contact_email,
       rules = EXCLUDED.rules,
       registration_open_date = EXCLUDED.registration_open_date,
       registration_close_date = EXCLUDED.registration_close_date,
       settings = EXCLUDED.settings
     RETURNING id::text`,
    [
      event.slug,
      event.name,
      event.year,
      event.description,
      event.date,
      event.status,
      extra.location ?? 'Sentetik Kampüs Salonu',
      extra.contactEmail ?? 'demo-iletisim@gamejam.invalid',
      extra.rules ?? 'Demo verisidir; gerçek yarışma kuralı değildir.',
      event.registrationOpen,
      event.registrationClose,
      JSON.stringify(settings),
    ],
  );
  const eventId = result.rows[0].id;
  await client.query(
    `INSERT INTO event_jam_settings (event_id, theme, description, rules, opens_at, starts_at, ends_at)
     VALUES ($1::bigint, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz)
     ON CONFLICT (event_id) DO UPDATE SET
       theme = EXCLUDED.theme,
       description = EXCLUDED.description,
       rules = EXCLUDED.rules,
       opens_at = EXCLUDED.opens_at,
       starts_at = EXCLUDED.starts_at,
       ends_at = EXCLUDED.ends_at`,
    [
      eventId,
      extra.theme ?? 'Gece ve Işık',
      event.description,
      extra.rules ?? 'Demo verisidir; kurgusal etkinlik akışı.',
      event.opensAt ?? null,
      event.startsAt,
      event.endsAt,
    ],
  );
  await client.query(
    'INSERT INTO event_application_configs (event_id) VALUES ($1::bigint) ON CONFLICT (event_id) DO NOTHING',
    [eventId],
  );
  return eventId;
}

async function upsertMembership(client, eventId, userId, roleCode) {
  const result = await client.query(
    `INSERT INTO event_memberships (event_id, user_id, role_code, status, assigned_by)
     VALUES ($1::bigint, $2, $3, 'active', $4)
     ON CONFLICT (event_id, user_id, role_code) DO UPDATE SET status = 'active', revoked_at = NULL
     RETURNING id::text`,
    [eventId, userId, roleCode, DEMO_AUTHOR_ID],
  );
  return result.rows[0].id;
}

async function ensureTeamsAndMemberships(client, eventId, teamDefs, membershipDefs) {
  const membershipIds = new Map();
  for (const def of membershipDefs) {
    const id = await upsertMembership(client, eventId, def.userId, def.role);
    membershipIds.set(`${def.userId}:${def.role}`, id);
  }

  const teamIds = new Map();
  for (const team of teamDefs) {
    const existing = await client.query(
      `SELECT id::text FROM event_teams WHERE event_id = $1::bigint AND name = $2 AND created_by = $3 LIMIT 1`,
      [eventId, team.name, DEMO_AUTHOR_ID],
    );
    let teamId = existing.rows[0]?.id;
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

  for (const def of membershipDefs) {
    if (!def.teamKey) continue;
    const teamId = teamIds.get(def.teamKey);
    const exists = await client.query(
      `SELECT 1 FROM event_team_memberships WHERE event_id = $1::bigint AND user_id = $2 AND active`,
      [eventId, def.userId],
    );
    if (!exists.rowCount) {
      await client.query(
        `INSERT INTO event_team_memberships (event_id, team_id, user_id, role_type)
         VALUES ($1::bigint, $2::bigint, $3, $4)`,
        [eventId, teamId, def.userId, def.roleType],
      );
    }
  }

  return { teamIds, membershipIds };
}

async function seedDemoGameWithVersion(client, { eventId, game, teamId, isDemo, submittedBy, pin, publish, createdFiles }) {
  const existing = await client.query(
    `SELECT id::text, event_id::text AS "eventId", team_id::text AS "teamId", is_demo AS "isDemo",
            pinned_version_id::text AS "pinnedVersionId", published_version_id::text AS "publishedVersionId"
     FROM event_games
     WHERE slug = $1`,
    [game.slug],
  );
  if (existing.rows[0]) {
    if (
      existing.rows[0].eventId !== eventId ||
      Boolean(existing.rows[0].isDemo) !== Boolean(isDemo) ||
      (existing.rows[0].teamId ?? null) !== (teamId ?? null)
    ) {
      throw new Error(`Demo oyunu "${game.slug}" beklenen etkinlik veya takım bağıyla uyuşmuyor.`);
    }
  }

  const row =
    existing.rows[0] ||
    (
      await client.query(
        `INSERT INTO event_games (event_id, team_id, slug, is_demo, draft, draft_revision)
         VALUES ($1::bigint, $2::bigint, $3, $4, '{}'::jsonb, 1)
         RETURNING id::text, pinned_version_id::text AS "pinnedVersionId", published_version_id::text AS "publishedVersionId"`,
        [eventId, teamId, game.slug, isDemo],
      )
    ).rows[0];

  const submissionKey = `demo-seed:${game.slug}`;
  const storedVersion = await client.query(
    'SELECT id::text FROM event_game_versions WHERE game_id = $1::bigint AND submission_key = $2',
    [row.id, submissionKey],
  );
  const gameRoot = await ensureGameStorageRoot();
  const wanted = demoFiles(game);

  if (storedVersion.rows[0]) {
    const oldFiles = await client.query(
      `SELECT f.file_kind AS kind, f.original_name AS name, f.storage_relative_path AS path
       FROM event_game_version_files vf
       JOIN event_game_files f ON f.id = vf.file_id
       WHERE vf.version_id = $1::bigint`,
      [storedVersion.rows[0].id],
    );
    const wantedByName = new Map(wanted.map((item) => [item.name, item]));
    for (const file of oldFiles.rows) {
      const match = wantedByName.get(file.name) ?? wanted.find((item) => item.kind === file.kind);
      if (match) {
        await ensureFileInRoot(gameRoot, file.path, match.bytes, /^[a-f0-9]{32}\.(?:zip|img)$/, 'demo oyun');
      }
    }
    if (pin && !row.pinnedVersionId) {
      await client.query(
        'UPDATE event_games SET pinned_version_id = $2::bigint WHERE id = $1::bigint AND pinned_version_id IS NULL',
        [row.id, storedVersion.rows[0].id],
      );
    }
    if (publish) {
      await client.query(
        'UPDATE event_games SET published_version_id = $2::bigint, published_at = COALESCE(published_at, clock_timestamp()) WHERE id = $1::bigint',
        [row.id, storedVersion.rows[0].id],
      );
    }
    return { gameId: row.id, versionId: storedVersion.rows[0].id };
  }

  const prepared = [];
  for (const file of wanted) {
    const extension = file.kind === 'cover' || file.kind === 'screenshot' ? 'img' : 'zip';
    const storagePath = `${randomBytes(16).toString('hex')}.${extension}`;
    const fullPath = await ensureFileInRoot(gameRoot, storagePath, file.bytes, /^[a-f0-9]{32}\.(?:zip|img)$/, 'demo oyun');
    createdFiles.push(fullPath);
    const id = randomUUID();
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
  const html5File = prepared.find((file) => file.kind === 'html5_zip');
  const draftData = {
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
    html5FileId: html5File?.id ?? null,
    downloadFileId: null,
    memberTasks: game.memberTasks,
  };
  const snapshot = {
    ...draftData,
    members: game.members,
    files: prepared.map((file) => file.id),
    demo: Boolean(isDemo),
  };
  const version = await client.query(
    `INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submission_key, snapshot)
     VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb)
     RETURNING id::text`,
    [eventId, row.id, submittedBy, submissionKey, JSON.stringify(snapshot)],
  );
  for (const file of prepared) {
    await client.query(
      'INSERT INTO event_game_version_files (event_id, game_id, version_id, file_id) VALUES ($1::bigint, $2::bigint, $3::bigint, $4::uuid)',
      [eventId, row.id, version.rows[0].id, file.id],
    );
  }
  await client.query(
    `UPDATE event_games
     SET draft = CASE WHEN $2 THEN draft ELSE $3::jsonb END,
         pinned_version_id = CASE WHEN $4 THEN $5::bigint ELSE pinned_version_id END,
         published_version_id = CASE WHEN $6 THEN $5::bigint ELSE published_version_id END,
         published_at = CASE WHEN $6 THEN COALESCE(published_at, clock_timestamp()) ELSE published_at END
     WHERE id = $1::bigint`,
    [row.id, Boolean(isDemo), JSON.stringify(draftData), Boolean(pin), version.rows[0].id, Boolean(publish)],
  );
  return { gameId: row.id, versionId: version.rows[0].id };
}

async function seedApplicationOpenEvent(client, applicationEventId, createdFiles) {
  await upsertMembership(client, applicationEventId, DEMO_ORGANIZER_ID, 'organizer');

  await client.query(
    `INSERT INTO event_selection_settings (event_id, criteria, class_priority, rejection_priority)
     VALUES ($1::bigint, $2::jsonb, 10, 5)
     ON CONFLICT (event_id) DO NOTHING`,
    [
      applicationEventId,
      JSON.stringify([
        { key: 'motivation', label: 'Motivasyon', weight: 40 },
        { key: 'experience', label: 'Deneyim', weight: 60 },
      ]),
    ],
  );

  const docRoot = await ensurePrivateDocumentStorageRoot();

  for (const applicant of DEMO_APPLICANT_FIXTURES) {
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified")
       VALUES ($1, $2, $3, true)
       ON CONFLICT ("id") DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email`,
      [applicant.userId, applicant.name, applicant.email],
    );
    await client.query(
      `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at)
       VALUES ($1, $2, 'inactive', CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO NOTHING`,
      [applicant.userId, applicant.name],
    );

    const existingApp = await client.query(
      'SELECT id::text FROM event_applications WHERE event_id = $1::bigint AND applicant_user_id = $2',
      [applicationEventId, applicant.userId],
    );
    let applicationId = existingApp.rows[0]?.id;
    if (!applicationId) {
      const emailVerified = applicant.emailStatus === 'verified';
      const studentReviewed = applicant.studentStatus === 'verified' || applicant.studentStatus === 'rejected';
      const inserted = await client.query(
        `INSERT INTO event_applications (
           event_id, applicant_user_id, full_name, student_number, phone,
           university_email, email_mailbox_channel, faculty, department, class_year, gpa, category,
           experience_summary, tools_used, motivation, application_status,
           email_verification_status, verified_email_address, email_verified_at,
           student_status_verification, student_status_reviewed_by, student_status_reviewed_at,
           student_status_review_note, result_summary
         ) VALUES (
           $1::bigint, $2, $3, $4, $5,
           $6, $7, $8, $9, $10, $11, $12,
           'Kurgusal demo başvuru özeti.', 'HTML5, Tasarım araçları', 'Demo sürecini deneyimlemek.', $13,
           $14, $15, CASE WHEN $16 THEN clock_timestamp() ELSE NULL END,
           $17, $18, CASE WHEN $19 THEN clock_timestamp() ELSE NULL END,
           $20, $21
         )
         RETURNING id::text`,
        [
          applicationEventId,
          applicant.userId,
          applicant.name,
          applicant.studentNumber,
          applicant.phone,
          applicant.universityEmail,
          applicant.mailboxChannel,
          applicant.faculty,
          applicant.department,
          applicant.classYear,
          applicant.gpa,
          applicant.category,
          applicant.status,
          applicant.emailStatus,
          emailVerified ? applicant.universityEmail : null,
          emailVerified,
          applicant.studentStatus,
          studentReviewed ? DEMO_ORGANIZER_ID : null,
          studentReviewed,
          applicant.reviewNote ?? '',
          applicant.resultSummary ?? '',
        ],
      );
      applicationId = inserted.rows[0].id;
    }

    for (const doc of applicant.documents) {
      const existingDoc = await client.query(
        `SELECT storage_relative_path AS path
         FROM application_documents
         WHERE application_id = $1::bigint AND document_kind = $2 AND is_active = true AND deleted_at IS NULL
         LIMIT 1`,
        [applicationId, doc.kind],
      );
      const pdfBytes = buildSyntheticPdf(`${applicant.studentNumber}-${doc.kind}`);
      if (existingDoc.rows[0]) {
        await ensureFileInRoot(
          docRoot,
          existingDoc.rows[0].path,
          pdfBytes,
          /^(?:quarantine|clean)\/[a-f0-9]{32}\.pdf$/,
          'demo başvuru belgesi',
        );
        continue;
      }
      const safeStorageName = `${randomBytes(16).toString('hex')}.pdf`;
      const storageRelativePath = `clean/${safeStorageName}`;
      const fullPath = await ensureFileInRoot(
        docRoot,
        storageRelativePath,
        pdfBytes,
        /^clean\/[a-f0-9]{32}\.pdf$/,
        'demo başvuru belgesi',
      );
      createdFiles.push(fullPath);
      await client.query(
        `INSERT INTO application_documents (
           application_id, event_id, owner_user_id, document_kind, original_filename,
           safe_storage_name, storage_relative_path, storage_zone,
           declared_mime_type, detected_mime_type, byte_size, sha256,
           scan_status, scan_adapter, scan_detail, scanned_at
         ) VALUES (
           $1::bigint, $2::bigint, $3, $4, $5,
           $6, $7, 'private_clean',
           'application/pdf', 'application/pdf', $8, $9,
           'clean', 'demo_seed', 'Kurgusal, sentetik demo belgesi.', clock_timestamp()
         )`,
        [
          applicationId,
          applicationEventId,
          applicant.userId,
          doc.kind,
          doc.name,
          safeStorageName,
          storageRelativePath,
          pdfBytes.length,
          createHash('sha256').update(pdfBytes).digest('hex'),
        ],
      );
    }
  }
}

async function seedActiveJamEvent(client, activeEventId, activeDates, createdFiles) {
  const { teamIds, membershipIds } = await ensureTeamsAndMemberships(
    client,
    activeEventId,
    DEMO_ACTIVE_TEAMS,
    DEMO_ACTIVE_MEMBERSHIPS,
  );
  const kuzeyTeamId = teamIds.get('kuzey');
  const fenerTeamId = teamIds.get('fener');

  await client.query(
    `INSERT INTO event_team_settings (event_id, team_count, min_members, max_members, min_programmers, min_designers)
     VALUES ($1::bigint, 2, 1, 6, 0, 0)
     ON CONFLICT (event_id) DO NOTHING`,
    [activeEventId],
  );

  // Team tasks and devlogs
  const tasks = [
    { teamId: kuzeyTeamId, title: 'Gece haritası ve ışık prototipi', assignee: DEMO_PARTICIPANT_ID, status: 'done' },
    { teamId: kuzeyTeamId, title: 'Ses efektleri ve bitiş ekranı', assignee: DEMO_PARTICIPANT_3_ID, status: 'doing' },
    { teamId: fenerTeamId, title: 'Ana karakter animasyonu ve menü taslağı', assignee: DEMO_PARTICIPANT_2_ID, status: 'todo' },
  ];
  for (const task of tasks) {
    const exists = await client.query(
      `SELECT 1 FROM event_team_tasks WHERE event_id = $1::bigint AND team_id = $2::bigint AND title = $3 LIMIT 1`,
      [activeEventId, task.teamId, task.title],
    );
    if (!exists.rowCount) {
      await client.query(
        `INSERT INTO event_team_tasks (event_id, team_id, title, assignee_user_id, status, created_by)
         VALUES ($1::bigint, $2::bigint, $3, $4, $5, $6)`,
        [activeEventId, task.teamId, task.title, task.assignee, task.status, task.assignee],
      );
    }
  }

  const devlogs = [
    {
      teamId: kuzeyTeamId,
      author: DEMO_PARTICIPANT_ID,
      body: 'İlk oynanabilir sürüm hazır; fener ışığı ve çarpışma test edildi.',
    },
    {
      teamId: fenerTeamId,
      author: DEMO_PARTICIPANT_2_ID,
      body: 'İlk eskizler tamamlandı; teslim öncesi HTML5 paketlemesine geçilecek.',
    },
  ];
  for (const devlog of devlogs) {
    const exists = await client.query(
      `SELECT 1 FROM event_team_devlogs WHERE event_id = $1::bigint AND team_id = $2::bigint AND author_user_id = $3 AND body = $4 LIMIT 1`,
      [activeEventId, devlog.teamId, devlog.author, devlog.body],
    );
    if (!exists.rowCount) {
      await client.query(
        `INSERT INTO event_team_devlogs (event_id, team_id, author_user_id, body)
         VALUES ($1::bigint, $2::bigint, $3, $4)`,
        [activeEventId, devlog.teamId, devlog.author, devlog.body],
      );
    }
  }

  // Training sessions (1 completed + 1 upcoming), attendance, and payouts
  await client.query(
    'INSERT INTO event_training_settings (event_id, attendance_threshold) VALUES ($1::bigint, 75) ON CONFLICT (event_id) DO NOTHING',
    [activeEventId],
  );
  await client.query(
    `INSERT INTO training_rates (event_id, user_id, training_id, role_code, hourly_rate_cents)
     VALUES ($1::bigint, $2, NULL, 'instructor', 50000)
     ON CONFLICT DO NOTHING`,
    [activeEventId, DEMO_INSTRUCTOR_ID],
  );

  const trainingDefs = [
    {
      title: 'Oyun Döngüsü ve Seviye Tasarımı Atölyesi',
      description: 'Tamamlanmış kurgusal demo atölye oturumu.',
      startsAt: activeDates.completedTrainingAt,
      location: 'Sentetik Salon A',
      plannedMinutes: 90,
      completed: true,
    },
    {
      title: 'Sunum ve HTML5 Paketleme Buluşması',
      description: 'Yaklaşan kurgusal demo eğitim oturumu.',
      startsAt: activeDates.upcomingTrainingAt,
      location: 'Sentetik Salon B',
      plannedMinutes: 60,
      completed: false,
    },
  ];
  for (const def of trainingDefs) {
    const existingTraining = await client.query(
      `SELECT id::text FROM training_sessions WHERE event_id = $1::bigint AND title = $2 AND created_by = $3 LIMIT 1`,
      [activeEventId, def.title, DEMO_AUTHOR_ID],
    );
    let trainingId = existingTraining.rows[0]?.id;
    if (trainingId) {
      await client.query(
        `UPDATE training_sessions
         SET description = $2, starts_at = $3::timestamptz, location = $4, planned_minutes = $5, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::bigint`,
        [trainingId, def.description, def.startsAt, def.location, def.plannedMinutes],
      );
    } else {
      const inserted = await client.query(
        `INSERT INTO training_sessions (event_id, title, description, starts_at, location, planned_minutes, status, created_by)
         VALUES ($1::bigint, $2, $3, $4::timestamptz, $5, $6, 'scheduled', $7)
         RETURNING id::text`,
        [activeEventId, def.title, def.description, def.startsAt, def.location, def.plannedMinutes, DEMO_AUTHOR_ID],
      );
      trainingId = inserted.rows[0].id;
    }

    await client.query(
      `INSERT INTO training_staff (event_id, training_id, user_id, role_code)
       VALUES ($1::bigint, $2::bigint, $3, 'instructor')
       ON CONFLICT (training_id, user_id, role_code) DO NOTHING`,
      [activeEventId, trainingId, DEMO_INSTRUCTOR_ID],
    );

    if (def.completed) {
      const attendanceRows = [
        { userId: DEMO_PARTICIPANT_ID, status: 'present' },
        { userId: DEMO_PARTICIPANT_2_ID, status: 'late' },
        { userId: DEMO_PARTICIPANT_3_ID, status: 'present' },
      ];
      for (const att of attendanceRows) {
        const membershipId = membershipIds.get(`${att.userId}:participant`);
        await client.query(
          `INSERT INTO training_attendance (event_id, training_id, user_id, membership_id, status, reason, recorded_by)
           VALUES ($1::bigint, $2::bigint, $3, $4::bigint, $5, '', $6)
           ON CONFLICT (training_id, user_id) DO NOTHING`,
          [activeEventId, trainingId, att.userId, membershipId, att.status, DEMO_INSTRUCTOR_ID],
        );
      }
      await client.query(
        `INSERT INTO instructor_payouts (
           event_id, training_id, staff_user_id, role_code,
           planned_minutes, actual_minutes, hourly_rate_cents, amount_cents,
           status, explanation, approved_by, approved_at
         ) VALUES (
           $1::bigint, $2::bigint, $3, 'instructor',
           90, 90, 50000, 75000,
           'approved', 'Tamamlanan demo oturumu hakedişi.', $4, clock_timestamp()
         )
         ON CONFLICT (training_id, staff_user_id, role_code) DO NOTHING`,
        [activeEventId, trainingId, DEMO_INSTRUCTOR_ID, DEMO_ORGANIZER_ID],
      );
    } else {
      await client.query(
        `INSERT INTO instructor_payouts (
           event_id, training_id, staff_user_id, role_code,
           planned_minutes, actual_minutes, hourly_rate_cents, amount_cents,
           status, explanation
         ) VALUES (
           $1::bigint, $2::bigint, $3, 'instructor',
           60, NULL, 50000, 50000,
           'pending', 'Yaklaşan demo oturumu için planlanan hakediş.'
         )
         ON CONFLICT (training_id, staff_user_id, role_code) DO NOTHING`,
        [activeEventId, trainingId, DEMO_INSTRUCTOR_ID],
      );
    }
  }

  // Published announcement (immutable once published, never update on rerun)
  const existingAnnouncement = await client.query(
    `SELECT id::text FROM event_announcements WHERE event_id = $1::bigint AND title = $2 AND created_by = $3 LIMIT 1`,
    [activeEventId, DEMO_ANNOUNCEMENT_TITLE, DEMO_ORGANIZER_ID],
  );
  if (!existingAnnouncement.rowCount) {
    const annBody = 'Demo etkinliğinin teması Gece ve Işık olarak açıklandı. Takımlar görevlerini çalışma alanında güncelleyip teslimlerini süre bitmeden tamamlayabilir.';
    const targetRoles = ['organizer', 'instructor', 'jury', 'participant', 'applicant'];
    const inserted = await client.query(
      `INSERT INTO event_announcements (event_id, title, body, target_roles, status, published_at, created_by)
       VALUES ($1::bigint, $2, $3, $4::text[], 'published', clock_timestamp(), $5)
       RETURNING id::text`,
      [activeEventId, DEMO_ANNOUNCEMENT_TITLE, annBody, targetRoles, DEMO_ORGANIZER_ID],
    );
    await client.query(
      `INSERT INTO event_announcement_history (event_id, announcement_id, action, actor_user_id, reason, after_data)
       VALUES ($1::bigint, $2::bigint, 'published', $3, 'Demo veri kurulumu', $4::jsonb)`,
      [
        activeEventId,
        inserted.rows[0].id,
        DEMO_ORGANIZER_ID,
        JSON.stringify({ title: DEMO_ANNOUNCEMENT_TITLE, status: 'published', targetRoles }),
      ],
    );
  }

  // Public social post with synthetic photo
  const socialRoot = await ensureSocialStorageRoot();
  const socialBytes = makeCover([25, 42, 86], [235, 185, 98]);
  const existingPost = await client.query(
    `SELECT id::text FROM social_posts WHERE event_id = $1::bigint AND author_user_id = $2 AND caption = $3 AND deleted_at IS NULL LIMIT 1`,
    [activeEventId, DEMO_PARTICIPANT_ID, DEMO_SOCIAL_CAPTION],
  );
  let postId = existingPost.rows[0]?.id;
  if (postId) {
    const existingMedia = await client.query(
      `SELECT storage_relative_path AS path FROM social_media_files WHERE event_id = $1::bigint AND post_id = $2::bigint LIMIT 1`,
      [activeEventId, postId],
    );
    if (existingMedia.rows[0]) {
      await ensureFileInRoot(
        socialRoot,
        existingMedia.rows[0].path,
        socialBytes,
        /^[a-f0-9]{32}\.img$/,
        'demo sosyal görsel',
      );
    }
  } else {
    const insertedPost = await client.query(
      `INSERT INTO social_posts (event_id, author_user_id, caption, album, visibility, moderation_status)
       VALUES ($1::bigint, $2, $3, 'Atölyeden Kareler', 'public', 'visible')
       RETURNING id::text`,
      [activeEventId, DEMO_PARTICIPANT_ID, DEMO_SOCIAL_CAPTION],
    );
    postId = insertedPost.rows[0].id;
    await client.query(
      `INSERT INTO social_post_team_tags (event_id, post_id, team_id)
       VALUES ($1::bigint, $2::bigint, $3::bigint)
       ON CONFLICT (post_id, team_id) DO NOTHING`,
      [activeEventId, postId, kuzeyTeamId],
    );
    const storagePath = `${randomBytes(16).toString('hex')}.img`;
    const fullPath = await ensureFileInRoot(socialRoot, storagePath, socialBytes, /^[a-f0-9]{32}\.img$/, 'demo sosyal görsel');
    createdFiles.push(fullPath);
    await client.query(
      `INSERT INTO social_media_files (
         id, event_id, uploaded_by, purpose, post_id, original_name,
         storage_relative_path, detected_mime_type, byte_size, width, height,
         sha256, scan_status, scan_adapter, scan_detail, sort_order
       ) VALUES (
         $1::uuid, $2::bigint, $3, 'post_photo', $4::bigint, 'demo-atolye.png',
         $5, 'image/png', $6, 480, 300,
         $7, 'clean', 'demo_seed', 'Özgün, sentetik demo görseli.', 0
       )`,
      [
        randomUUID(),
        activeEventId,
        DEMO_PARTICIPANT_ID,
        postId,
        storagePath,
        socialBytes.length,
        createHash('sha256').update(socialBytes).digest('hex'),
      ],
    );
  }

  // Sponsor, budget categories/items, catering, inventory, organizer task
  await client.query(
    `INSERT INTO event_sponsors (event_id, name, category, website_url, support_type, cash_amount_cents, show_on_public_page, created_by)
     SELECT $1::bigint, 'Kurgusal Pusula Yazılım', 'Ana Sponsor', 'https://pusula-demo.invalid',
            'cash', 250000, true, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM event_sponsors WHERE event_id = $1::bigint AND name = 'Kurgusal Pusula Yazılım'
     )`,
    [activeEventId, DEMO_ORGANIZER_ID],
  );

  const ensureBudgetCategory = async (name, kind) => {
    const existing = await client.query(
      `SELECT id::text FROM event_budget_categories WHERE event_id = $1::bigint AND kind = $2 AND lower(btrim(name)) = lower(btrim($3)) LIMIT 1`,
      [activeEventId, kind, name],
    );
    if (existing.rows[0]) return existing.rows[0].id;
    const inserted = await client.query(
      `INSERT INTO event_budget_categories (event_id, name, kind)
       VALUES ($1::bigint, $2, $3)
       RETURNING id::text`,
      [activeEventId, name, kind],
    );
    return inserted.rows[0].id;
  };
  const incomeCategoryId = await ensureBudgetCategory('Sponsorluk Geliri', 'income');
  const expenseCategoryId = await ensureBudgetCategory('Organizasyon Gideri', 'expense');

  const budgetItems = [
    { categoryId: incomeCategoryId, direction: 'income', title: 'Ana sponsor nakdi desteği', planned: 250000, actual: 250000 },
    { categoryId: expenseCategoryId, direction: 'expense', title: 'Etkinlik salon ve baskı giderleri', planned: 80000, actual: 65000 },
  ];
  for (const item of budgetItems) {
    const exists = await client.query(
      `SELECT 1 FROM event_budget_items WHERE event_id = $1::bigint AND direction = $2 AND title = $3 LIMIT 1`,
      [activeEventId, item.direction, item.title],
    );
    if (!exists.rowCount) {
      await client.query(
        `INSERT INTO event_budget_items (event_id, category_id, direction, title, planned_amount_cents, actual_amount_cents, item_date, note, created_by)
         VALUES ($1::bigint, $2::bigint, $3, $4, $5, $6, $7::date, 'Demo bütçe kaydı.', $8)`,
        [activeEventId, item.categoryId, item.direction, item.title, item.planned, item.actual, activeDates.date, DEMO_ORGANIZER_ID],
      );
    }
  }

  const cateringExists = await client.query(
    `SELECT 1 FROM event_catering_items WHERE event_id = $1::bigint AND title = 'İlk gün akşam ikramı' LIMIT 1`,
    [activeEventId],
  );
  if (!cateringExists.rowCount) {
    await client.query(
      `INSERT INTO event_catering_items (event_id, title, person_count, unit_amount_cents, item_date, note, created_by)
       VALUES ($1::bigint, 'İlk gün akşam ikramı', 30, 15000, $2::date, 'Demo ikram kalemi.', $3)`,
      [activeEventId, activeDates.date, DEMO_ORGANIZER_ID],
    );
  }

  const inventoryExists = await client.query(
    `SELECT 1 FROM event_inventory_items WHERE event_id = $1::bigint AND name = 'Yedek Uzatma Kablosu' LIMIT 1`,
    [activeEventId],
  );
  if (!inventoryExists.rowCount) {
    await client.query(
      `INSERT INTO event_inventory_items (event_id, name, category, total_quantity, note)
       VALUES ($1::bigint, 'Yedek Uzatma Kablosu', 'Ekipman', 10, 'Demo envanter kaydı.')`,
      [activeEventId],
    );
  }

  const orgTaskExists = await client.query(
    `SELECT 1 FROM event_organizer_tasks WHERE event_id = $1::bigint AND title = 'Jüri değerlendirme toplantısı hazırlığı' LIMIT 1`,
    [activeEventId],
  );
  if (!orgTaskExists.rowCount) {
    await client.query(
      `INSERT INTO event_organizer_tasks (event_id, title, assignee_user_id, due_date, status, note, created_by)
       VALUES ($1::bigint, 'Jüri değerlendirme toplantısı hazırlığı', $2, $3::date, 'doing', 'Demo organizatör görevi.', $2)`,
      [activeEventId, DEMO_ORGANIZER_ID, activeDates.dueTomorrow],
    );
  }

  // Games: 1 submitted & pinned team game (non-demo so jury can evaluate), 1 draft team game
  const submittedGame = {
    slug: DEMO_ACTIVE_SUBMITTED_SLUG,
    title: 'Gece Pusulası',
    shortDescription: 'Karanlıkta ışık izini takip eden HTML5 yarışma teslimi.',
    description: 'Kuzey Atölyesi tarafından teslim edilmiş kurgusal demo oyunu.',
    genre: 'Arcade',
    engine: 'HTML5 Canvas',
    technologies: ['JavaScript', 'Canvas'],
    instructions: 'Ok tuşları veya WASD ile hareket et, yıldızları topla.',
    members: [
      { userId: DEMO_PARTICIPANT_ID, name: 'Demo Katılımcı', roleType: 'programmer' },
      { userId: DEMO_PARTICIPANT_3_ID, name: 'Demo Katılımcı 3', roleType: 'designer' },
    ],
    memberTasks: [
      { userId: DEMO_PARTICIPANT_ID, task: 'Oyun döngüsü ve çarpışma' },
      { userId: DEMO_PARTICIPANT_3_ID, task: 'Işık paleti ve arayüz' },
    ],
    html5: buildPlayableHtml5Entries('Gece Pusulası'),
    coverBytes: makeCover([22, 40, 88], [220, 175, 92]),
    screenshot: false,
  };
  await seedDemoGameWithVersion(client, {
    eventId: activeEventId,
    game: submittedGame,
    teamId: kuzeyTeamId,
    isDemo: false,
    submittedBy: DEMO_PARTICIPANT_ID,
    pin: true,
    publish: false,
    createdFiles,
  });

  const existingDraftGame = await client.query(
    `SELECT id::text, event_id::text AS "eventId", team_id::text AS "teamId", is_demo AS "isDemo"
     FROM event_games WHERE slug = $1`,
    [DEMO_ACTIVE_DRAFT_SLUG],
  );
  if (existingDraftGame.rows[0]) {
    if (
      existingDraftGame.rows[0].eventId !== activeEventId ||
      existingDraftGame.rows[0].isDemo ||
      existingDraftGame.rows[0].teamId !== fenerTeamId
    ) {
      throw new Error(`Demo taslak oyunu "${DEMO_ACTIVE_DRAFT_SLUG}" beklenen bağla uyuşmuyor.`);
    }
  } else {
    const draftPayload = {
      title: 'Fenerin Yankısı (Taslak)',
      shortDescription: 'Teslim bekleyen kurgusal yarışma oyunu taslağı.',
      description: 'Fener Stüdyo son düzenlemelerini yapıyor; henüz teslim edilmedi.',
      genre: 'Bulmaca',
      engine: 'HTML5 Canvas',
      technologies: ['JavaScript'],
      instructions: 'Teslim öncesi doldurulacak.',
      memberTasks: [{ userId: DEMO_PARTICIPANT_2_ID, task: 'Bölüm tasarımı ve ses taslağı' }],
      videoUrl: '',
      githubUrl: '',
      downloadUrl: '',
      coverFileId: null,
      screenshotFileIds: [],
      html5FileId: null,
      downloadFileId: null,
    };
    await client.query(
      `INSERT INTO event_games (event_id, team_id, slug, is_demo, draft, draft_revision)
       VALUES ($1::bigint, $2::bigint, $3, false, $4::jsonb, 1)`,
      [activeEventId, fenerTeamId, DEMO_ACTIVE_DRAFT_SLUG, JSON.stringify(draftPayload)],
    );
  }

  // Jury rubric & assignment (never overwrite rubric after evaluations exist)
  await client.query(
    `INSERT INTO event_jury_rubrics (event_id, criteria, updated_by)
     VALUES ($1::bigint, $2::jsonb, $3)
     ON CONFLICT (event_id) DO NOTHING`,
    [activeEventId, JSON.stringify(DEMO_RUBRIC_CRITERIA), DEMO_ORGANIZER_ID],
  );
  const existingAssignment = await client.query(
    `SELECT 1 FROM event_jury_assignments
     WHERE event_id = $1::bigint AND jury_user_id = $2 AND scope = 'all' AND active
     LIMIT 1`,
    [activeEventId, DEMO_JURY_ID],
  );
  if (!existingAssignment.rowCount) {
    await client.query(
      `INSERT INTO event_jury_assignments (event_id, jury_user_id, scope, game_id, assigned_by)
       VALUES ($1::bigint, $2, 'all', NULL, $3)`,
      [activeEventId, DEMO_JURY_ID, DEMO_ORGANIZER_ID],
    );
  }
}

async function ensureArchiveWinnerTeam(client, eventId, teamIds) {
  const atolyeTeamId = teamIds.get('atolye');
  if (!atolyeTeamId) {
    throw new Error('Arşiv etkinliği için Atölye Kırkiki takımı bulunamadı.');
  }
  const legacyTeams = await client.query(
    `SELECT id::text FROM event_teams
     WHERE event_id = $1::bigint AND name = 'Kuzey Atölyesi' AND created_by = $2 AND active`,
    [eventId, DEMO_AUTHOR_ID],
  );
  if (legacyTeams.rowCount === 0) return;

  for (const legacy of legacyTeams.rows) {
    const activeMembers = await client.query(
      `SELECT id::text, user_id AS "userId", role_type AS "roleType"
       FROM event_team_memberships
       WHERE event_id = $1::bigint AND team_id = $2::bigint AND active`,
      [eventId, legacy.id],
    );
    for (const member of activeMembers.rows) {
      await client.query(
        `UPDATE event_team_memberships
         SET active = false, ended_at = clock_timestamp(), ended_by = $2,
             end_reason = 'Demo arşiv birincilik takımı Atölye Kırkiki olarak güncellendi.'
         WHERE id = $1::bigint`,
        [member.id, DEMO_ORGANIZER_ID],
      );
      await client.query(
        `INSERT INTO event_team_change_history (event_id, user_id, actor_user_id, from_team_id, to_team_id, reason)
         VALUES ($1::bigint, $2, $3, $4::bigint, $5::bigint, 'Demo arşiv birincilik takımı Atölye Kırkiki olarak güncellendi.')`,
        [eventId, member.userId, DEMO_ORGANIZER_ID, legacy.id, atolyeTeamId],
      );
      const alreadyInAtolye = await client.query(
        `SELECT 1 FROM event_team_memberships WHERE event_id = $1::bigint AND user_id = $2 AND active`,
        [eventId, member.userId],
      );
      if (!alreadyInAtolye.rowCount) {
        await client.query(
          `INSERT INTO event_team_memberships (event_id, team_id, user_id, role_type)
           VALUES ($1::bigint, $2::bigint, $3, $4)`,
          [eventId, atolyeTeamId, member.userId, member.roleType],
        );
      }
    }
    await client.query(
      `UPDATE event_teams
       SET active = false, ended_at = clock_timestamp()
       WHERE id = $1::bigint AND active`,
      [legacy.id],
    );
  }
}

async function seedArchivedOutcome(client, eventId, archiveEvent, teamIds) {
  await ensureArchiveWinnerTeam(client, eventId, teamIds);

  const gamesResult = await client.query(
    `SELECT g.id::text AS "gameId", g.slug, v.id::text AS "versionId",
            v.snapshot->>'title' AS title
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.published_version_id AND v.event_id = g.event_id
     WHERE g.event_id = $1::bigint AND g.is_demo
       AND g.slug = ANY($2::text[])`,
    [eventId, ['demo-yanki-saati', 'demo-kiyidaki-fener', 'demo-sisli-raflar', 'demo-yildiz-patikasi']],
  );
  const bySlug = new Map(gamesResult.rows.map((row) => [row.slug, row]));
  const first = bySlug.get('demo-yanki-saati');
  const second = bySlug.get('demo-kiyidaki-fener');
  const third = bySlug.get('demo-sisli-raflar');
  const fourth = bySlug.get('demo-yildiz-patikasi');
  if (!first || !second || !third || !fourth) {
    throw new Error('Arşiv etkinliği için beklenen 4 yayımlanmış demo oyunu bulunamadı.');
  }

  const atolyeTeamId = teamIds.get('atolye');
  const fenerTeamId = teamIds.get('fener');
  const martiTeamId = teamIds.get('marti');

  const results = [
    {
      gameId: first.gameId,
      slug: first.slug,
      title: first.title,
      versionId: first.versionId,
      versionNumber: 1,
      teamId: atolyeTeamId,
      teamName: 'Atölye Kırkiki',
      members: [
        { name: 'Demo Katılımcı', roleType: 'programmer' },
        { name: 'Defne Karahan', roleType: 'designer' },
        { name: 'Mert Aksoy', roleType: 'programmer' },
        { name: 'Selin Demirtaş', roleType: 'designer' },
        { name: 'Kerem Yılmazer', roleType: 'other' },
      ],
      score: '96.00',
      criterionAverages: { originality: '97.00', gameplay: '95.50', presentation: '95.50' },
      rank: 1,
      tied: false,
      evaluationCount: 3,
    },
    {
      gameId: second.gameId,
      slug: second.slug,
      title: second.title,
      versionId: second.versionId,
      versionNumber: 1,
      teamId: fenerTeamId,
      teamName: 'Fener Stüdyo',
      members: [{ name: 'Demo Katılımcı 2', roleType: 'designer' }],
      score: '88.50',
      criterionAverages: { originality: '90.00', gameplay: '87.50', presentation: '88.00' },
      rank: 2,
      tied: false,
      evaluationCount: 3,
    },
    {
      gameId: third.gameId,
      slug: third.slug,
      title: third.title,
      versionId: third.versionId,
      versionNumber: 1,
      teamId: martiTeamId,
      teamName: 'Martı Stüdyo',
      members: [{ name: 'Demo Katılımcı 3', roleType: 'other' }],
      score: '82.00',
      criterionAverages: { originality: '84.00', gameplay: '81.00', presentation: '81.00' },
      rank: 3,
      tied: false,
      evaluationCount: 3,
    },
    {
      gameId: fourth.gameId,
      slug: fourth.slug,
      title: fourth.title,
      versionId: fourth.versionId,
      versionNumber: 1,
      teamId: null,
      teamName: 'Bağımsız Demo',
      members: [
        { name: 'Deniz Kaya', roleType: 'programmer' },
        { name: 'Ece Yalın', roleType: 'designer' },
      ],
      score: '76.00',
      criterionAverages: { originality: '78.00', gameplay: '76.00', presentation: '73.50' },
      rank: 4,
      tied: false,
      evaluationCount: 3,
    },
  ];
  const awards = [
    {
      categoryKey: 'rank-1',
      categoryLabel: 'Birincilik',
      kind: 'rank',
      gameId: first.gameId,
      gameSlug: first.slug,
      gameTitle: first.title,
      teamName: 'Atölye Kırkiki',
      reason: 'Üç saniye gecikmeli yankı kopyalarını sade bir tek odalı bulmaca ritmiyle birleştiren kurgusal demo birincisi.',
      rank: 1,
    },
    {
      categoryKey: 'rank-2',
      categoryLabel: 'İkincilik',
      kind: 'rank',
      gameId: second.gameId,
      gameSlug: second.slug,
      gameTitle: second.title,
      teamName: 'Fener Stüdyo',
      reason: 'Kurgusal demo sonucu.',
      rank: 2,
    },
    {
      categoryKey: 'peoples-choice',
      categoryLabel: 'Halkın Favorisi',
      kind: 'peoples_choice',
      gameId: third.gameId,
      gameSlug: third.slug,
      gameTitle: third.title,
      teamName: 'Martı Stüdyo',
      reason: 'Kurgusal halk oylaması sonucu.',
      rank: null,
    },
  ];
  const peoplesChoiceSummary = [
    { gameId: third.gameId, gameSlug: third.slug, gameTitle: third.title, voteCount: 18 },
    { gameId: first.gameId, gameSlug: first.slug, gameTitle: first.title, voteCount: 14 },
    { gameId: second.gameId, gameSlug: second.slug, gameTitle: second.title, voteCount: 9 },
  ];

  const existingSnapshots = await client.query(
    `SELECT id::text, snapshot_number AS "snapshotNumber", status, results, awards
     FROM event_result_snapshots
     WHERE event_id = $1::bigint
     ORDER BY snapshot_number DESC`,
    [eventId],
  );
  const activeFinalized = existingSnapshots.rows.find((row) => row.status === 'finalized');
  if (activeFinalized) {
    throw new Error(
      'Arşiv demo etkinliğinde bekleyen bir finalized sonuç kaydı var; değiştirilmedi. Önce bu kaydı sonuç ekranından yayımlayın veya iptal edin.',
    );
  }
  const publishedSnapshots = existingSnapshots.rows.filter((row) => row.status === 'published');
  let snapshotId = null;

  if (publishedSnapshots.length === 0 && existingSnapshots.rowCount === 0) {
    const result = await client.query(
      `INSERT INTO event_result_snapshots (
         event_id, snapshot_number, status, results, awards, peoples_choice_summary,
         rubric_snapshot, finalized_by, publish_at, published_by, published_at
       ) VALUES (
         $1::bigint, 1, 'published', $2::jsonb, $3::jsonb, $4::jsonb,
         $5::jsonb, $6, clock_timestamp() - interval '1 day', $6, clock_timestamp()
       ) RETURNING id::text`,
      [
        eventId,
        JSON.stringify(results),
        JSON.stringify(awards),
        JSON.stringify(peoplesChoiceSummary),
        JSON.stringify(DEMO_RUBRIC_CRITERIA),
        DEMO_ORGANIZER_ID,
      ],
    );
    snapshotId = result.rows[0].id;
  } else if (publishedSnapshots.length === 1) {
    const current = publishedSnapshots[0];
    const currentWinner = Array.isArray(current.results)
      ? current.results.find((item) => item?.rank === 1)
      : null;
    const currentFirstAward = Array.isArray(current.awards)
      ? current.awards.find((item) => item?.categoryKey === 'rank-1')
      : null;
    if (
      currentWinner?.slug === 'demo-yanki-saati' &&
      currentWinner?.teamName === 'Atölye Kırkiki' &&
      currentFirstAward?.gameSlug === 'demo-yanki-saati'
    ) {
      snapshotId = current.id;
    } else if (
      currentWinner?.slug === 'demo-yildiz-patikasi' &&
      currentFirstAward?.gameSlug === 'demo-yildiz-patikasi'
    ) {
      const nextNumber = Math.max(...existingSnapshots.rows.map((row) => row.snapshotNumber)) + 1;
      const reason = 'Eski demo arşiv birincisi (Yıldız Patikası), Yankı Saati (Atölye Kırkiki) olarak güncellendi.';
      const inserted = await client.query(
        `INSERT INTO event_result_snapshots (
           event_id, snapshot_number, status, results, awards, peoples_choice_summary,
           rubric_snapshot, finalized_by, supersedes_id, correction_reason
         ) VALUES (
           $1::bigint, $2, 'finalized', $3::jsonb, $4::jsonb, $5::jsonb,
           $6::jsonb, $7, $8::bigint, $9
         ) RETURNING id::text`,
        [
          eventId,
          nextNumber,
          JSON.stringify(results),
          JSON.stringify(awards),
          JSON.stringify(peoplesChoiceSummary),
          JSON.stringify(DEMO_RUBRIC_CRITERIA),
          DEMO_ORGANIZER_ID,
          current.id,
          reason,
        ],
      );
      snapshotId = inserted.rows[0].id;
      await client.query(
        `UPDATE event_result_snapshots SET status = 'superseded' WHERE id = $1::bigint`,
        [current.id],
      );
      await client.query(
        `UPDATE event_result_snapshots
         SET status = 'published', published_by = $2, published_at = clock_timestamp(),
             publish_at = clock_timestamp() - interval '1 day'
         WHERE id = $1::bigint`,
        [snapshotId, DEMO_ORGANIZER_ID],
      );
    } else {
      throw new Error(
        `Arşiv demo etkinliğinde beklenmeyen bir yayımlanmış sonuç bulundu (birinci: "${currentWinner?.slug ?? 'bilinmiyor'}"). Hiçbir kayıt değiştirilmedi; lütfen mevcut sonucu koruyarak yeni düzeltme kaydı oluşturun.`,
      );
    }
  } else {
    throw new Error(
      'Arşiv demo etkinliğinde birden fazla veya terminal sonuç kaydı bulundu. Hiçbir kayıt değiştirilmedi.',
    );
  }

  const awardDefs = [
    { kind: 'rank', label: 'Birincilik', rankPosition: 1 },
    { kind: 'rank', label: 'İkincilik', rankPosition: 2 },
    { kind: 'peoples_choice', label: 'Halkın Favorisi', rankPosition: null },
  ];
  for (const def of awardDefs) {
    const exists = await client.query(
      `SELECT 1 FROM event_award_definitions
       WHERE event_id = $1::bigint AND kind = $2 AND label = $3
       LIMIT 1`,
      [eventId, def.kind, def.label],
    );
    if (!exists.rowCount) {
      await client.query(
        `INSERT INTO event_award_definitions (event_id, kind, label, rank_position, created_by)
         VALUES ($1::bigint, $2, $3, $4, $5)`,
        [eventId, def.kind, def.label, def.rankPosition, DEMO_ORGANIZER_ID],
      );
    }
  }

  await client.query(
    `INSERT INTO event_sponsors (event_id, name, category, website_url, support_type, cash_amount_cents, show_on_public_page, created_by)
     SELECT $1::bigint, 'Kurgusal Işık Atölyesi', 'Teknoloji', 'https://isik-atolyesi.invalid',
            'cash', 125000, true, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM event_sponsors WHERE event_id = $1::bigint AND name = 'Kurgusal Işık Atölyesi'
     )`,
    [eventId, DEMO_ORGANIZER_ID],
  );

  await client.query(
    `INSERT INTO event_certificate_templates (event_id, title, signer_name, signer_title, updated_by)
     VALUES ($1::bigint, 'Demo Başarı ve Katılım Belgesi', 'Demo Organizasyon Ekibi', 'Kurgusal Koordinatör', $2)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, DEMO_ORGANIZER_ID],
  );

  const yearCode = String(archiveEvent.year)
    .padStart(4, '0')
    .slice(-4)
    .replaceAll('0', 'Z')
    .replaceAll('1', 'Y');
  const templateSnapshot = JSON.stringify({
    title: 'Demo Başarı ve Katılım Belgesi',
    signerName: 'Demo Organizasyon Ekibi',
    signerTitle: 'Kurgusal Koordinatör',
  });

  // Revoke any outdated valid rank-1 award certificate before issuing the updated one.
  const existingValidAward = await client.query(
    `SELECT id::text, game_title AS "gameTitle", result_snapshot_id::text AS "resultSnapshotId"
     FROM event_certificates
     WHERE event_id = $1::bigint AND user_id = $2 AND certificate_type = 'award'
       AND award_key = 'rank-1' AND status = 'valid'
     LIMIT 1`,
    [eventId, DEMO_PARTICIPANT_ID],
  );
  if (
    existingValidAward.rows[0] &&
    (existingValidAward.rows[0].gameTitle !== first.title ||
      existingValidAward.rows[0].resultSnapshotId !== snapshotId)
  ) {
    const revokeReason = 'Demo birincilik sonucu Yankı Saati olarak güncellendi.';
    await client.query(
      `UPDATE event_certificates
       SET status = 'revoked', revoked_by = $2, revoked_at = clock_timestamp(), revoke_reason = $3
       WHERE id = $1::bigint`,
      [existingValidAward.rows[0].id, DEMO_ORGANIZER_ID, revokeReason],
    );
    await client.query(
      `INSERT INTO event_certificate_history (event_id, certificate_id, action, actor_user_id, reason)
       VALUES ($1::bigint, $2::bigint, 'revoked', $3, $4)`,
      [eventId, existingValidAward.rows[0].id, DEMO_ORGANIZER_ID, revokeReason],
    );
  }

  const certificates = [
    {
      number: `GJ-D3MP-${yearCode}-YS4T-AW22`,
      userId: DEMO_PARTICIPANT_ID,
      type: 'award',
      awardKey: 'rank-1',
      resultSnapshotId: snapshotId,
      recipientName: 'Demo Katılımcı',
      awardLabel: 'Birincilik',
      gameTitle: first.title,
    },
    {
      number: `GJ-D3MP-${yearCode}-PART-2222`,
      userId: DEMO_PARTICIPANT_ID,
      type: 'participant',
      awardKey: '',
      resultSnapshotId: null,
      recipientName: 'Demo Katılımcı',
      awardLabel: '',
      gameTitle: '',
    },
    {
      number: `GJ-D3MP-${yearCode}-PART-3333`,
      userId: DEMO_PARTICIPANT_2_ID,
      type: 'participant',
      awardKey: '',
      resultSnapshotId: null,
      recipientName: 'Demo Katılımcı 2',
      awardLabel: '',
      gameTitle: '',
    },
    {
      number: `GJ-D3MP-${yearCode}-PART-4444`,
      userId: DEMO_PARTICIPANT_3_ID,
      type: 'participant',
      awardKey: '',
      resultSnapshotId: null,
      recipientName: 'Demo Katılımcı 3',
      awardLabel: '',
      gameTitle: '',
    },
  ];
  for (const cert of certificates) {
    const existing = await client.query(
      `SELECT id::text FROM event_certificates
       WHERE certificate_number = $1
          OR (event_id = $2::bigint AND user_id = $3 AND certificate_type = $4 AND award_key = $5 AND status = 'valid')
       LIMIT 1`,
      [cert.number, eventId, cert.userId, cert.type, cert.awardKey],
    );
    if (existing.rowCount) continue;
    const inserted = await client.query(
      `INSERT INTO event_certificates (
         event_id, certificate_number, user_id, certificate_type, award_key,
         result_snapshot_id, recipient_name, event_name, event_year, award_label,
         game_title, template_snapshot, issued_by
       ) VALUES (
         $1::bigint, $2, $3, $4, $5,
         $6::bigint, $7, $8, $9, $10,
         $11, $12::jsonb, $13
       ) RETURNING id::text`,
      [
        eventId,
        cert.number,
        cert.userId,
        cert.type,
        cert.awardKey,
        cert.resultSnapshotId,
        cert.recipientName,
        archiveEvent.name,
        archiveEvent.year,
        cert.awardLabel,
        cert.gameTitle,
        templateSnapshot,
        DEMO_ORGANIZER_ID,
      ],
    );
    await client.query(
      `INSERT INTO event_certificate_history (event_id, certificate_id, action, actor_user_id)
       VALUES ($1::bigint, $2::bigint, 'issued', $3)`,
      [eventId, inserted.rows[0].id, DEMO_ORGANIZER_ID],
    );
  }
}

export async function seedDemoData(client, options = {}) {
  const passwordHash = await resolveDemoPasswordHash();
  const dates = buildDemoDates(options.now);
  const createdFiles = [];
  await client.query('BEGIN');
  try {
    const archiveEventId = await upsertEvent(
      client,
      dates.archive,
      buildEventSettings({
        eventDate: dates.archive.date,
        registrationOpen: dates.archive.registrationOpen,
        registrationClose: dates.archive.registrationClose,
        isArchived: true,
      }),
      { theme: 'Gece ve Işık', rules: 'Tamamlanmış demo etkinliği kurgusal kuralları.' },
    );
    const activeEventId = await upsertEvent(
      client,
      dates.active,
      buildEventSettings({
        eventDate: dates.active.date,
        registrationOpen: dates.active.registrationOpen,
        registrationClose: dates.active.registrationClose,
      }),
      { theme: 'Gece ve Işık', rules: 'Süren demo yarışması kurgusal kuralları.' },
    );
    const applicationEventId = await upsertEvent(
      client,
      dates.application,
      buildEventSettings({
        eventDate: dates.application.date,
        registrationOpen: dates.application.registrationOpen,
        registrationClose: dates.application.registrationClose,
      }),
      { theme: 'Yeni Başlangıçlar', rules: 'Başvurusu açık demo etkinliği kurgusal kuralları.' },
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
    }

    await seedApplicationOpenEvent(client, applicationEventId, createdFiles);
    await seedActiveJamEvent(client, activeEventId, dates.active, createdFiles);

    const { teamIds: archiveTeamIds } = await ensureTeamsAndMemberships(
      client,
      archiveEventId,
      DEMO_ARCHIVE_TEAMS,
      DEMO_ARCHIVE_MEMBERSHIPS,
    );
    for (const game of demoManifest()) {
      await seedDemoGameWithVersion(client, {
        eventId: archiveEventId,
        game,
        teamId: null,
        isDemo: true,
        submittedBy: DEMO_AUTHOR_ID,
        pin: false,
        publish: true,
        createdFiles,
      });
    }
    await seedArchivedOutcome(client, archiveEventId, dates.archive, archiveTeamIds);

    await client.query('COMMIT');
    return {
      eventSlug: dates.archive.slug,
      gamesCount: 5,
      teamsCount: DEMO_ARCHIVE_TEAMS.length,
      accountsCount: DEMO_ACCOUNTS.length,
      applicationsCount: DEMO_APPLICANT_FIXTURES.length,
      lifecycleEventsCount: 2,
      passwordConfigured: Boolean(passwordHash),
      lockedWithoutPasswordCount,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    for (const filePath of createdFiles) {
      await unlink(filePath).catch(() => undefined);
    }
    throw error;
  }
}

export async function removeDemoData(client) {
  let filePaths = [];
  await client.query('BEGIN');
  try {
    await client.query("UPDATE events SET status = 'draft' WHERE slug = ANY($1::text[])", [DEMO_EVENT_SLUGS]);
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

    const eventRow = await client.query('SELECT id::text FROM events WHERE slug = $1', [DEMO_EVENT_SLUGS[0]]);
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
          [eventId, DEMO_EVENT_SLUGS[0]],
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
           (SELECT count(*) FROM event_game_publication_history WHERE actor_user_id = $1) +
           (SELECT count(*) FROM event_applications WHERE applicant_user_id = $1)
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
        `Demo verisi hazır: etkinlik=${result.eventSlug}, oyun=${result.gamesCount}, takım=${result.teamsCount}, hesap=${result.accountsCount}, başvuru=${result.applicationsCount}.`,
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
