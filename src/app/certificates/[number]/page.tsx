import Link from 'next/link';
import { headers } from 'next/headers';
import { SiteHeader } from '@/app/components/site-header';
import { verifyCertificatePublic } from '@/lib/certificates/certificate-service';
import { CERTIFICATE_STATUS_LABELS } from '@/lib/certificates/certificate-types';
import { RateLimitedError } from '@/lib/voting/rate-limit';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const { number } = await params;
  let result: Awaited<ReturnType<typeof verifyCertificatePublic>> | null = null;
  let rateLimited = false;

  try {
    result = await verifyCertificatePublic(number, await headers());
  } catch (error) {
    if (error instanceof RateLimitedError) {
      rateLimited = true;
    } else {
      throw error;
    }
  }

  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.certCard}>
          <p className={styles.eyebrow}>Belge Doğrulama</p>
          {rateLimited ? (
            <>
              <h1 className={styles.title}>Çok fazla deneme</h1>
              <p className={styles.muted}>Lütfen bir süre sonra tekrar deneyin.</p>
            </>
          ) : !result || result.status === 'not_found' ? (
            <>
              <h1 className={styles.title}>Belge bulunamadı</h1>
              <p className={styles.muted}>
                Girilen doğrulama numarasıyla eşleşen bir kayıt bulunamadı. Numarayı kontrol edip tekrar deneyin.
              </p>
            </>
          ) : (
            <>
              <span className={`${styles.badge} ${result.status === 'valid' ? styles.badgeOk : styles.badgeDanger}`}>
                {CERTIFICATE_STATUS_LABELS[result.status] ?? 'Bilinmiyor'}
              </span>
              <h1 className={styles.title} style={{ marginTop: 14 }}>
                {result.status === 'valid' ? 'Geçerli belge' : 'Geçersiz (iptal edilmiş) belge'}
              </h1>
              <p className={styles.certNumber}>{result.certificateNumber}</p>
              <hr className={styles.divider} />
              <div className={styles.grid}>
                <div>
                  <p className={styles.muted} style={{ margin: 0 }}>Ad Soyad</p>
                  <strong>{result.recipientName}</strong>
                </div>
                <div>
                  <p className={styles.muted} style={{ margin: 0 }}>Etkinlik</p>
                  <strong>{result.eventName} · {result.eventYear}</strong>
                </div>
                <div>
                  <p className={styles.muted} style={{ margin: 0 }}>Belge Türü</p>
                  <strong>
                    {result.typeLabel}
                    {result.awardLabel ? ` · ${result.awardLabel}` : ''}
                  </strong>
                </div>
                <div>
                  <p className={styles.muted} style={{ margin: 0 }}>Düzenlenme Tarihi</p>
                  <strong>
                    {new Date(result.issuedAt).toLocaleDateString('tr-TR', {
                      timeZone: 'Europe/Istanbul',
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </strong>
                </div>
              </div>
              {result.gameTitle && (
                <p className={styles.muted} style={{ marginTop: 12 }}>
                  Oyun: <strong>{result.gameTitle}</strong>
                </p>
              )}
            </>
          )}
          <div className={styles.actions} style={{ justifyContent: 'center', marginTop: 24 }}>
            <Link className={styles.btnSecondary} href="/">
              Ana sayfaya dön
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}
