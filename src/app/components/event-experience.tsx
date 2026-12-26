import Link from 'next/link';
import type { PublicSponsorRecord } from '@/lib/budget/budget-types';
import type { GameJamEvent } from '@/lib/events/event';
import { EventArtwork } from '@/app/components/event-artwork';
import { EventCountdown } from '@/app/components/event-countdown';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { RevealOnScroll } from '@/app/components/reveal-on-scroll';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import styles from '@/app/components/event-experience.module.css';

type Props = {
  event: GameJamEvent;
  preview?: boolean;
  publicSponsors?: PublicSponsorRecord[];
};

function formatMaybeDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatEventDateTr(value);
  }
  return value;
}

export function EventExperience({ event, preview = false, publicSponsors = [] }: Props) {
  const archived = event.status === 'archived';
  const themeVars = buildEventThemeVars(event.theme);
  const dateLabel = formatEventDateTr(event.eventDate);
  const statusLabel =
    event.status === 'draft' ? 'TASLAK ÖN İZLEME' : archived ? 'ARŞİV' : 'YAYINDA';
  const backHref = preview ? `/organizer/events/${event.slug}` : archived ? '/archive' : '/';
  const backLabel = preview
    ? 'Yönetim ayarlarına dön'
    : archived
      ? 'Arşive dön'
      : 'Etkinliklere dön';

  const hasCountdown = !archived && event.settings.visibility.showCountdown;
  const hasRegistrationWindow = Boolean(
    event.registrationOpenDate || event.registrationCloseDate,
  );
  const hasSideInfo = hasCountdown || hasRegistrationWindow || Boolean(event.contactEmail);

  const hasStages = event.settings.stages.length > 0;
  const hasCategories = event.settings.categories.length > 0;
  const hasCalendar = event.settings.calendar.length > 0;
  const hasOrganizers =
    event.settings.visibility.showOrganizers && event.settings.organizers.length > 0;
  const hasInstructors =
    event.settings.visibility.showInstructors && event.settings.instructors.length > 0;
  const hasSponsors =
    (event.settings.visibility.showSponsors && event.settings.sponsors.length > 0) ||
    publicSponsors.length > 0;
  const hasFaqs = event.settings.faqs.length > 0;
  const hasSections =
    Boolean(event.rules) ||
    hasStages ||
    hasCategories ||
    hasCalendar ||
    hasOrganizers ||
    hasInstructors ||
    hasSponsors ||
    hasFaqs;

  return (
    <>
      <SiteHeader />
      <main
        id="icerik"
        tabIndex={-1}
        className={styles.scope}
        style={themeVars}
        data-event-slug={event.slug}
        data-layout={event.theme.homeLayout}
      >
        {event.theme.backgroundPath && (
          <div className={styles.bgLayer} aria-hidden="true">
            <img src={event.theme.backgroundPath} alt="" className={styles.bgImage} />
            <div className={styles.bgScrim} />
          </div>
        )}

        <div className={`container ${styles.contentWrap}`}>
          {preview && (
            <p className={styles.previewBanner} role="status">
              Yayın ön izlemesi · Bu görünüm yalnızca etkinlik organizatörlerine açıktır.
            </p>
          )}

          <div className={styles.topbar}>
            <Link className={styles.backLink} href={backHref}>
              <span aria-hidden="true">←</span> {backLabel}
            </Link>
          </div>

          <article className={styles.masthead}>
            <div className={styles.media}>
              <EventArtwork
                slug={event.slug}
                year={event.year}
                coverPath={event.theme.coverPath}
                archived={archived}
                priority
              />
              <span className={`${styles.statusTag} ${styles.mediaBadge}`}>
                {statusLabel}
              </span>
            </div>

            <div className={`${styles.body}${hasSideInfo ? '' : ` ${styles.bodySingle}`}`}>
              <div>
                <p className={styles.yearLine}>Game Jam · {event.year}</p>
                <div className={styles.titleRow}>
                  {event.theme.logoPath && (
                    <img className={styles.eventLogo} src={event.theme.logoPath} alt="" />
                  )}
                  <h1 className={styles.title}>{event.name}</h1>
                </div>

                <p className={styles.metaRow}>
                  <span>{dateLabel}</span>
                  {event.location && (
                    <span><span className={styles.metaSep} aria-hidden="true">· </span>{event.location}</span>
                  )}
                </p>

                <p className={styles.description}>{event.description}</p>

                {event.status === 'published' && !preview && (
                  <div className={styles.actions}>
                    <Link className={styles.primaryCta} href={`/events/${event.slug}/apply`}>
                      Başvuru yap / Durum takibi <span aria-hidden="true">→</span>
                    </Link>
                    <Link className="btn btn-ghost" href={`/events/${event.slug}/social`}>
                      Sosyal alan
                    </Link>
                    <Link className="btn btn-ghost" href={`/events/${event.slug}/announcements`}>
                      Duyurular
                    </Link>
                  </div>
                )}
              </div>

              {hasSideInfo && (
                <aside className={styles.sidePanel} aria-label="Etkinlik bilgileri">
                  {hasCountdown && <EventCountdown target={event.eventDate} variant="strip" />}

                  {hasRegistrationWindow && (
                    <div>
                      <p className={styles.sideLabel}>Başvuru dönemi</p>
                      <p className={styles.sideValue}>
                        {event.registrationOpenDate
                          ? formatMaybeDate(event.registrationOpenDate)
                          : 'Açılış tarihi belirtilmedi'}
                        {' – '}
                        {event.registrationCloseDate
                          ? formatMaybeDate(event.registrationCloseDate)
                          : 'Kapanış tarihi belirtilmedi'}
                      </p>
                    </div>
                  )}

                  {event.contactEmail && (
                    <div>
                      <p className={styles.sideLabel}>İletişim</p>
                      <p className={styles.sideValue}>
                        <a href={`mailto:${event.contactEmail}`}>{event.contactEmail}</a>
                      </p>
                    </div>
                  )}
                </aside>
              )}
            </div>
          </article>

          {hasSections && (
            <div className={styles.sections}>
              {event.rules && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-rules">
                    <h2 id="section-rules" className={styles.sectionTitle}>Kurallar</h2>
                    <p className={styles.prose}>{event.rules}</p>
                  </section>
                </RevealOnScroll>
              )}

              {hasStages && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-stages">
                    <h2 id="section-stages" className={styles.sectionTitle}>Etkinlik aşamaları</h2>
                    <ol className={styles.timelineRail}>
                      {event.settings.stages.map((stage, index) => (
                        <li className={styles.timelineItem} key={`${stage.name}-${index}`}>
                          <span className={styles.timelineDot} aria-hidden="true" />
                          <h3 className={styles.timelineTitle}>{stage.name}</h3>
                          <p className={styles.timelineDate}>
                            {formatMaybeDate(stage.startDate)} – {formatMaybeDate(stage.endDate)}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </section>
                </RevealOnScroll>
              )}

              {hasCategories && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-categories">
                    <h2 id="section-categories" className={styles.sectionTitle}>
                      Kategoriler ve kontenjan
                    </h2>
                    <ul className={styles.ruledList}>
                      {event.settings.categories.map((category, index) => (
                        <li className={styles.ruledRow} key={`${category.name}-${index}`}>
                          <span className={styles.ruledTitle}>{category.name}</span>
                          <span className={styles.ruledMeta}>{category.capacity} kişilik kontenjan</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                </RevealOnScroll>
              )}

              {hasCalendar && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-calendar">
                    <h2 id="section-calendar" className={styles.sectionTitle}>Takvim</h2>
                    <div className={styles.ruledList}>
                      {event.settings.calendar.map((item, index) => (
                        <article className={styles.calendarRow} key={`${item.label}-${index}`}>
                          <div className={styles.calendarDate}>{formatMaybeDate(item.date)}</div>
                          <div>
                            <h3 className={styles.calendarTitle}>{item.label}</h3>
                            {item.details && <p className={styles.calendarDetail}>{item.details}</p>}
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                </RevealOnScroll>
              )}

              {hasOrganizers && (
                <PeopleSection
                  id="section-organizers"
                  title="Organizatörler"
                  people={event.settings.organizers}
                />
              )}

              {hasInstructors && (
                <PeopleSection
                  id="section-instructors"
                  title="Eğitmenler"
                  people={event.settings.instructors}
                />
              )}

              {hasSponsors && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-sponsors">
                    <h2 id="section-sponsors" className={styles.sectionTitle}>Destekçiler</h2>
                    <div className={styles.sponsorGrid}>
                      {publicSponsors.map((sponsor, index) => (
                        <article className={styles.sponsorItem} key={`managed-${sponsor.name}-${index}`}>
                          {sponsor.logoUrl && (
                            <img className={styles.sponsorLogo} src={sponsor.logoUrl} alt="" loading="lazy" />
                          )}
                          <h3 className={styles.sponsorName}>{sponsor.name}</h3>
                          {sponsor.category && <p className={styles.personRole}>{sponsor.category}</p>}
                          {sponsor.websiteUrl && /^https:\/\//i.test(sponsor.websiteUrl) && (
                            <a
                              className={styles.sponsorLink}
                              href={sponsor.websiteUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Web sitesi <span aria-hidden="true">↗</span>
                            </a>
                          )}
                        </article>
                      ))}
                      {event.settings.visibility.showSponsors &&
                        event.settings.sponsors.map((sponsor, index) => (
                          <article className={styles.sponsorItem} key={`${sponsor.name}-${index}`}>
                            {sponsor.logoPath && (
                              <img className={styles.sponsorLogo} src={sponsor.logoPath} alt="" />
                            )}
                            <h3 className={styles.sponsorName}>{sponsor.name}</h3>
                            {sponsor.website && /^https:\/\//i.test(sponsor.website) && (
                              <a
                                className={styles.sponsorLink}
                                href={sponsor.website}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Web sitesi <span aria-hidden="true">↗</span>
                              </a>
                            )}
                          </article>
                        ))}
                    </div>
                  </section>
                </RevealOnScroll>
              )}

              {hasFaqs && (
                <RevealOnScroll className={styles.section}>
                  <section aria-labelledby="section-faqs">
                    <h2 id="section-faqs" className={styles.sectionTitle}>Sık sorulan sorular</h2>
                    <div className={styles.faqList}>
                      {event.settings.faqs.map((faq, index) => (
                        <details className={styles.faqItem} key={`${faq.question}-${index}`}>
                          <summary className={styles.faqSummary}>{faq.question}</summary>
                          <p className={styles.faqAnswer}>{faq.answer}</p>
                        </details>
                      ))}
                    </div>
                  </section>
                </RevealOnScroll>
              )}
            </div>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

function PeopleSection({
  id,
  title,
  people,
}: {
  id: string;
  title: string;
  people: GameJamEvent['settings']['organizers'];
}) {
  return (
    <RevealOnScroll className={styles.section}>
      <section aria-labelledby={id}>
        <h2 id={id} className={styles.sectionTitle}>{title}</h2>
        <div className={styles.peopleGrid}>
          {people.map((person, index) => (
            <article className={styles.personItem} key={`${person.name}-${index}`}>
              <h3 className={styles.personName}>{person.name}</h3>
              {person.role && <p className={styles.personRole}>{person.role}</p>}
              {person.bio && <p className={styles.personBio}>{person.bio}</p>}
            </article>
          ))}
        </div>
      </section>
    </RevealOnScroll>
  );
}
