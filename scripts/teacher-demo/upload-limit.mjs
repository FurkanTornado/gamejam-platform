import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const SMALL_JSON_BYTES = 64 * 1024;
const DEFAULT_LIMIT_MB = 1024;

export function readStorageLimitBytes(raw) {
  const text = raw?.trim();
  const megabytes = text ? Number(text) : DEFAULT_LIMIT_MB;
  if (!Number.isInteger(megabytes) || megabytes < 1) throw new Error('DEMO_TEACHER_STORAGE_LIMIT_MB pozitif bir tam sayı olmalıdır.');
  return megabytes * 1024 * 1024;
}

// Yükleme sürerken silinen veya taşınan dosyalar yok sayılır.
export async function directoryBytes(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  let total = 0;
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(target);
    else if (entry.isFile()) total += (await stat(target).catch(() => null))?.size ?? 0;
  }
  return total;
}

// Dosya taşıyabilecek isteğin boyutu; küçük JSON istekleri sayılmaz ki alan dolunca site kullanılabilsin.
export function uploadBytes(method, headers, maxRequestBytes) {
  if (!['POST', 'PUT', 'PATCH'].includes(method ?? '')) return 0;
  if (headers['transfer-encoding']) return maxRequestBytes;
  const length = Number(headers['content-length'] ?? 0);
  if (!Number.isSafeInteger(length) || length < 0) return maxRequestBytes;
  const isJson = /^application\/json\b/i.test(headers['content-type'] ?? '');
  return isJson && length <= SMALL_JSON_BYTES ? 0 : length;
}

// Aynı anda gelen yüklemeler birlikte sınırı aşamasın diye her biri bitene kadar yerini ayırır.
export function createUploadLimit({ directories, limitBytes, maxRequestBytes }) {
  let reserved = 0;
  return async function accept(request, response) {
    const bytes = uploadBytes(request.method, request.headers, maxRequestBytes);
    if (bytes === 0) return true;
    reserved += bytes;
    response.once('close', () => { reserved -= bytes; });
    let used = 0;
    for (const directory of directories) used += await directoryBytes(directory);
    return used + reserved <= limitBytes;
  };
}
