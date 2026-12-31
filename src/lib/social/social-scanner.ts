import { createReadStream } from 'node:fs';
import { resolveSyntheticScanAdapter } from '@/lib/demo/synthetic-scan-policy.mjs';

export type SocialScanResult = {
  verdict: 'clean' | 'rejected' | 'error';
  adapter: string;
  detail: string;
};

const REJECT_MARKER = 'SYNTHETIC-SOCIAL-SCAN-REJECT';
const ERROR_MARKER = 'SYNTHETIC-SOCIAL-SCAN-ERROR';

export function syntheticSocialScannerIsActive(): boolean {
  return resolveSyntheticScanAdapter(process.env.SOCIAL_SCANNER_ADAPTER) !== null;
}

/**
 * Fail-closed social media scanner adapter.
 * Mirrors ADR-003/ADR-004: real scanning is an open gate; the synthetic adapter
 * works only in non-production environments when explicitly selected.
 */
export async function scanSocialFile(filePath: string): Promise<SocialScanResult> {
  const adapter = resolveSyntheticScanAdapter(process.env.SOCIAL_SCANNER_ADAPTER);
  if (!adapter) {
    return {
      verdict: 'error',
      adapter: 'unconfigured_fail_closed',
      detail: 'Onaylı gerçek görsel tarayıcısı etkin değil; dosya kapalı (fail-closed).',
    };
  }

  let tail = Buffer.alloc(0);
  let foundReject = false;
  let foundError = false;
  for await (const chunk of createReadStream(filePath, { highWaterMark: 64 * 1024 })) {
    const bytes = Buffer.concat([tail, Buffer.from(chunk)]);
    if (bytes.includes(REJECT_MARKER)) foundReject = true;
    if (bytes.includes(ERROR_MARKER)) foundError = true;
    tail = bytes.subarray(Math.max(0, bytes.length - 48));
  }

  if (foundError) {
    return {
      verdict: 'error',
      adapter,
      detail: 'Sentetik tarayıcı hata sonucu verdi; dosya kapalı kaldı.',
    };
  }
  if (foundReject) {
    return {
      verdict: 'rejected',
      adapter,
      detail: 'Sentetik tarayıcı dosyayı reddetti.',
    };
  }
  return {
    verdict: 'clean',
    adapter,
    detail: 'Sentetik tarama temiz sonucu verdi; gerçek antivirüs değildir.',
  };
}
