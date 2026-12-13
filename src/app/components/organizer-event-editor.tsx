'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { EventTheme, GameJamEvent } from '@/lib/events/event';

type Props = { event: GameJamEvent };

function parseList(form: FormData, key: string): unknown[] {
  const value = String(form.get(key) ?? '[]');
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error(`${key} alanı JSON listesi olmalıdır.`);
  return parsed;
}

function text(form: FormData, key: string): string {
  return String(form.get(key) ?? '');
}

export function OrganizerEventEditor({ event }: Props) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');

  async function save(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    setBusy(true);
    setMessage('');
    const form = new FormData(eventForm.currentTarget);
    try {
      const settings = {
        stages: parseList(form, 'stages'),
        categories: parseList(form, 'categories'),
        calendar: parseList(form, 'calendar'),
        sponsors: parseList(form, 'sponsors'),
        instructors: parseList(form, 'instructors'),
        organizers: parseList(form, 'organizers'),
        faqs: parseList(form, 'faqs'),
        visibility: {
          public: form.get('visibility.public') === 'on',
          showSponsors: form.get('visibility.showSponsors') === 'on',
          showInstructors: form.get('visibility.showInstructors') === 'on',
          showOrganizers: form.get('visibility.showOrganizers') === 'on',
          showCountdown: form.get('visibility.showCountdown') === 'on',
        },
      };
      const payload = {
        slug: event.slug,
        name: text(form, 'name'),
        year: Number(form.get('year')),
        description: text(form, 'description'),
        eventDate: text(form, 'eventDate'),
        location: text(form, 'location'),
        contactEmail: text(form, 'contactEmail'),
        rules: text(form, 'rules'),
        registrationOpenDate: text(form, 'registrationOpenDate') || null,
        registrationCloseDate: text(form, 'registrationCloseDate') || null,
        settings,
        theme: {
          accentColor: text(form, 'accentColor'),
          backgroundColor: text(form, 'backgroundColor'),
          surfaceColor: text(form, 'surfaceColor'),
          textColor: text(form, 'textColor'),
          fontFamily: text(form, 'fontFamily') as EventTheme['fontFamily'],
          homeLayout: text(form, 'homeLayout') as EventTheme['homeLayout'],
          logoPath: text(form, 'logoPath'),
          coverPath: text(form, 'coverPath'),
          backgroundPath: text(form, 'backgroundPath'),
        },
        status: text(form, 'status'),
      };
      const response = await fetch(`/api/organizer/events/${event.slug}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error?.message ?? 'Etkinlik ayarları kaydedilemedi.');
        return;
      }
      router.refresh();
      setMessage(`Ayarlar kaydedildi. Tema sürümü: ${result.event.themeVersion}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Etkinlik ayarları kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }

  async function copy(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    setCopyMessage('');
    const form = new FormData(eventForm.currentTarget);
    try {
      const response = await fetch(`/api/organizer/events/${event.slug}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: text(form, 'copyName'),
          year: Number(form.get('copyYear')),
          eventDate: text(form, 'copyEventDate'),
          slug: text(form, 'copySlug'),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setCopyMessage(result.error?.message ?? 'Etkinlik kopyalanamadı.');
        return;
      }
      router.push(`/organizer/events/${result.event.slug}`);
      router.refresh();
    } catch {
      setCopyMessage('Etkinlik kopyalama isteği tamamlanamadı.');
    }
  }

  return (
    <div className="organizer-editor-layout">
      <section className="management-panel">
        <div className="editor-heading">
          <div><p className="eyebrow">ETKİNLİK AYARLARI · TEMA v{event.themeVersion}</p><h2>{event.name}</h2></div>
          <div className="editor-links">
            <Link className="hero-cta" href={`/organizer/events/${event.slug}/preview`}>Yayın ön izlemesi</Link>
            <Link className="back-link" href="/organizer/events">← Etkinlik listesi</Link>
          </div>
        </div>

        <form className="management-form editor-form" onSubmit={save}>
          <h3 className="field-wide">Temel bilgiler ve yayın durumu</h3>
          <label>Etkinlik adı<input name="name" maxLength={180} defaultValue={event.name} required /></label>
          <label>Yıl<input name="year" type="number" min={1900} max={9999} defaultValue={event.year} required /></label>
          <label>Etkinlik tarihi<input name="eventDate" type="date" defaultValue={event.eventDate} required /></label>
          <label>Durum<select name="status" defaultValue={event.status}><option value="draft">Taslak</option><option value="published">Yayında</option><option value="archived">Arşiv</option></select></label>
          <label className="field-wide">Açıklama<textarea name="description" rows={4} maxLength={5000} defaultValue={event.description} required /></label>
          <label>Konum<input name="location" maxLength={240} defaultValue={event.location} /></label>
          <label>İletişim e-postası<input name="contactEmail" type="email" maxLength={254} defaultValue={event.contactEmail} /></label>
          <label>Başvuru başlangıcı<input name="registrationOpenDate" type="date" defaultValue={event.registrationOpenDate ?? ''} /></label>
          <label>Başvuru bitişi<input name="registrationCloseDate" type="date" defaultValue={event.registrationCloseDate ?? ''} /></label>
          <label className="field-wide">Kurallar<textarea name="rules" rows={5} maxLength={10000} defaultValue={event.rules} /></label>

          <h3 className="field-wide">Tema ayarları</h3>
          <label>Vurgu rengi<input name="accentColor" type="color" defaultValue={event.theme.accentColor} /></label>
          <label>Sayfa arka planı<input name="backgroundColor" type="color" defaultValue={event.theme.backgroundColor} /></label>
          <label>Kart yüzeyi<input name="surfaceColor" type="color" defaultValue={event.theme.surfaceColor} /></label>
          <label>Metin rengi<input name="textColor" type="color" defaultValue={event.theme.textColor} /></label>
          <label>Yazı tipi<select name="fontFamily" defaultValue={event.theme.fontFamily}><option value="system">Sistem</option><option value="serif">Serif</option><option value="mono">Monospace</option><option value="display">Display</option></select></label>
          <label>Ana sayfa düzeni<select name="homeLayout" defaultValue={event.theme.homeLayout}><option value="hero">Hero</option><option value="compact">Kompakt</option><option value="editorial">Editoryal</option></select></label>
          <label>Logo public yolu<input name="logoPath" placeholder="/events/logo.svg" defaultValue={event.theme.logoPath} /></label>
          <label>Kapak public yolu<input name="coverPath" placeholder="/events/cover.webp" defaultValue={event.theme.coverPath} /></label>
          <label className="field-wide">Arka plan public yolu<input name="backgroundPath" placeholder="/events/background.webp" defaultValue={event.theme.backgroundPath} /></label>

          <h3 className="field-wide">Gösterim seçenekleri</h3>
          <div className="visibility-grid field-wide">
            <label><input name="visibility.public" type="checkbox" defaultChecked={event.settings.visibility.public} /> Ziyaretçilere açık</label>
            <label><input name="visibility.showCountdown" type="checkbox" defaultChecked={event.settings.visibility.showCountdown} /> Geri sayım alanını göster</label>
            <label><input name="visibility.showSponsors" type="checkbox" defaultChecked={event.settings.visibility.showSponsors} /> Sponsorları göster</label>
            <label><input name="visibility.showInstructors" type="checkbox" defaultChecked={event.settings.visibility.showInstructors} /> Eğitmenleri göster</label>
            <label><input name="visibility.showOrganizers" type="checkbox" defaultChecked={event.settings.visibility.showOrganizers} /> Organizatörleri göster</label>
          </div>

          <h3 className="field-wide">Aşamalar, kontenjan, takvim ve sayfa içerikleri</h3>
          <p className="form-help field-wide">Her alan JSON listesi alır. Tarihler YYYY-AA-GG biçiminde; nesne alanları aşağıdaki örneklerle uyumlu olmalıdır.</p>
          <label className="field-wide">Aşamalar<textarea name="stages" rows={5} defaultValue={JSON.stringify(event.settings.stages, null, 2)} /></label>
          <label className="field-wide">Kategori kontenjanları<textarea name="categories" rows={5} defaultValue={JSON.stringify(event.settings.categories, null, 2)} /></label>
          <label className="field-wide">Takvim<textarea name="calendar" rows={5} defaultValue={JSON.stringify(event.settings.calendar, null, 2)} /></label>
          <label className="field-wide">Sponsorlar<textarea name="sponsors" rows={5} defaultValue={JSON.stringify(event.settings.sponsors, null, 2)} /></label>
          <label className="field-wide">Eğitmenler<textarea name="instructors" rows={5} defaultValue={JSON.stringify(event.settings.instructors, null, 2)} /></label>
          <label className="field-wide">Organizatörler<textarea name="organizers" rows={5} defaultValue={JSON.stringify(event.settings.organizers, null, 2)} /></label>
          <label className="field-wide">Sık sorulan sorular<textarea name="faqs" rows={5} defaultValue={JSON.stringify(event.settings.faqs, null, 2)} /></label>
          <div className="form-actions field-wide">
            {message && <p className="form-message" role="status">{message}</p>}
            <button className="hero-cta" disabled={busy}>{busy ? 'Kaydediliyor…' : 'Ayarları kaydet'}</button>
          </div>
        </form>
      </section>

      <section className="management-panel copy-panel">
        <p className="eyebrow">BAĞIMSIZ YENİ ETKİNLİK</p>
        <h2>Bu ayarlardan kopyala</h2>
        <p>Yeni taslak kendi etkinlik ve tema geçmişiyle oluşturulur. Kaynak etkinliğin önceki temaları değişmez.</p>
        <form className="management-form create-event-form" onSubmit={copy}>
          <label>Yeni etkinlik adı<input name="copyName" maxLength={180} required /></label>
          <label>Yeni yıl<input name="copyYear" type="number" min={1900} max={9999} defaultValue={event.year + 1} required /></label>
          <label>Etkinlik tarihi<input name="copyEventDate" type="date" required /></label>
          <label>Bağlantı adı (isteğe bağlı)<input name="copySlug" placeholder="otomatik oluştur" /></label>
          {copyMessage && <p className="form-message field-wide" role="status">{copyMessage}</p>}
          <button className="hero-cta">Taslak kopyasını oluştur</button>
        </form>
      </section>
    </div>
  );
}
