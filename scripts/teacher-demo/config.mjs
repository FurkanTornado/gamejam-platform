import path from 'node:path';
import { isPasswordHashValid } from './password.mjs';
import { isGeneratedDatabaseName } from './config-policy.mjs';
import { readStorageLimitBytes } from './upload-limit.mjs';

function booleanSetting(name, fallback = false) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} yalnız true veya false olabilir.`);
}

function readPublicOrigin() {
  let url;
  try { url = new URL(process.env.BETTER_AUTH_URL?.trim() || ''); } catch {
    throw new Error('BETTER_AUTH_URL hoca sitesinin tam adresi olmalıdır.');
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('Hoca sitesi yerel deneme dışında HTTPS adresi kullanmalıdır.');
  return url.origin;
}

export function readTeacherConfig() {
  const teacher = booleanSetting('DEMO_TEACHER_MODE');
  const readOnly = booleanSetting('DEMO_READ_ONLY');
  if (teacher && readOnly) throw new Error('DEMO_TEACHER_MODE ve DEMO_READ_ONLY aynı anda açılamaz.');
  if (!teacher) throw new Error('Bu komut yalnız DEMO_TEACHER_MODE=true iken çalışır.');
  const passwordHash = process.env.DEMO_TEACHER_PASSWORD_HASH?.trim() ?? '';
  if (!isPasswordHashValid(passwordHash)) throw new Error('DEMO_TEACHER_PASSWORD_HASH geçerli bir scrypt özeti olmalıdır.');
  const port = Number(process.env.DEMO_TEACHER_PORT || 3100);
  const upstreamPort = Number(process.env.DEMO_TEACHER_UPSTREAM_PORT || 3101);
  if (![port, upstreamPort].every((value) => Number.isInteger(value) && value > 0 && value < 65536) || port === upstreamPort) {
    throw new Error('Hoca kapısı ve Next.js portları geçerli ve farklı portlar olmalıdır.');
  }
  const storageRoot = path.resolve(process.env.DEMO_TEACHER_STORAGE_ROOT || '');
  if (!process.env.DEMO_TEACHER_STORAGE_ROOT?.trim()) throw new Error('DEMO_TEACHER_STORAGE_ROOT gereklidir.');
  const storage = {
    documents: path.resolve(process.env.PRIVATE_DOCUMENT_STORAGE_DIR || ''),
    games: path.resolve(process.env.GAME_STORAGE_DIR || ''),
    social: path.resolve(process.env.SOCIAL_STORAGE_DIR || ''),
  };
  const configuredKeys = {
    documents: 'PRIVATE_DOCUMENT_STORAGE_DIR',
    games: 'GAME_STORAGE_DIR',
    social: 'SOCIAL_STORAGE_DIR',
  };
  for (const [key, folder] of Object.entries(storage)) {
    if (!process.env[configuredKeys[key]]?.trim()) {
      throw new Error('DEMO_TEACHER_MODE için üç PRIVATE_DOCUMENT_STORAGE_DIR, GAME_STORAGE_DIR ve SOCIAL_STORAGE_DIR ayarı gereklidir.');
    }
    if (path.dirname(folder) !== storageRoot || path.basename(folder) !== key) {
      throw new Error(`Hoca demosunun ${key} klasörü DEMO_TEACHER_STORAGE_ROOT/${key} olmalıdır.`);
    }
  }
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) throw new Error('DATABASE_URL gereklidir.');
  let database;
  try {
    database = new URL(dbUrl);
  } catch {
    throw new Error('DATABASE_URL geçerli bir PostgreSQL URL olmalıdır.');
  }
  if (!['postgres:', 'postgresql:'].includes(database.protocol)) throw new Error('DATABASE_URL PostgreSQL bağlantısı olmalıdır.');
  const databaseName = decodeURIComponent(database.pathname.slice(1));
  if (!/^gamejam_teacher_[a-z0-9_]+$/.test(databaseName) || isGeneratedDatabaseName(databaseName)) {
    throw new Error('DATABASE_URL veritabanı adı gamejam_teacher_ ile başlamalıdır.');
  }
  const statePath = path.resolve(process.env.DEMO_TEACHER_STATE_PATH || path.join(storageRoot, 'teacher-state.json'));
  if (path.dirname(statePath) !== storageRoot) throw new Error('DEMO_TEACHER_STATE_PATH doğrudan DEMO_TEACHER_STORAGE_ROOT içinde olmalıdır.');
  const clientIpHeader = process.env.DEMO_CLIENT_IP_HEADER?.trim().toLowerCase() || null;
  if (clientIpHeader && (clientIpHeader.startsWith('x-forwarded-') || clientIpHeader === 'x-real-ip' || clientIpHeader === 'forwarded')) {
    throw new Error('DEMO_CLIENT_IP_HEADER güvenilir, doğrulanmış özel bir başlık olmalı; forwarded başlıkları kullanılamaz.');
  }
  return {
    passwordHash,
    port,
    upstreamPort,
    // Next.js alt süreci her zaman yalnız bu bilgisayarın içinden erişilir.
    host: '127.0.0.1',
    listenHost: process.env.DEMO_TEACHER_HOST?.trim() || '127.0.0.1',
    publicOrigin: readPublicOrigin(),
    storageRoot,
    storage,
    storageLimitBytes: readStorageLimitBytes(process.env.DEMO_TEACHER_STORAGE_LIMIT_MB),
    databaseUrl: dbUrl,
    databaseName,
    statePath,
    clientIpHeader,
    accountPassword: process.env.DEMO_ACCOUNT_PASSWORD?.trim() || '',
    projectRoot: process.cwd(),
  };
}

export function validateModeFlags() {
  const teacher = booleanSetting('DEMO_TEACHER_MODE');
  const readOnly = booleanSetting('DEMO_READ_ONLY');
  if (teacher && readOnly) throw new Error('DEMO_TEACHER_MODE ve DEMO_READ_ONLY aynı anda açılamaz.');
  return { teacher, readOnly };
}

export function generatedName(kind, id) {
  if (!['stage', 'old', 'rollback'].includes(kind) || !/^[a-f0-9]{20}$/.test(id)) {
    throw new Error('Geçersiz hoca demo kaynak adı.');
  }
  return `gamejam_teacher_${kind}_${id}`;
}

