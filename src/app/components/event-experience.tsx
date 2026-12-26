import Link from 'next/link';
import type { PublicSponsorRecord } from '@/lib/budget/budget-types';
import type { GameJamEvent } from '@/lib/events/event';
import { EventArtwork } from '@/app/components/event-artwork';
import type { getArchiveDetails } from '@/lib/archive/archive-service';
import { formatScoreTr } from '@/lib/jury/jury-types';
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
  archiveDetails?: NonNullable<Awaited<ReturnType<typeof getArchiveDetails>>>;
};

type ArchiveDetails = NonNullable<Awaited<ReturnType<typeof getArchiveDetails>>>;

function formatMaybeDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatEventDateTr(value);
  }
  return value;
}

export function EventExperience({ event, preview = false, publicSponsors = [], archiveDetails }: Props) {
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
  const hasSideInfo = !archived && (hasCountdown || hasRegistrationWindow || Boolean(event.contactEmail));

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

          {archived && archiveDetails && <ArchiveSections event={event} details={archiveDetails} publicSponsors={publicSponsors} />}

          {!archived && hasSections && (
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

function ArchiveSections({
  event,
  details,
  publicSponsors,
}: {
  event: GameJamEvent;
  details: ArchiveDetails;
  publicSponsors: PublicSponsorRecord[];
}) {
  const organizers = event.settings.visibility.showOrganizers ? event.settings.organizers : [];
  const instructors = event.settings.visibility.showInstructors ? event.settings.instructors : [];
  const sponsors = event.settings.visibility.showSponsors ? event.settings.sponsors : [];
  const hasSponsors = publicSponsors.length > 0 || sponsors.length > 0;
  return (
    <div className={styles.sections}>
      <RevealOnScroll className={styles.section}>
        <section aria-labelledby="archive-counts">
          <h2 id="archive-counts" className={styles.sectionTitle}>Etkinlik özeti</h2>
          <dl className={styles.archiveStats}>
            <div><dt>Katılımcı</dt><dd>{details.stats.participantCount}</dd></div>
            <div><dt>Takım</dt><dd>{details.stats.teamCount}</dd></div>
            <div><dt>Yayımlanan oyun</dt><dd>{details.stats.gameCount}</dd></div>
          </dl>
        </section>
      </RevealOnScroll>

      {details.teams.length > 0 && (
        <RevealOnScroll className={styles.section}>
          <section aria-labelledby="archive-teams">
            <h2 id="archive-teams" className={styles.sectionTitle}>Takımlar</h2>
            <ul className={styles.archiveList}>{details.teams.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul>
          </section>
        </RevealOnScroll>
      )}

      {details.games.length > 0 && (
        <RevealOnScroll className={styles.section}>
          <section aria-labelledby="archive-games">
            <h2 id="archive-games" className={styles.sectionTitle}>Yayımlanan oyunlar</h2>
            <ul className={styles.archiveList}>
              {details.games.map((game) => (
                <li key={game.slug}>
                  <Link href={`/games/${encodeURIComponent(game.slug)}`}>{game.title}</Link>
                  {game.shortDescription && <p>{game.shortDescription}</p>}
                </li>
              ))}
            </ul>
          </section>
        </RevealOnScroll>
      )}

      <RevealOnScroll className={styles.section}>
        <section aria-labelledby="archive-results">
          <h2 id="archive-results" className={styles.sectionTitle}>Jüri ve sonuçlar</h2>
          {!details.results ? <p className={styles.prose}>Sonuçlar henüz yayımlanmadı.</p> : (
            <>
              {details.results.awards.length > 0 && <ul className={styles.archiveList}>
                {details.results.awards.map((award, index) => (
                  <li key={`${award.categoryLabel}-${index}`}>
                    <strong>{award.categoryLabel}</strong> · {award.gameTitle} — {award.teamName}
                  </li>
                ))}
              </ul>}
              {details.results.rows.length > 0 && (
                <div className={styles.archiveTableWrap}>
                  <table>
                    <thead><tr><th scope="col">Sıra</th><th scope="col">Oyun</th><th scope="col">Takım</th><th scope="col">Toplam puan</th></tr></thead>
                    <tbody>{details.results.rows.map((row, index) => (
                      <tr key={`${row.title}-${index}`}>
                        <td>{row.rank === null ? '—' : row.rank}{row.tied ? ' (eşit)' : ''}</td>
                        <th scope="row">{row.title}</th><td>{row.teamName}</td><td>{formatScoreTr(row.score)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </RevealOnScroll>

      {organizers.length > 0 && <PeopleSection id="archive-organizers" title="Organizatörler" people={organizers} />}
      {instructors.length > 0 && <PeopleSection id="archive-instructors" title="Eğitmenler" people={instructors} />}
      {details.jury.length > 0 && <PeopleSection
        id="archive-jury"
        title="Jüri üyeleri"
        people={details.jury.map((name) => ({ name, role: '', bio: '' }))}
      />}

      {hasSponsors && (
        <RevealOnScroll className={styles.section}>
          <section aria-labelledby="archive-sponsors">
            <h2 id="archive-sponsors" className={styles.sectionTitle}>Destekçiler</h2>
            <div className={styles.sponsorGrid}>
              {publicSponsors.map((sponsor, index) => (
                <article className={styles.sponsorItem} key={`archive-managed-${sponsor.name}-${index}`}>
                  {sponsor.logoUrl && <img className={styles.sponsorLogo} src={sponsor.logoUrl} alt="" loading="lazy" />}
                  <h3 className={styles.sponsorName}>{sponsor.name}</h3>
                  {sponsor.category && <p className={styles.personRole}>{sponsor.category}</p>}
                  {sponsor.websiteUrl && /^https:\/\//i.test(sponsor.websiteUrl) && <a className={styles.sponsorLink} href={sponsor.websiteUrl} target="_blank" rel="noopener noreferrer">Web sitesi <span aria-hidden="true">↗</span></a>}
                </article>
              ))}
              {sponsors.map((sponsor, index) => (
                <article className={styles.sponsorItem} key={`archive-settings-${sponsor.name}-${index}`}>
                  {sponsor.logoPath && <img className={styles.sponsorLogo} src={sponsor.logoPath} alt="" loading="lazy" />}
                  <h3 className={styles.sponsorName}>{sponsor.name}</h3>
                  {sponsor.website && /^https:\/\//i.test(sponsor.website) && <a className={styles.sponsorLink} href={sponsor.website} target="_blank" rel="noopener noreferrer">Web sitesi <span aria-hidden="true">↗</span></a>}
                </article>
              ))}
            </div>
          </section>
        </RevealOnScroll>
      )}

      {details.training.length > 0 && (
        <RevealOnScroll className={styles.section}>
          <section aria-labelledby="archive-training">
            <h2 id="archive-training" className={styles.sectionTitle}>Eğitim programı</h2>
            <ul className={styles.archiveList}>{details.training.map((session, index) => (
              <li key={`${session.title}-${index}`}>{session.title} <span>· {formatEventDateTime(session.startsAt)}</span></li>
            ))}</ul>
          </section>
        </RevealOnScroll>
      )}

      {details.photos.length > 0 && (
        <RevealOnScroll className={styles.section}>
          <section aria-labelledby="archive-photos">
            <h2 id="archive-photos" className={styles.sectionTitle}>Etkinlik fotoğrafları</h2>
            <div className={styles.archivePhotos}>
              {details.photos.slice(0, 12).map((url) => <img key={url} src={url} alt="Etkinlikten görünür fotoğraf" loading="lazy" />)}
            </div>
          </section>
        </RevealOnScroll>
      )}
    </div>
  );
}

function formatEventDateTime(value: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(value));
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
