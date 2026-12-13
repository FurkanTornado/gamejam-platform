'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { DEFAULT_EVENT_SETTINGS, DEFAULT_EVENT_THEME, type GameJamEvent } from '@/lib/events/event';

type Props = { events: GameJamEvent[]; canCreate: boolean };

export function OrganizerEventDashboard({ events, canCreate }: Props) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/organizer/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          year: Number(form.get('year')),
          eventDate: form.get('eventDate'),
          description: form.get('description'),
          location: '',
          contactEmail: '',
          rules: '',
          registrationOpenDate: null,
          registrationCloseDate: null,
          settings: DEFAULT_EVENT_SETTINGS,
          theme: DEFAULT_EVENT_THEME,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error?.message ?? 'Etkinlik oluşturulamadı.');
        return;
      }
      router.push(`/organizer/events/${result.event.slug}`);
      router.refresh();
    } catch {
      setMessage('Etkinlik isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="organizer-dashboard">
      <section className="management-panel" aria-labelledby="managed-events-title">
        <div className="section-heading">
          <div><p className="eyebrow">YEREL ORGANİZATÖR ALANI</p><h2 id="managed-events-title">Yönettiğin etkinlikler</h2></div>
          <span className="event-count">{events.length} etkinlik</span>
        </div>
        {events.length ? (
          <div className="managed-event-list">
            {events.map((event) => (
              <article className="managed-event-row" key={event.id}>
                <div>
                  <p className="managed-event-status">{event.status === 'draft' ? 'TASLAK' : event.status === 'published' ? 'YAYINDA' : 'ARŞİV'}</p>
                  <h3>{event.name}</h3>
                  <p>{event.year} · {event.eventDate} · tema v{event.themeVersion}</p>
                </div>
                <Link className="hero-cta" href={`/organizer/events/${event.slug}`}>Ayarları aç <span aria-hidden="true">→</span></Link>
              </article>
            ))}
          </div>
        ) : (
          <p className="management-empty">Bu hesapta etkinlik organizatör üyeliği bulunmuyor.</p>
        )}
      </section>

      {canCreate && (
        <section className="management-panel" aria-labelledby="create-event-title">
          <p className="eyebrow">YENİ BİR ETKİNLİK</p>
          <h2 id="create-event-title">Etkinlik oluştur</h2>
          <form className="management-form create-event-form" onSubmit={createEvent}>
            <label>Etkinlik adı<input name="name" maxLength={180} required /></label>
            <label>Yıl<input name="year" type="number" min={1900} max={9999} defaultValue={2027} required /></label>
            <label>Etkinlik tarihi<input name="eventDate" type="date" defaultValue="2027-05-15" required /></label>
            <label className="field-wide">Kısa açıklama<textarea name="description" maxLength={5000} rows={3} required /></label>
            {message && <p className="form-message field-wide" role="status">{message}</p>}
            <button className="hero-cta" disabled={busy}>{busy ? 'Oluşturuluyor…' : 'Taslak oluştur'}</button>
          </form>
        </section>
      )}
    </div>
  );
}
