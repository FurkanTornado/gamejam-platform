'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OrganizerApplicationItem } from '@/lib/applications/application-service';
import type { EventApplicationConfig } from '@/lib/applications/types';
import { studentReviewIdentityOf, type StudentReviewIdentity } from '@/lib/applications/student-review-identity';

type Props = {
  eventSlug: string;
  initialApplications: OrganizerApplicationItem[];
  initialConfig: EventApplicationConfig;
};

export function OrganizerApplicationsPanel({
  eventSlug,
  initialApplications,
  initialConfig,
}: Props) {
  const router = useRouter();
  const [applications, setApplications] = useState(initialApplications);
  const [notesByAppId, setNotesByAppId] = useState<Record<string, string>>({});
  const [configJson, setConfigJson] = useState(
    JSON.stringify(
      {
        facultiesDepartments: initialConfig.facultiesDepartments,
        fieldConfig: initialConfig.fieldConfig,
      },
      null,
      2,
    ),
  );
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refreshApplications() {
    const response = await fetch(
      `/api/organizer/events/${encodeURIComponent(eventSlug)}/applications`,
      { cache: 'no-store' },
    );
    if (response.ok) {
      const payload = (await response.json()) as { applications: OrganizerApplicationItem[] };
      setApplications(payload.applications);
    }
  }

  async function submitStudentStatusReview(
    applicationId: string,
    documentId: string,
    identity: StudentReviewIdentity,
    decision: 'verified' | 'rejected',
  ) {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const response = await fetch(
        `/api/organizer/events/${encodeURIComponent(eventSlug)}/applications/${applicationId}/student-status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            documentId,
            identity: studentReviewIdentityOf(identity),
            note: notesByAppId[applicationId] ?? '',
          }),
        },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setErrorMessage(payload.error?.message ?? 'İnceleme kararı kaydedilemedi.');
        if (response.status === 409) await refreshApplications();
        return;
      }
      setStatusMessage(`Başvuru #${applicationId} için öğrenci statüsü kararı kaydedildi: ${decision}.`);
      await refreshApplications();
      router.refresh();
    } catch {
      setErrorMessage('İnceleme isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  async function saveApplicationConfig() {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const parsed = JSON.parse(configJson);
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/application-config`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed),
        },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setErrorMessage(payload.error?.message ?? 'Form yapılandırması kaydedilemedi.');
        return;
      }
      setStatusMessage('Dinamik fakülte/bölüm ve alan zorunluluk ayarları kaydedildi.');
      router.refresh();
    } catch {
      setErrorMessage('Geçerli JSON biçimi ile tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  async function dispatchLocalOutbox() {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const response = await fetch(
        `/api/organizer/events/${encodeURIComponent(eventSlug)}/outbox/dispatch`,
        { method: 'POST' },
      );
      const payload = (await response.json()) as {
        result?: { processed: number; sent: number; retryScheduled: number; failed: number };
        error?: { message?: string };
      };
      if (!response.ok || !payload.result) {
        setErrorMessage(payload.error?.message ?? 'Outbox işlenemedi.');
        return;
      }
      setStatusMessage(
        `Yerel sentetik outbox işlendi: işlenen=${payload.result.processed}, gönderilen=${payload.result.sent}, tekrar=${payload.result.retryScheduled}, hata=${payload.result.failed}.`,
      );
    } catch {
      setErrorMessage('Outbox çalıştırma isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="management-stack">
      {statusMessage && (
        <p className="form-message" role="status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="form-message" role="alert">
          {errorMessage}
        </p>
      )}

      <section className="management-panel">
        <h2>Yerel Sentetik Outbox İşleyici</h2>
        <p>
          Bekleyen e-posta kayıtlarını yalnızca yerel sentetik test kutusuna teslim eder; SMTP
          veya dış servis kullanmaz.
        </p>
        <button className="hero-cta" type="button" onClick={dispatchLocalOutbox} disabled={busy}>
          Bekleyen outbox kayıtlarını yerel kutuya teslim et
        </button>
      </section>

      <section className="management-panel">
        <h2>Başvurular ve Manuel Öğrenci Belgesi İncelemesi ({applications.length})</h2>
        {applications.length === 0 ? (
          <p>Bu etkinlik için henüz sentetik başvuru yok.</p>
        ) : (
          <div className="management-stack">
            {applications.map(({ application, documents }) => {
              const certificate = documents.find(doc => doc.documentKind === 'student_certificate' && doc.accessible);
              return (
              <article className="event-info-card" key={application.id}>
                <h3>
                  #{application.id} — {application.fullName} ({application.studentNumber})
                </h3>
                <p>
                  E-posta: <code>{application.universityEmail}</code> ({application.emailMailboxChannel}) ·{' '}
                  E-posta doğrulama: <strong>{application.emailVerificationStatus}</strong>
                </p>
                <p>
                  Fakülte: {application.faculty} · Bölüm: {application.department} · Sınıf: {application.classYear} ·
                  GNO: {application.gpa.toFixed(2)} · Kategori: {application.category}
                </p>
                <p>
                  Aktif öğrencilik durumu:{' '}
                  <strong>{application.studentStatusVerification}</strong>
                  {application.studentStatusReviewNote && (
                    <> · Not: {application.studentStatusReviewNote}</>
                  )}
                </p>
                <div>
                  <strong>Belgeler:</strong>{' '}
                  {documents.length === 0 ? (
                    'Henüz belge yüklenmedi'
                  ) : (
                    <ul>
                      {documents.map((doc) => (
                        <li key={doc.id}>
                          {doc.documentKind} ({doc.originalFilename}) — tarama:{' '}
                          <strong>{doc.scanStatus}</strong>
                          {doc.accessible && (
                            <>
                              {' '}
                              ·{' '}
                              <a
                                href={`/api/events/${encodeURIComponent(eventSlug)}/documents/${doc.id}`}
                              >
                                PDF indir
                              </a>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <label>
                  Manuel inceleme notu
                  <input
                    value={notesByAppId[application.id] ?? ''}
                    onChange={(e) =>
                      setNotesByAppId((prev) => ({ ...prev, [application.id]: e.target.value }))
                    }
                    placeholder="Onay veya red gerekçesi"
                    disabled={busy}
                  />
                </label>
                <div>
                  <button
                    className="hero-cta"
                    type="button"
                    disabled={busy || !certificate}
                    onClick={() => certificate && submitStudentStatusReview(application.id, certificate.id, application, 'verified')}
                  >
                    Öğrenciliği onayla
                  </button>{' '}
                  <button
                    className="nav-link"
                    type="button"
                    disabled={busy || !certificate}
                    onClick={() => certificate && submitStudentStatusReview(application.id, certificate.id, application, 'rejected')}
                  >
                    Öğrenciliği reddet
                  </button>
                </div>
              </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="management-panel">
        <h2>Dinamik Fakülte / Bölüm ve Form Alanı Ayarları</h2>
        <textarea
          rows={14}
          value={configJson}
          onChange={(e) => setConfigJson(e.target.value)}
          disabled={busy}
        />
        <button className="hero-cta" type="button" onClick={saveApplicationConfig} disabled={busy}>
          Form yapılandırmasını kaydet
        </button>
      </section>
    </div>
  );
}
