import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { SiteHeader } from '@/app/components/site-header';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { listMyCertificatesForEvent } from '@/lib/certificates/certificate-service';
import { CERTIFICATE_TYPE_LABELS } from '@/lib/certificates/certificate-types';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function EventCertificatesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (!principal) {
    redirect(`/organizer/sign-in?mode=applicant&event=${encodeURIComponent(slug)}&section=certificates`);
  }
  const event = await findVisibleEventBySlugForPrincipal(slug, principal);
  if (!event) notFound();

  const data = await listMyCertificatesForEvent(principal, event.slug);

  return (
    <>
      <SiteHeader />
      <EventSectionNav slug={event.slug} eventId={event.id} eventStatus={event.status as 'draft' | 'published' | 'archived'} principal={principal} current="certificates" />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>{event.name}</p>
            <h1 className={styles.title}>Belgelerim</h1>
            <p className={styles.lead}>
              Bu etkinlikte adınıza düzenlenen sertifikaları PDF olarak indirebilir ve doğrulama bağlantısını paylaşabilirsiniz.
            </p>
          </div>
        </div>

        <section className={styles.panel}>
          {data.certificates.length === 0 ? (
            <p className={styles.muted}>Henüz adınıza düzenlenmiş bir belge bulunmuyor.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Numara</th>
                    <th>Tür</th>
                    <th>Durum</th>
                    <th>Tarih</th>
                    <th>İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {data.certificates.map((cert) => (
                    <tr key={cert.certificateNumber}>
                      <td className={styles.mono}>{cert.certificateNumber}</td>
                      <td>
                        {CERTIFICATE_TYPE_LABELS[cert.certificateType] ?? 'Belge'}
                        {cert.awardLabel ? ` · ${cert.awardLabel}` : ''}
                      </td>
                      <td>
                        <span className={`${styles.badge} ${cert.status === 'valid' ? styles.badgeOk : styles.badgeDanger}`}>
                          {cert.status === 'valid' ? 'Geçerli' : 'İptal edildi'}
                        </span>
                      </td>
                      <td>{new Date(cert.issuedAt).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' })}</td>
                      <td>
                        <div className={styles.actions} style={{ marginTop: 0 }}>
                          <a className={styles.btnPrimary} href={`/api/certificates/${cert.certificateNumber}/pdf`}>
                            PDF indir
                          </a>
                          <a className={styles.btnSecondary} href={`/certificates/${cert.certificateNumber}`}>
                            Doğrulama sayfası
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
