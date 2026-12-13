import type { DocumentKind } from '@/lib/applications/types';

export type ScanVerdict = 'clean' | 'rejected' | 'error';

export type DocumentScanRequest = {
  documentId: string;
  safeStorageName: string;
  documentKind: DocumentKind;
  byteSize: number;
  sha256: string;
  content: Buffer;
};

export type DocumentScanResult = {
  verdict: ScanVerdict;
  adapterName: string;
  detail: string;
  scannedAt: string;
};

export interface DocumentScannerAdapter {
  readonly name: string;
  readonly isProductionCapable: boolean;
  scan(request: DocumentScanRequest): Promise<DocumentScanResult>;
}

const SYNTHETIC_REJECT_MARKER = 'SYNTHETIC-SCAN-REJECT';
const SYNTHETIC_ERROR_MARKER = 'SYNTHETIC-SCAN-ERROR';

/**
 * Returns true ONLY in non-production environments when the development synthetic
 * scanner adapter is explicitly selected. Never active in production.
 */
export function isSyntheticScannerActiveInCurrentRuntime(): boolean {
  const nodeEnv = process.env.NODE_ENV;
  const appEnv = process.env.APP_ENV;
  if (nodeEnv === 'production' || appEnv === 'production') {
    return false;
  }
  return process.env.DOCUMENT_SCANNER_ADAPTER === 'synthetic_dev';
}

export class UnconfiguredFailClosedScannerAdapter implements DocumentScannerAdapter {
  readonly name = 'unconfigured_fail_closed';
  readonly isProductionCapable = false;

  async scan(): Promise<DocumentScanResult> {
    const inProduction = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
    return {
      verdict: 'error',
      adapterName: this.name,
      detail: inProduction
        ? 'Üretim ortamında sentetik tarama devre dışıdır; onaylı gerçek tarama adaptörü bekleniyor (fail-closed).'
        : 'Onaylı bir belge tarama adaptörü etkinleştirilmedi; erişim güvenlik gereği kapalı (fail-closed).',
      scannedAt: new Date().toISOString(),
    };
  }
}

/**
 * Swappable development-only synthetic scanner test double.
 * Uses only benign text markers inside synthetic PDF documents; no ClamAV,
 * no signature downloads, no real malware, and strictly blocked in production.
 */
export class DevelopmentSyntheticScannerAdapter implements DocumentScannerAdapter {
  readonly name = 'synthetic_dev';
  readonly isProductionCapable = false;

  async scan(request: DocumentScanRequest): Promise<DocumentScanResult> {
    const scannedAt = new Date().toISOString();

    if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
      return {
        verdict: 'error',
        adapterName: 'production_guard_blocked',
        detail: 'Sentetik tarama adaptörü üretim ortamında çalıştırılamaz; erişim kapalı (fail-closed).',
        scannedAt,
      };
    }

    const asciiContent = request.content.toString('latin1');

    if (asciiContent.includes(SYNTHETIC_ERROR_MARKER)) {
      return {
        verdict: 'error',
        adapterName: this.name,
        detail: 'Sentetik geliştirme tarayıcısı tarama hatası durumu üretti; belge karantinada kapalı.',
        scannedAt,
      };
    }

    if (asciiContent.includes(SYNTHETIC_REJECT_MARKER)) {
      return {
        verdict: 'rejected',
        adapterName: this.name,
        detail: 'Sentetik geliştirme tarayıcısı belgeyi reddetti; belge karantinada kapalı.',
        scannedAt,
      };
    }

    return {
      verdict: 'clean',
      adapterName: this.name,
      detail:
        'Sentetik geliştirme tarayıcısı temiz sonucu üretti (gerçek antivirüs değildir; AC-19 açık kapısı sürer).',
      scannedAt,
    };
  }
}

export function resolveDocumentScannerAdapter(): DocumentScannerAdapter {
  if (isSyntheticScannerActiveInCurrentRuntime()) {
    return new DevelopmentSyntheticScannerAdapter();
  }
  return new UnconfiguredFailClosedScannerAdapter();
}
