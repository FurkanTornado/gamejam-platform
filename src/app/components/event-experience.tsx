import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { GameJamEvent } from '@/lib/events/event';
import { EventCountdown } from '@/app/components/event-countdown';

type Props = { event: GameJamEvent; preview?: boolean };

const FONT_FAMILIES = {
  system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  mono: "'SFMono-Regular', Consolas, monospace",
  display: "'Avenir Next', 'Segoe UI', sans-serif",
} as const;

export function EventExperience({ event, preview = false }: Props) {
  const archived = event.status === 'archived';
  const date = new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${event.eventDate}T00:00:00Z`));
  const themeStyle = {
    '--event-accent': event.theme.accentColor,
    '--event-background': event.theme.backgroundColor,
    '--event-surface': event.theme.surfaceColor,
    '--event-text': event.theme.textColor,
    '--event-font': FONT_FAMILIES[event.theme.fontFamily],
  } as CSSProperties;
  const coverStyle = event.theme.coverPath
    ? { backgroundImage: `linear-gradient(135deg, ${event.theme.accentColor}22, ${event.theme.backgroundColor}33), url("${event.theme.coverPath}")` }
    : undefined;
  const backgroundStyle = event.theme.backgroundPath
    ? { backgroundImage: `linear-gradient(135deg, ${event.theme.backgroundColor}dd, ${event.theme.backgroundColor}ee), url("${event.theme.backgroundPath}")` }
    : undefined;

  return (
    <main className={`site-shell event-detail-shell themed-event-shell layout-${event.theme.homeLayout}`} style={themeStyle}>
      {preview && <p className="preview-banner">Yayın ön izlemesi · Bu görünüm yalnızca etkinlik organizatörlerine açıktır.</p>}
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Game Jam Platform ana sayfa">
          {event.theme.logoPath ? <img className="event-logo" src={event.theme.logoPath} alt="" /> : <span className="brand-mark" aria-hidden="true">G</span>}
          <span>gamejam<span className="brand-light">.platform</span></span>
        </Link>
        <nav aria-label="Ana gezinme"><Link className="nav-link" href="/">Etkinlikler</Link><Link className="nav-link" href="/archive">Arşiv</Link></nav>
      </header>

      <section className="event-detail" aria-labelledby="page-title">
        <Link className="back-link" href={preview ? `/organizer/events/${event.slug}` : archived ? '/archive' : '/'}>
          ← {preview ? 'Yönetim ayarlarına dön' : archived ? 'Arşive dön' : 'Etkinliklere dön'}
        </Link>
        <article className={`event-detail-card${archived ? ' archived-card' : ''}`} style={backgroundStyle}>
          <div className="event-detail-art" aria-hidden="true" style={coverStyle}>
            <span className="card-art-label">{event.year}</span>
            <span className="card-shape shape-one" /><span className="card-shape shape-two" /><span className="card-shape shape-three" />
            <span className="card-art-symbol">{archived ? '◷' : '✳'}</span>
            <span className="status-pill">{event.status === 'draft' ? 'TASLAK ÖN İZLEME' : archived ? 'ARŞİV' : 'YAYINDA'}</span>
          </div>
          <div className="event-detail-content">
            <p className="eyebrow">GAME JAM · {event.year}</p>
            <h1 id="page-title">{event.name}</h1>
            <p className="event-detail-date"><span aria-hidden="true">▦</span> {date}{event.location && <> · {event.location}</>}</p>
            <p className="event-detail-description">{event.description}</p>
            {event.settings.visibility.showCountdown && <EventCountdown target={event.eventDate} />}
            {(event.registrationOpenDate || event.registrationCloseDate) && (
              <p className="event-detail-date">Başvuru dönemi: {event.registrationOpenDate ?? 'açılış tarihi belirtilmedi'} – {event.registrationCloseDate ?? 'kapanış tarihi belirtilmedi'}</p>
            )}
            {event.contactEmail && <p className="event-contact">İletişim: <a href={`mailto:${event.contactEmail}`}>{event.contactEmail}</a></p>}
            {event.status === 'published' && !preview && (
              <p><Link className="hero-cta" href={`/events/${event.slug}/apply`}>Başvuru yap / Durum takibi</Link></p>
            )}
          </div>
        </article>

        {event.rules && <section className="event-content-section"><h2>Kurallar</h2><p>{event.rules}</p></section>}
        {event.settings.stages.length > 0 && <section className="event-content-section"><h2>Etkinlik aşamaları</h2><div className="event-info-grid">{event.settings.stages.map((stage, index) => <article className="event-info-card" key={`${stage.name}-${index}`}><h3>{stage.name}</h3><p>{stage.startDate} – {stage.endDate}</p></article>)}</div></section>}
        {event.settings.categories.length > 0 && <section className="event-content-section"><h2>Kategoriler ve kontenjan</h2><div className="event-info-grid">{event.settings.categories.map((category, index) => <article className="event-info-card" key={`${category.name}-${index}`}><h3>{category.name}</h3><p>{category.capacity} kişilik kontenjan</p></article>)}</div></section>}
        {event.settings.calendar.length > 0 && <section className="event-content-section"><h2>Takvim</h2><div className="event-info-grid">{event.settings.calendar.map((item, index) => <article className="event-info-card" key={`${item.label}-${index}`}><h3>{item.label}</h3><p>{item.date}</p>{item.details && <p>{item.details}</p>}</article>)}</div></section>}
        {event.settings.visibility.showOrganizers && event.settings.organizers.length > 0 && <PeopleSection title="Organizatörler" people={event.settings.organizers} />}
        {event.settings.visibility.showInstructors && event.settings.instructors.length > 0 && <PeopleSection title="Eğitmenler" people={event.settings.instructors} />}
        {event.settings.visibility.showSponsors && event.settings.sponsors.length > 0 && <section className="event-content-section"><h2>Destekçiler</h2><div className="event-info-grid">{event.settings.sponsors.map((sponsor, index) => <article className="event-info-card" key={`${sponsor.name}-${index}`}>{sponsor.logoPath && <img className="sponsor-logo" src={sponsor.logoPath} alt="" />}<h3>{sponsor.name}</h3>{sponsor.website && <a href={sponsor.website} rel="noreferrer">Web sitesi ↗</a>}</article>)}</div></section>}
        {event.settings.faqs.length > 0 && <section className="event-content-section"><h2>Sık sorulan sorular</h2><div className="faq-list">{event.settings.faqs.map((faq, index) => <details className="event-info-card" key={`${faq.question}-${index}`}><summary>{faq.question}</summary><p>{faq.answer}</p></details>)}</div></section>}
      </section>

      <footer className="site-footer"><span>{archived ? 'Her oyun yeni bir başlangıç.' : 'Fikirler küçük başlar. Oyunlar birlikte büyür.'}</span><Link href={preview ? `/organizer/events/${event.slug}` : archived ? '/archive' : '/'}>{preview ? 'Yönetim alanı' : archived ? 'Arşiv' : 'Yayındaki etkinlikler'} <span aria-hidden="true">↗</span></Link></footer>
    </main>
  );
}

function PeopleSection({ title, people }: { title: string; people: GameJamEvent['settings']['organizers'] }) {
  return <section className="event-content-section"><h2>{title}</h2><div className="event-info-grid">{people.map((person, index) => <article className="event-info-card" key={`${person.name}-${index}`}><h3>{person.name}</h3>{person.role && <p>{person.role}</p>}{person.bio && <p>{person.bio}</p>}</article>)}</div></section>;
}
