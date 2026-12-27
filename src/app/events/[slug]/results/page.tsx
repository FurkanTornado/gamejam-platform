import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/app/components/site-header';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { getPublicResultsForEvent } from '@/lib/jury/jury-service';
import { AWARD_KIND_LABELS, formatScoreTr } from '@/lib/jury/jury-types';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function EventResultsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  const event = await findVisibleEventBySlugForPrincipal(slug, principal);
  if (!event) notFound();
  const data = await getPublicResultsForEvent(slug, principal);
  if (!data) notFound();

  return (
    <>
      <SiteHeader />
      <EventSectionNav slug={event.slug} eventId={event.id} eventStatus={event.status as 'draft' | 'published' | 'archived'} principal={principal} current="results" />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>{data.event.name}</p>
            <h1 className={styles.title}>Sonuçlar ve Ödüller</h1>
          </div>
        </div>

        {!data.published ? (
          <section className={styles.panel}>
            <h2 className={styles.panelTitle}>Sonuçlar henüz yayımlanmadı</h2>
            <p className={styles.muted}>
              Organizatör sonuçları yayımladığında sıralama, ödüller ve takım geri bildirimleri bu sayfada görünecektir.
            </p>
            <div className={styles.actions}>
              <Link className={styles.btnSecondary} href={`/events/${data.event.slug}`}>
                Etkinliğe dön
              </Link>
            </div>
          </section>
        ) : (
          <>
            {data.snapshot.isCorrection && (
              <p className={styles.notice}>
                Bu sayfa gerekçeli bir düzeltme kaydını göstermektedir: {data.snapshot.correctionReason}
              </p>
            )}

            {data.snapshot.awards.length > 0 && (
              <section className={styles.panel}>
                <h2 className={styles.panelTitle}>Ödüller</h2>
                <div className={styles.awardGrid}>
                  {data.snapshot.awards.map((award, idx) => (
                    <article key={`${award.categoryKey}-${award.gameSlug}-${idx}`} className={styles.awardCard}>
                      <p className={styles.eyebrow}>{AWARD_KIND_LABELS[award.kind] ?? 'Ödül'}</p>
                      <h3 className={styles.panelTitle}>{award.categoryLabel}</h3>
                      <p>
                        <Link href={`/games/${award.gameSlug}`}>
                          <strong>{award.gameTitle}</strong>
                        </Link>
                      </p>
                      <p className={styles.muted}>{award.teamName}</p>
                      {award.reason && <p className={styles.muted}>{award.reason}</p>}
                    </article>
                  ))}
                </div>
              </section>
            )}

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Genel sıralama</h2>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Sıra</th>
                      <th>Oyun</th>
                      <th>Takım</th>
                      <th>Puan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.snapshot.results.map((row) => (
                      <tr key={row.slug}>
                        <td>
                          {row.rank}
                          {row.tied ? ' (eşit)' : ''}
                        </td>
                        <td>
                          <Link href={`/games/${row.slug}`}>
                            <strong>{row.title}</strong>
                          </Link>
                        </td>
                        <td>{row.teamName}</td>
                        <td><strong>{formatScoreTr(row.score)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {data.snapshot.peoplesChoiceSummary.length > 0 && (
              <section className={styles.panel}>
                <h2 className={styles.panelTitle}>Halk oylaması özeti</h2>
                <p className={styles.muted}>
                  Yalnız toplam geçerli oy sayıları gösterilir; seçmen bilgileri gizlidir.
                </p>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Oyun</th>
                        <th>Geçerli oy</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.snapshot.peoplesChoiceSummary.map((row) => (
                        <tr key={row.gameSlug}>
                          <td>
                            <Link href={`/games/${row.gameSlug}`}>{row.gameTitle}</Link>
                          </td>
                          <td><strong>{row.voteCount}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {data.teamFeedback.length > 0 && (
              <section className={styles.panel}>
                <h2 className={styles.panelTitle}>Takımınıza jüri geri bildirimleri</h2>
                <div className={styles.cardList}>
                  {data.teamFeedback.map((item, idx) => (
                    <div key={idx} className={styles.card}>
                      <p className={styles.eyebrow}>{item.gameTitle}</p>
                      <p className={styles.muted}>{item.feedback}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {data.history.length > 1 && (
              <section className={styles.panel}>
                <h2 className={styles.panelTitle}>Yayın geçmişi</h2>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Kayıt</th>
                        <th>Tarih</th>
                        <th>Düzeltme gerekçesi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.history.map((h) => (
                        <tr key={h.snapshotNumber}>
                          <td>#{h.snapshotNumber}</td>
                          <td>{new Date(h.publishedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</td>
                          <td>{h.correctionReason || 'İlk yayın'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
