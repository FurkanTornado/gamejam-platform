'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OrganizerApplicationItem } from '@/lib/applications/application-service';
import type { EventApplicationConfig } from '@/lib/applications/types';
import { studentReviewIdentityOf, type StudentReviewIdentity } from '@/lib/applications/student-review-identity';
import { OrganizerApplicationConfigEditor } from '@/app/components/organizer-application-config-editor';
import { SignOutButton } from '@/app/components/sign-out-button';
import { ThemeControls } from '@/app/components/theme-controls';
import {
  formatApplicationStatusTr,
  formatClassYearTr,
  formatDocumentKindTr,
  formatDocumentScanStatusTr,
  formatEmailVerificationStatusTr,
  formatMailboxChannelTr,
  formatStudentStatusTr,
} from '@/app/components/organizer-validation';
import styles from '@/app/components/organizer-screens.module.css';

type Props = {
  eventSlug: string;
  initialApplications: OrganizerApplicationItem[];
  initialConfig: EventApplicationConfig;
};

function studentStatusBadgeClass(status: string): string {
  if (status === 'verified') return `${styles.statusBadge} ${styles.statusVerified}`;
  if (status === 'pending_review') return `${styles.statusBadge} ${styles.statusPending}`;
  if (status === 'rejected') return `${styles.statusBadge} ${styles.statusRejected}`;
  return `${styles.statusBadge} ${styles.statusNeutral}`;
}

function scanStatusBadgeClass(status: string): string {
  if (status === 'clean') return `${styles.statusBadge} ${styles.statusClean}`;
  if (status === 'pending') return `${styles.statusBadge} ${styles.statusPending}`;
  if (status === 'rejected' || status === 'error') return `${styles.statusBadge} ${styles.statusError}`;
  return `${styles.statusBadge} ${styles.statusNeutral}`;
}

