import { Suspense } from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  getOwnApplicationForEvent,
  getPublicEventApplicationConfig,
} from '@/lib/applications/application-service';
import { istanbulDay } from '@/lib/applications/istanbul-day.mjs';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { EventApplicationPortal } from '@/app/components/event-application-portal';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SignOutButton } from '@/app/components/sign-out-button';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import { ApplyLoading } from '@/app/events/[slug]/apply/apply-loading';
import styles from '@/app/components/applicant.module.css';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ verifyToken?: string }>;
};

export default function EventApplyPage(props: PageProps) {
  return (
    <>
      <SiteHeader />
      <Suspense fallback={<ApplyLoading />}>
        <ApplyContent {...props} />
      </Suspense>
    </>
  );
}

async function ApplyContent({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const resolvedSearch = await searchParams;

  const event = await getVisitorEventBySlug(slug);
  if (!event || event.status !== 'published') {
    notFound();
  }

  let publicConfig;
  try {
    publicConfig = await getPublicEventApplicationConfig(slug);
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') {
      notFound();
    }
    throw error;
  }

  const principal = await getAuthenticatedPrincipal(await headers());
  const themeVars = buildEventThemeVars(event.theme);
  const todayTr = istanbulDay(new Date());

  const notStartedYet = Boolean(
    event.registrationOpenDate && todayTr < event.registrationOpenDate,
  );
  const alreadyClosed = Boolean(
    event.registrationCloseDate && todayTr > event.registrationCloseDate,
  );

  const windowBadge = publicConfig.registrationOpen
    ? { label: 'Başvurular açık', tone: 'success' as const }
    : notStartedYet
      ? { label: 'Henüz başlamadı', tone: 'pending' as const }
      : { label: 'Başvuru süresi doldu', tone: 'neutral' as const };

  const registrationClosedReason = notStartedYet && event.registrationOpenDate
    ? `Başvurular ${formatEventDateTr(event.registrationOpenDate)} tarihinde (Türkiye saati) açılacaktır.`
    : alreadyClosed && event.registrationCloseDate
      ? `Son başvuru günü (${formatEventDateTr(event.registrationCloseDate)}, Türkiye saati) geçmiştir.`
      : undefined;

  return (
    <>
      <main
        id="icerik"
        tabIndex={-1}
        className={styles.scope}
        style={themeVars}
        data-event-slug={event.slug}
      >
        {event.theme.backgroundPath && (
          <div className={styles.bgLayer} aria-hidden="true">
            <img src={event.theme.backgroundPath} alt="" className={styles.bgImage} />
            <div className={styles.bgScrim} />
          </div>
        )}

        <div className={`container ${styles.wrap}`}>
          <div className={styles.topbar}>
            <div className={styles.topbarLinks}>
              <Link className={styles.backLink} href={`/events/${event.slug}`}>
                <span aria-hidden="true">←</span> Etkinlik detayı
              </Link>
              <EventSectionNav
                slug={event.slug}
                eventId={event.id}
                principal={principal}
                current="apply"
              />
            </div>
            {principal && <SignOutButton mode="applicant" eventSlug={event.slug} />}
          </div>

          <header className={styles.masthead}>
            <div className={styles.mastheadTop}>
              <p className={styles.eyebrow}>Başvuru · {event.year}</p>
              <span className={`${styles.badge} ${styles[`badge_${windowBadge.tone}`]}`}>
                {windowBadge.label}
              </span>
            </div>
            <h1 className={styles.title}>{event.name}</h1>
            <p className={styles.lead}>
              Başvurunuzu buradan oluşturabilir, belgelerinizi yükleyip durumunuzu takip
              edebilirsiniz. E-posta doğrulaması ve öğrenci belgesi kontrolü ayrı adımlardır.
              Bu sürümde dış e-posta gönderilmez; bildirimler uygulama içinde görünür.
            </p>

            <dl className={styles.metaGrid}>
              <div className={styles.metaItem}>
                <dt className={styles.metaLabel}>Etkinlik tarihi</dt>
                <dd className={styles.metaValue}>{formatEventDateTr(event.eventDate)}</dd>
              </div>
              <div className={styles.metaItem}>
                <dt className={styles.metaLabel}>Son başvuru günü</dt>
                <dd className={styles.metaValue}>
                  {event.registrationCloseDate
                    ? `${formatEventDateTr(event.registrationCloseDate)} (Türkiye saati)`
                    : 'Tarih belirtilmedi'}
                </dd>
              </div>
              {event.registrationOpenDate && (
                <div className={styles.metaItem}>
                  <dt className={styles.metaLabel}>Başvuru başlangıcı</dt>
                  <dd className={styles.metaValue}>
                    {formatEventDateTr(event.registrationOpenDate)} (Türkiye saati)
                  </dd>
                </div>
              )}
              {event.location && (
                <div className={styles.metaItem}>
                  <dt className={styles.metaLabel}>Yer</dt>
                  <dd className={styles.metaValue}>{event.location}</dd>
                </div>
              )}
            </dl>
          </header>

          {!principal ? (
            <section className={styles.signInCard} aria-labelledby="giris-baslik">
              <h2 id="giris-baslik" className={styles.cardTitle}>
                Başvuru için oturum açın
              </h2>
              <p className={styles.cardSubtitle}>
                Başvuru yapmak, belgelerinizi yüklemek ve durumunuzu görmek için hesabınızla
                giriş yapın.
              </p>
              <OrganizerSignInForm mode="applicant" eventSlug={event.slug} section="apply" />
              <p className={styles.signInHints}>
                Başvuru sırasında üniversite e-posta adresiniz (@ogr.balikesir.edu.tr veya
                @baun.edu.tr), transkript PDF ve e-Devlet öğrenci belgesi PDF dosyalarınız
                istenecektir.
              </p>
            </section>
          ) : (
            <EventApplicationPortal
              eventSlug={event.slug}
              eventName={event.name}
              categories={event.settings.categories.map((entry) => entry.name)}
              config={publicConfig.config}
              initialDetail={await getOwnApplicationForEvent(principal, slug)}
              registrationOpen={publicConfig.registrationOpen}
              registrationClosedReason={registrationClosedReason}
              initialVerifyToken={resolvedSearch.verifyToken ?? ''}
            />
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
