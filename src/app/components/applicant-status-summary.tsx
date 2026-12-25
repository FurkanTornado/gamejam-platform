import Link from 'next/link';
import type { ApplicationDetailView } from '@/lib/applications/types';
import {
  getActiveStepIndex,
  getApplicationStatusMeta,
  getEmailVerificationMeta,
  getMailboxLabel,
  getMailboxNote,
  getNextStepInfo,
  getResultMeta,
  getStudentStatusMeta,
  type StatusTone,
} from '@/app/components/applicant-labels';
import styles from '@/app/components/applicant.module.css';

type Props = {
  eventSlug: string;
  detail: ApplicationDetailView | null;
  registrationOpen: boolean;
};

function badgeClass(tone: StatusTone): string {
  return `${styles.badge} ${styles[`badge_${tone}`]}`;
}

function noticeClass(tone: StatusTone): string {
  return `${styles.notice} ${styles[`notice_${tone}`]}`;
}

export function ApplicantStatusSummary({ eventSlug, detail, registrationOpen }: Props) {
  const activeStep = getActiveStepIndex(detail);
  const nextStep = getNextStepInfo(detail, eventSlug, registrationOpen);
  const studentCert = detail?.documents.find((doc) => doc.documentKind === 'student_certificate') ?? null;

  const steps = detail
    ? [
        {
          name: 'Başvuru',
          meta: getApplicationStatusMeta(detail.application.applicationStatus),
        },
        {
          name: 'E-posta doğrulaması',
          meta: getEmailVerificationMeta(detail.application.emailVerificationStatus),
        },
        {
          name: 'Öğrenci belgesi',
          meta: getStudentStatusMeta(
            detail.application.studentStatusVerification,
            Boolean(studentCert),
            studentCert?.scanStatus,
          ),
        },
        {
          name: 'Sonuç',
          meta: getResultMeta(detail.application.applicationStatus),
        },
      ]
    : [
        { name: 'Başvuru', meta: { label: 'Henüz oluşturulmadı', tone: 'neutral' as StatusTone } },
        { name: 'E-posta doğrulaması', meta: { label: 'Başvuru sonrası', tone: 'neutral' as StatusTone } },
        { name: 'Öğrenci belgesi', meta: { label: 'Başvuru sonrası', tone: 'neutral' as StatusTone } },
        { name: 'Sonuç', meta: { label: 'Bekleniyor', tone: 'neutral' as StatusTone } },
      ];

  const participationHref = `/events/${encodeURIComponent(eventSlug)}/participation`;
  const showParticipationLink =
    detail !== null &&
    (detail.application.applicationStatus === 'accepted' ||
      detail.application.applicationStatus === 'waitlisted');

  return (
    <section className={styles.card} aria-labelledby="durum-ozeti-baslik">
      <div className={styles.cardHeader}>
        <div>
          <h2 id="durum-ozeti-baslik" className={styles.cardTitle}>
            Başvuru Durumu
          </h2>
          <p className={styles.cardSubtitle}>
            Başvuru sürecinizdeki dört adımın güncel durumunu aşağıdan takip edebilirsiniz.
          </p>
        </div>
        {showParticipationLink && (
          <Link className={`${styles.btnSecondary} ${styles.btnSmall}`} href={participationHref}>
            Katılım davetim
          </Link>
        )}
      </div>

      <ol className={styles.stepper} aria-label="Başvuru süreci adımları">
        {steps.map((step, index) => {
          const isCurrent = index === activeStep;
          return (
            <li
              key={step.name}
              className={`${styles.stepItem}${isCurrent ? ` ${styles.stepItemCurrent}` : ''}`}
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span className={styles.stepIndex}>Adım {index + 1} / 4</span>
              <p className={styles.stepName}>{step.name}</p>
              <div className={styles.stepStatus}>
                <span className={badgeClass(step.meta.tone)}>{step.meta.label}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <div className={`${noticeClass(nextStep.tone)} ${styles.nextStepBox}`} role="status">
        <p className={styles.noticeTitle}>Sıradaki adım: {nextStep.title}</p>
        <p className={styles.noticeText}>{nextStep.description}</p>
        {nextStep.actionHref && nextStep.actionLabel && (
          <div className={styles.noticeActions}>
            {nextStep.actionHref.startsWith('#') ? (
              <a className={`${styles.btnSecondary} ${styles.btnSmall}`} href={nextStep.actionHref}>
                {nextStep.actionLabel}
              </a>
            ) : (
              <Link className={`${styles.btnPrimary} ${styles.btnSmall}`} href={nextStep.actionHref}>
                {nextStep.actionLabel}
              </Link>
            )}
          </div>
        )}
      </div>

      {detail && (
        <div className={styles.infoList}>
          <p className={styles.infoRow}>
            <strong>Bağlı posta kutusu:</strong> {getMailboxLabel(detail.mailboxInfo.channel)}
            {detail.mailboxInfo.portalUrl && (
              <>
                {' '}
                (
                <a className={styles.inlineLink} href={detail.mailboxInfo.portalUrl} rel="noreferrer">
                  {detail.mailboxInfo.portalUrl}
                </a>
                )
              </>
            )}
            {' — '}
            {getMailboxNote(detail.mailboxInfo.channel)}
          </p>
          {detail.application.studentStatusReviewNote && (
            <p className={styles.infoRow}>
              <strong>Öğrenci belgesi inceleme notu:</strong>{' '}
              {detail.application.studentStatusReviewNote}
            </p>
          )}
          {detail.application.resultSummary && (
            <p className={styles.infoRow}>
              <strong>Sonuç açıklaması:</strong> {detail.application.resultSummary}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