export function OrganizerApplicationsPanel({
  eventSlug,
  initialApplications,
  initialConfig,
}: Props) {
  const router = useRouter();
  const baseId = useId();
  const [applications, setApplications] = useState(initialApplications);
  const [notesByAppId, setNotesByAppId] = useState<Record<string, string>>({});
  const [cardMessages, setCardMessages] = useState<Record<string, { kind: 'ok' | 'err'; text: string }>>({});
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState('');
  const [dispatchError, setDispatchError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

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
    if (busyAppId !== null) return;
    const note = notesByAppId[applicationId] ?? '';
    if (decision === 'rejected' && !note.trim()) {
      setCardMessages((prev) => ({
        ...prev,
        [applicationId]: { kind: 'err', text: 'Red kararında gerekçe notu yazmalısın.' },
      }));
      document.getElementById(`${baseId}-note-${applicationId}`)?.focus();
      return;
    }

    setBusyAppId(applicationId);
    setStatusMessage('');
    setErrorMessage('');
    setCardMessages((prev) => {
      if (!Object.hasOwn(prev, applicationId)) return prev;
      const next = { ...prev };
      delete next[applicationId];
      return next;
    });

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
            note,
          }),
        },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        const message = payload.error?.message ?? 'İnceleme kararı kaydedilemedi.';
        setErrorMessage(message);
        setCardMessages((prev) => ({
          ...prev,
          [applicationId]: { kind: 'err', text: message },
        }));
        if (response.status === 409) await refreshApplications();
        return;
      }

      const decisionLabel = formatStudentStatusTr(decision);
      const okMessage = `${identity.fullName} için öğrencilik kararı kaydedildi: ${decisionLabel}.`;
      setStatusMessage(okMessage);
      setCardMessages((prev) => ({
        ...prev,
        [applicationId]: { kind: 'ok', text: `Karar kaydedildi: ${decisionLabel}.` },
      }));
      // Yalnız kaydedilen başvurunun taslak notunu temizle; diğer kartların notlarını koru.
      setNotesByAppId((prev) => {
        if (!Object.hasOwn(prev, applicationId)) return prev;
        const next = { ...prev };
        delete next[applicationId];
        return next;
      });
      await refreshApplications();
      router.refresh();
    } catch {
      const message = 'İnceleme isteği tamamlanamadı. Yazdığın not korundu.';
      setErrorMessage(message);
      setCardMessages((prev) => ({
        ...prev,
        [applicationId]: { kind: 'err', text: message },
      }));
    } finally {
      setBusyAppId(null);
    }
  }

  async function dispatchTestEmails() {
    if (dispatchBusy) return;
    setDispatchBusy(true);
    setDispatchMessage('');
    setDispatchError('');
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
        setDispatchError(payload.error?.message ?? 'Bekleyen test e-postaları işlenemedi.');
        return;
      }
      setDispatchMessage(
        `Yerel test e-postaları işlendi: ${payload.result.processed} kayıt işlendi, ${payload.result.sent} test kutusuna aktarıldı, ${payload.result.retryScheduled} tekrar denenecek, ${payload.result.failed} başarısız.`,
      );
    } catch {
      setDispatchError('Bekleyen test e-postaları çalıştırma isteği tamamlanamadı.');
    } finally {
      setDispatchBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.subToolbar} role="region" aria-label="Hızlı işlemler">
        <div className={styles.subToolbarLinks}>
          <Link className={styles.subToolbarLink} href={`/organizer/events/${eventSlug}/preview`}>
            Yayın ön izlemesi
          </Link>
          <Link className={styles.subToolbarLink} href="/">
            Ziyaretçi görünümü ↗
          </Link>
        </div>
        <div className={styles.subToolbarControls}>
          <ThemeControls />
          <div className={styles.subToolbarSignOut}>
            <SignOutButton mode="organizer" />
          </div>
        </div>
      </div>

      {statusMessage && (
        <p className={styles.bannerSuccess} role="status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className={styles.bannerError} role="alert">
          {errorMessage}
        </p>
      )}

      <section className={styles.panel} aria-labelledby={`${baseId}-test-mail-title`}>
        <div className={styles.panelHeading}>
          <div>
            <h2 id={`${baseId}-test-mail-title`} className={styles.panelTitle}>
              Bekleyen test e-postaları
            </h2>
            <p className={styles.panelDescription}>
              Bekleyen doğrulama ve bilgilendirme kayıtlarını yalnızca yerel test kutusuna aktarır. Gerçek e-posta gönderilmez.
            </p>
          </div>
        </div>
        <div className={styles.stack}>
          {dispatchMessage && (
            <p className={styles.bannerSuccess} role="status">{dispatchMessage}</p>
          )}
          {dispatchError && (
            <p className={styles.bannerError} role="alert">{dispatchError}</p>
          )}
          <div>
            <button
              className={styles.btnSecondary}
              type="button"
              onClick={dispatchTestEmails}
              disabled={dispatchBusy}
            >
              {dispatchBusy ? 'İşleniyor…' : 'Bekleyen test e-postalarını yerel kutuya aktar'}
            </button>
          </div>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby={`${baseId}-apps-title`}>
        <div className={styles.panelHeading}>
          <div>
            <h2 id={`${baseId}-apps-title`} className={styles.panelTitle}>
              Başvurular ve belge incelemesi
            </h2>
            <p className={styles.panelDescription}>
              E-posta doğrulaması ile aktif öğrencilik belgesi incelemesi birbirinden ayrıdır.
            </p>
          </div>
          <span className={styles.countPill}>{applications.length} başvuru</span>
        </div>

        {applications.length === 0 ? (
          <div className={styles.emptyState}>
            <p className={styles.emptyStateTitle}>Henüz başvuru yok</p>
            <p className={styles.emptyStateText}>
              Bu etkinlik için başvuru geldiğinde kartlar burada listelenir. Form alanlarını ve fakülte listesini aşağıdan düzenleyebilirsin.
            </p>
          </div>
        ) : (
          <div className={styles.applicationList}>
            {applications.map(({ application, documents }) => {
              const certificate = documents.find(
                (doc) => doc.documentKind === 'student_certificate' && doc.accessible,
              );
              const isCardBusy = busyAppId === application.id;
              const noteId = `${baseId}-note-${application.id}`;
              const cardFeedback = cardMessages[application.id];

              return (
                <article className={styles.applicationCard} key={application.id}>
                  <div className={styles.applicationHeader}>
                    <div>
                      <h3 className={styles.applicationTitle}>{application.fullName}</h3>
                      <p className={styles.applicationSubtitle}>
                        Öğrenci no: {application.studentNumber} · Başvuru durumu:{' '}
                        {formatApplicationStatusTr(application.applicationStatus)}
                      </p>
                    </div>
                    <span className={studentStatusBadgeClass(application.studentStatusVerification)}>
                      {formatStudentStatusTr(application.studentStatusVerification)}
                    </span>
                  </div>

                  <dl className={styles.metaGrid}>
                    <div className={styles.metaItem}>
                      <dt>Üniversite e-postası</dt>
                      <dd>
                        {application.universityEmail}
                        <br />
                        <span className={styles.fieldHelp}>
                          {formatMailboxChannelTr(application.emailMailboxChannel)}
                        </span>
                      </dd>
                    </div>
                    <div className={styles.metaItem}>
                      <dt>E-posta doğrulama</dt>
                      <dd>{formatEmailVerificationStatusTr(application.emailVerificationStatus)}</dd>
                    </div>
                    <div className={styles.metaItem}>
                      <dt>Fakülte / bölüm</dt>
                      <dd>
                        {application.faculty}
                        <br />
                        {application.department}
                      </dd>
                    </div>
                    <div className={styles.metaItem}>
                      <dt>Sınıf / GNO</dt>
                      <dd>
                        {formatClassYearTr(application.classYear)} · {application.gpa.toFixed(2)}
                      </dd>
                    </div>
                    <div className={styles.metaItem}>
                      <dt>Kategori</dt>
                      <dd>{application.category}</dd>
                    </div>
                  </dl>

                  {application.studentStatusReviewNote && (
                    <div className={styles.noteBox}>
                      <strong>Kayıtlı inceleme notu:</strong> {application.studentStatusReviewNote}
                    </div>
                  )}

                  <div className={styles.docSection}>
                    <h4 className={styles.docSectionTitle}>Belgeler</h4>
                    {documents.length === 0 ? (
                      <p className={styles.fieldHelp}>Henüz belge yüklenmedi.</p>
                    ) : (
                      <ul className={styles.docList}>
                        {documents.map((doc) => (
                          <li className={styles.docRow} key={doc.id}>
                            <div className={styles.docInfo}>
                              <strong>{formatDocumentKindTr(doc.documentKind)}</strong>
                              <span className={styles.docFilename}>({doc.originalFilename})</span>
                              <span className={scanStatusBadgeClass(doc.scanStatus)}>
                                {formatDocumentScanStatusTr(doc.scanStatus)}
                              </span>
                            </div>
                            {doc.accessible && (
                              <a
                                className={styles.docDownloadLink}
                                href={`/api/events/${encodeURIComponent(eventSlug)}/documents/${doc.id}`}
                              >
                                PDF indir
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor={noteId}>
                      Manuel inceleme notu
                    </label>
                    <input
                      id={noteId}
                      className={styles.input}
                      maxLength={500}
                      value={notesByAppId[application.id] ?? ''}
                      onChange={(e) => {
                        const value = e.target.value;
                        setNotesByAppId((prev) => ({ ...prev, [application.id]: value }));
                        setCardMessages((prev) => {
                          if (!Object.hasOwn(prev, application.id) || prev[application.id].kind !== 'err') {
                            return prev;
                          }
                          const next = { ...prev };
                          delete next[application.id];
                          return next;
                        });
                      }}
                      placeholder="Onay veya red gerekçesi (red kararında zorunludur)"
                      disabled={isCardBusy}
                    />
                  </div>

                  {cardFeedback && (
                    <p
                      className={
                        cardFeedback.kind === 'ok' ? styles.bannerSuccess : styles.bannerError
                      }
                      role={cardFeedback.kind === 'ok' ? 'status' : 'alert'}
                    >
                      {cardFeedback.text}
                    </p>
                  )}

                  {!certificate && (
                    <p className={styles.fieldHelp}>
                      Karar vermek için taraması temiz ve erişilebilir bir öğrenci belgesi gerekir.
                    </p>
                  )}

                  <div className={styles.reviewActions}>
                    <button
                      className={styles.btnPrimary}
                      type="button"
                      disabled={busyAppId !== null || !certificate}
                      onClick={() =>
                        certificate &&
                        submitStudentStatusReview(
                          application.id,
                          certificate.id,
                          application,
                          'verified',
                        )
                      }
                    >
                      {isCardBusy ? 'Kaydediliyor…' : 'Öğrenciliği onayla'}
                    </button>
                    <button
                      className={styles.btnDanger}
                      type="button"
                      disabled={busyAppId !== null || !certificate}
                      onClick={() =>
                        certificate &&
                        submitStudentStatusReview(
                          application.id,
                          certificate.id,
                          application,
                          'rejected',
                        )
                      }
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

      <OrganizerApplicationConfigEditor eventSlug={eventSlug} initialConfig={initialConfig} />
    </div>
  );
}
