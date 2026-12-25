'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  BAUN_MAILBOX_CHANNELS,
  type ApplicationDetailView,
  type ApplicationDocumentMetadata,
  type DocumentKind,
  type EventApplicationConfig,
} from '@/lib/applications/types';

type Props = {
  eventSlug: string;
  eventName: string;
  categories: string[];
  config: EventApplicationConfig;
  initialDetail: ApplicationDetailView | null;
  registrationOpen: boolean;
  initialVerifyToken?: string;
};

export function EventApplicationPortal({
  eventSlug,
  eventName,
  categories,
  config,
  initialDetail,
  registrationOpen,
  initialVerifyToken = '',
}: Props) {
  const router = useRouter();
  const [detail, setDetail] = useState<ApplicationDetailView | null>(initialDetail);
  const existing = detail?.application ?? null;

  const initialFaculty = existing?.faculty ?? config.facultiesDepartments[0]?.faculty ?? '';
  const initialDeptList =
    config.facultiesDepartments.find((entry) => entry.faculty === initialFaculty)?.departments ?? [];

  const [fullName, setFullName] = useState(existing?.fullName ?? '');
  const [studentNumber, setStudentNumber] = useState(existing?.studentNumber ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [universityEmail, setUniversityEmail] = useState(existing?.universityEmail ?? '');
  const [faculty, setFaculty] = useState(initialFaculty);
  const [department, setDepartment] = useState(existing?.department ?? initialDeptList[0] ?? '');
  const [classYear, setClassYear] = useState(String(existing?.classYear ?? 2));
  const [gpa, setGpa] = useState(existing ? existing.gpa.toFixed(2) : '3.00');
  const [category, setCategory] = useState(existing?.category ?? categories[0] ?? 'Genel');
  const [githubUrl, setGithubUrl] = useState(existing?.githubUrl ?? '');
  const [portfolioUrl, setPortfolioUrl] = useState(existing?.portfolioUrl ?? '');
  const [experienceSummary, setExperienceSummary] = useState(existing?.experienceSummary ?? '');
  const [toolsUsed, setToolsUsed] = useState(existing?.toolsUsed ?? '');
  const [motivation, setMotivation] = useState(existing?.motivation ?? '');
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>(
    existing?.customAnswers ?? {},
  );

  const [verifyToken, setVerifyToken] = useState(initialVerifyToken);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedFacultyObj = config.facultiesDepartments.find((entry) => entry.faculty === faculty);
  const availableDepartments = selectedFacultyObj?.departments ?? [];

  function handleFacultyChange(nextFaculty: string) {
    setFaculty(nextFaculty);
    const nextDepts =
      config.facultiesDepartments.find((entry) => entry.faculty === nextFaculty)?.departments ?? [];
    setDepartment(nextDepts[0] ?? '');
  }

  async function refreshOwnApplication() {
    const response = await fetch(`/api/events/${encodeURIComponent(eventSlug)}/applications/me`, {
      cache: 'no-store',
    });
    if (response.ok) {
      const payload = (await response.json()) as { detail: ApplicationDetailView | null };
      setDetail(payload.detail);
    }
  }

  async function handleSubmitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');

    try {
      const method = existing ? 'PATCH' : 'POST';
      const response = await fetch(`/api/events/${encodeURIComponent(eventSlug)}/applications/me`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          studentNumber,
          phone,
          universityEmail,
          faculty,
          department,
          classYear: Number(classYear),
          gpa: Number(gpa),
          category,
          githubUrl,
          portfolioUrl,
          experienceSummary,
          toolsUsed,
          motivation,
          customAnswers,
        }),
      });
      const payload = (await response.json()) as {
        detail?: ApplicationDetailView;
        error?: { message?: string };
      };
      if (!response.ok || !payload.detail) {
        setErrorMessage(payload.error?.message ?? 'Başvuru kaydedilemedi.');
        return;
      }
      setDetail(payload.detail);
      setStatusMessage(
        existing
          ? 'Başvurunuz güncellendi.'
          : 'Başvurunuz kaydedildi. E-posta sahipliği doğrulama kaydı yerel outbox kuyruğuna eklendi.',
      );
      router.refresh();
    } catch {
      setErrorMessage('Başvuru isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/verify-email`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: verifyToken.trim() }),
        },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setErrorMessage(payload.error?.message ?? 'E-posta doğrulanamadı.');
        return;
      }
      setVerifyToken('');
      setStatusMessage(
        'E-posta sahipliği doğrulandı. Aktif öğrencilik durumu için e-Devlet öğrenci belgesi PDF yüklemesi ve yetkili incelemesi ayrıdır.',
      );
      await refreshOwnApplication();
    } catch {
      setErrorMessage('E-posta doğrulama isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendVerification() {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/verify-email/resend`,
        { method: 'POST' },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setErrorMessage(payload.error?.message ?? 'Doğrulama bağlantısı yeniden oluşturulamadı.');
        return;
      }
      setStatusMessage('Yeni tek kullanımlık doğrulama bağlantısı yerel outbox kuyruğuna eklendi.');
      await refreshOwnApplication();
    } catch {
      setErrorMessage('Yeniden gönderim isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDocumentUpload(documentKind: DocumentKind, file: File | null) {
    if (!file) return;
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const formData = new FormData();
      formData.set('documentKind', documentKind);
      formData.set('file', file);
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/documents`,
        {
          method: 'POST',
          body: formData,
        },
      );
      const payload = (await response.json()) as {
        document?: ApplicationDocumentMetadata;
        error?: { message?: string };
      };
      if (!response.ok || !payload.document) {
        setErrorMessage(payload.error?.message ?? 'Belge yüklenemedi.');
        return;
      }
      setStatusMessage(
        `${documentKind === 'transcript' ? 'Transkript' : 'e-Devlet Öğrenci Belgesi'} yüklendi — tarama durumu: ${payload.document.scanStatus}.`,
      );
      await refreshOwnApplication();
    } catch {
      setErrorMessage('Belge yükleme isteği tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  const transcriptDoc = detail?.documents.find((doc) => doc.documentKind === 'transcript') ?? null;
  const studentCertDoc =
    detail?.documents.find((doc) => doc.documentKind === 'student_certificate') ?? null;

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

      {detail && (
        <section className="management-panel">
          <h2>Başvuru ve Doğrulama Durumu</h2>
          <p>
            <strong>Başvuru durumu:</strong> {detail.application.applicationStatus} ·{' '}
            <strong>E-posta sahipliği:</strong> {detail.application.emailVerificationStatus} ·{' '}
            <strong>Aktif öğrencilik (manuel inceleme):</strong>{' '}
            {detail.application.studentStatusVerification}
          </p>
          <p><a href={`/events/${encodeURIComponent(eventSlug)}/participation`}>Katılım davetim</a></p>
          <p>
            <strong>Bağlı posta kutusu:</strong> {detail.mailboxInfo.label}
            {detail.mailboxInfo.portalUrl && (
              <>
                {' '}
                (
                <a href={detail.mailboxInfo.portalUrl} rel="noreferrer">
                  {detail.mailboxInfo.portalUrl}
                </a>
                )
              </>
            )}
          </p>
          <p>{detail.mailboxInfo.note}</p>
          {detail.application.studentStatusReviewNote && (
            <p>
              <strong>İnceleme notu:</strong> {detail.application.studentStatusReviewNote}
            </p>
          )}
          {detail.application.resultSummary && (
            <p>
              <strong>Sonuç özeti:</strong> {detail.application.resultSummary}
            </p>
          )}
        </section>
      )}

      {(!detail || detail.editable) && <section className="management-panel">
        <h2>{existing ? `${eventName} Başvurusunu Düzenle` : `${eventName} Başvuru Formu`}</h2>
        <p>
          BAÜN posta kutuları ayrıdır: <strong>@ogr.balikesir.edu.tr</strong> (Outlook) ve{' '}
          <strong>@baun.edu.tr</strong> (BAÜN Öğrenci Mail —{' '}
          <a href={BAUN_MAILBOX_CHANNELS.baun_student_mail.portalUrl ?? '#'} rel="noreferrer">
            https://ogrenci.baun.edu.tr
          </a>
          ). Ortak adres veya yönlendirme varsayılmaz; doğrulama bağlantısı yalnızca girilen adrese
          bağlanır.
        </p>

        <form className="organizer-sign-in" onSubmit={handleSubmitApplication}>
          <label>
            Ad-Soyad
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            Öğrenci Numarası
            <input
              value={studentNumber}
              onChange={(e) => setStudentNumber(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            Telefon
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            BAÜN E-posta (@ogr.balikesir.edu.tr veya @baun.edu.tr)
            <input
              type="email"
              value={universityEmail}
              onChange={(e) => setUniversityEmail(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            Fakülte / Yüksekokul
            <select
              value={faculty}
              onChange={(e) => handleFacultyChange(e.target.value)}
              disabled={!registrationOpen || busy}
            >
              {config.facultiesDepartments.map((entry) => (
                <option key={entry.faculty} value={entry.faculty}>
                  {entry.faculty}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bölüm
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={!registrationOpen || busy}
            >
              {availableDepartments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sınıf (0 = Hazırlık, 1–6)
            <input
              type="number"
              min={0}
              max={6}
              value={classYear}
              onChange={(e) => setClassYear(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            GNO (0.00–4.00)
            <input
              type="number"
              min={0}
              max={4}
              step="0.01"
              value={gpa}
              onChange={(e) => setGpa(e.target.value)}
              required
              disabled={!registrationOpen || busy}
            />
          </label>
          <label>
            Kategori
            {categories.length > 0 ? (
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={!registrationOpen || busy}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
                disabled={!registrationOpen || busy}
              />
            )}
          </label>

          {config.fieldConfig.githubUrl.enabled && (
            <label>
              GitHub {config.fieldConfig.githubUrl.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <input
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                required={config.fieldConfig.githubUrl.required}
                disabled={!registrationOpen || busy}
              />
            </label>
          )}
          {config.fieldConfig.portfolioUrl.enabled && (
            <label>
              Portfolyo {config.fieldConfig.portfolioUrl.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <input
                type="url"
                value={portfolioUrl}
                onChange={(e) => setPortfolioUrl(e.target.value)}
                required={config.fieldConfig.portfolioUrl.required}
                disabled={!registrationOpen || busy}
              />
            </label>
          )}
          {config.fieldConfig.experienceSummary.enabled && (
            <label>
              Deneyim {config.fieldConfig.experienceSummary.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <textarea
                value={experienceSummary}
                onChange={(e) => setExperienceSummary(e.target.value)}
                required={config.fieldConfig.experienceSummary.required}
                disabled={!registrationOpen || busy}
              />
            </label>
          )}
          {config.fieldConfig.toolsUsed.enabled && (
            <label>
              Kullanılan Araçlar {config.fieldConfig.toolsUsed.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <input
                value={toolsUsed}
                onChange={(e) => setToolsUsed(e.target.value)}
                required={config.fieldConfig.toolsUsed.required}
                disabled={!registrationOpen || busy}
              />
            </label>
          )}
          {config.fieldConfig.motivation.enabled && (
            <label>
              Motivasyon {config.fieldConfig.motivation.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <textarea
                value={motivation}
                onChange={(e) => setMotivation(e.target.value)}
                required={config.fieldConfig.motivation.required}
                disabled={!registrationOpen || busy}
              />
            </label>
          )}

          {config.fieldConfig.customFields.map((field) => (
            <label key={field.key}>
              {field.label} {field.required ? '(Zorunlu)' : '(İsteğe bağlı)'}
              <input
                value={customAnswers[field.key] ?? ''}
                onChange={(e) =>
                  setCustomAnswers((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                required={field.required}
                maxLength={field.maxLength}
                disabled={!registrationOpen || busy}
              />
            </label>
          ))}

          <button className="hero-cta" type="submit" disabled={!registrationOpen || busy}>
            {busy ? 'Kaydediliyor…' : existing ? 'Başvuruyu güncelle' : 'Başvuruyu gönder'}
          </button>
        </form>
      </section>}

      {detail && (
        <>
          <section className="management-panel">
            <h2>1. E-posta Sahipliği Doğrulaması</h2>
            <p>
              Durum: <strong>{detail.application.emailVerificationStatus}</strong> (Adres:{' '}
              <code>{detail.application.universityEmail}</code>)
            </p>
            {detail.application.emailVerificationStatus !== 'verified' && (
              <form className="organizer-sign-in" onSubmit={handleVerifyEmail}>
                <label>
                  Tek kullanımlık doğrulama kodu
                  <input
                    value={verifyToken}
                    onChange={(e) => setVerifyToken(e.target.value)}
                    placeholder="48 karakterlik hex doğrulama kodu"
                    required
                    disabled={busy}
                  />
                </label>
                <div>
                  <button className="hero-cta" type="submit" disabled={busy}>
                    E-postayı doğrula
                  </button>{' '}
                  <button
                    className="nav-link"
                    type="button"
                    onClick={handleResendVerification}
                    disabled={busy}
                  >
                    Yeni doğrulama bağlantısı oluştur
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="management-panel">
            <h2>2. Özel Belgeler (Ayrı PDF Yükleme)</h2>
            <p>
              Transkript (en fazla 10 MB PDF) ve e-Devlet Öğrenci Belgesi (ayrı PDF) Git ve{' '}
              <code>public/</code> dışında özel yerel depolamada saklanır. Yalnızca temiz tarama
              sonucundaki belgeler yetkili erişime açılır.
            </p>

            <div>
              <h3>Transkript (PDF, en fazla 10 MB)</h3>
              {transcriptDoc && (
                <p>
                  Dosya: {transcriptDoc.originalFilename} · Tarama: <strong>{transcriptDoc.scanStatus}</strong>{' '}
                  · Alan: {transcriptDoc.storageZone}
                  {transcriptDoc.accessible && (
                    <>
                      {' '}
                      ·{' '}
                      <a href={`/api/events/${encodeURIComponent(eventSlug)}/documents/${transcriptDoc.id}`}>
                        Yetkili PDF indir
                      </a>
                    </>
                  )}
                </p>
              )}
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={!detail.editable || busy}
                onChange={(e) => handleDocumentUpload('transcript', e.target.files?.[0] ?? null)}
              />
            </div>

            <div>
              <h3>e-Devlet Öğrenci Belgesi (Transkriptten Ayrı PDF)</h3>
              {studentCertDoc && (
                <p>
                  Dosya: {studentCertDoc.originalFilename} · Tarama:{' '}
                  <strong>{studentCertDoc.scanStatus}</strong> · Alan: {studentCertDoc.storageZone}
                  {studentCertDoc.accessible && (
                    <>
                      {' '}
                      ·{' '}
                      <a href={`/api/events/${encodeURIComponent(eventSlug)}/documents/${studentCertDoc.id}`}>
                        Yetkili PDF indir
                      </a>
                    </>
                  )}
                </p>
              )}
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={!detail.editable || busy}
                onChange={(e) =>
                  handleDocumentUpload('student_certificate', e.target.files?.[0] ?? null)
                }
              />
            </div>
          </section>

          <section className="management-panel">
            <h2>3. E-posta Outbox Durumu (Yerel Sentetik Teslim)</h2>
            {detail.outboxMessages.length === 0 ? (
              <p>Henüz outbox kaydı yok.</p>
            ) : (
              <ul>
                {detail.outboxMessages.map((msg) => (
                  <li key={msg.id}>
                    <strong>{msg.messageType}</strong> → {msg.recipientEmail} ({msg.mailboxChannel}) ·{' '}
                    Durum: <strong>{msg.status}</strong> · Deneme: {msg.attemptCount}/{msg.maxAttempts}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
