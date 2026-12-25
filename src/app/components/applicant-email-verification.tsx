'use client';

import { useRef, useState, type FormEvent } from 'react';
import type { ApplicationDetailView } from '@/lib/applications/types';
import { getEmailVerificationMeta, getMailboxLabel } from '@/app/components/applicant-labels';
import styles from '@/app/components/applicant.module.css';

type Props = {
  eventSlug: string;
  detail: ApplicationDetailView;
  initialVerifyToken?: string;
  onRefresh: () => Promise<void>;
};

export function ApplicantEmailVerification({
  eventSlug,
  detail,
  initialVerifyToken = '',
  onRefresh,
}: Props) {
  const [verifyToken, setVerifyToken] = useState(initialVerifyToken);
  const [tokenError, setTokenError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [busyAction, setBusyAction] = useState<'verify' | 'resend' | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const verificationMeta = getEmailVerificationMeta(detail.application.emailVerificationStatus);
  const isVerified = detail.application.emailVerificationStatus === 'verified';
  const mailboxLabel = getMailboxLabel(detail.application.emailMailboxChannel);

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage('');
    const trimmed = verifyToken.trim();
    if (!trimmed) {
      setTokenError('Doğrulama kodunu girin.');
      inputRef.current?.focus();
      return;
    }
    if (!/^[a-fA-F0-9]{48}$/.test(trimmed)) {
      setTokenError('Doğrulama kodu 48 karakterlik harf ve rakamlardan oluşmalıdır.');
      inputRef.current?.focus();
      return;
    }

    setTokenError('');
    setBusyAction('verify');
    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/verify-email`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: trimmed }),
        },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setTokenError(payload.error?.message ?? 'E-posta adresi doğrulanamadı.');
        inputRef.current?.focus();
        return;
      }
      setVerifyToken('');
      setStatusMessage(
        'E-posta adresiniz doğrulandı. Aktif öğrencilik kontrolü için e-Devlet öğrenci belgenizi ayrıca yüklemelisiniz.',
      );
      await onRefresh();
    } catch {
      setTokenError('Doğrulama isteği tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.');
      inputRef.current?.focus();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResend() {
    setStatusMessage('');
    setTokenError('');
    setBusyAction('resend');
    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/verify-email/resend`,
        { method: 'POST' },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setTokenError(payload.error?.message ?? 'Yeni doğrulama kodu oluşturulamadı.');
        return;
      }
      setStatusMessage(
        'Yeni tek kullanımlık doğrulama kaydı oluşturuldu. Bu ortamda dış e-posta gönderimi yapılmaz; yeni kodu yukarıdaki alana girerek adresinizi onaylayabilirsiniz.',
      );
      await onRefresh();
    } catch {
      setTokenError('Yeniden oluşturma isteği tamamlanamadı. Lütfen tekrar deneyin.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <section
      id="eposta-dogrulama"
      className={styles.card}
      aria-labelledby="eposta-dogrulama-baslik"
    >
      <div className={styles.cardHeader}>
        <div>
          <h2 id="eposta-dogrulama-baslik" className={styles.cardTitle}>
            E-posta Doğrulaması
          </h2>
          <p className={styles.cardSubtitle}>
            Bağlı adres: <strong>{detail.application.universityEmail}</strong> · {mailboxLabel}
          </p>
        </div>
        <span className={`${styles.badge} ${styles[`badge_${verificationMeta.tone}`]}`}>
          {verificationMeta.label}
        </span>
      </div>

      {statusMessage && !isVerified && (
        <div className={`${styles.notice} ${styles.notice_success}`} role="status">
          <p className={styles.noticeText}>{statusMessage}</p>
        </div>
      )}

      {isVerified ? (
        <div className={`${styles.notice} ${styles.notice_success}`} role="status">
          <p className={styles.noticeTitle}>E-posta adresiniz onaylandı.</p>
          <p className={styles.noticeText}>
            {statusMessage ||
              'Bu adım aktif öğrencilik onayının yerine geçmez; e-Devlet öğrenci belgeniz ayrı olarak incelenir.'}
          </p>
        </div>
      ) : (
        <form className={styles.verifyForm} onSubmit={handleVerify} noValidate>
          <p className={styles.fieldHint}>
            Doğrulama kodu tek kullanımlıktır ve yalnızca bu başvuruda kayıtlı e-posta adresine
            bağlıdır. Bu ortamda canlı e-posta gönderimi yapılmaz; doğrulama kaydı uygulama içinde
            tutulur.
          </p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="verify-token-input">
              Tek kullanımlık doğrulama kodu
              <span className={styles.requiredMark} aria-hidden="true">
                *
              </span>
            </label>
            <input
              ref={inputRef}
              id="verify-token-input"
              className={`${styles.control}${tokenError ? ` ${styles.controlInvalid}` : ''}`}
              value={verifyToken}
              onChange={(e) => {
                setVerifyToken(e.target.value);
                if (tokenError) setTokenError('');
              }}
              placeholder="48 karakterlik doğrulama kodunu yapıştırın"
              autoComplete="one-time-code"
              aria-required="true"
              aria-invalid={Boolean(tokenError)}
              aria-describedby={tokenError ? 'verify-token-error' : 'verify-token-hint'}
              disabled={busyAction !== null}
            />
            <p id="verify-token-hint" className={styles.fieldHint}>
              Bağlantı üzerinden geldiyseniz kod otomatik doldurulur.
            </p>
            {tokenError && (
              <p id="verify-token-error" className={styles.fieldError} role="alert">
                {tokenError}
              </p>
            )}
          </div>

          <div className={styles.verifyActions}>
            <button
              className={styles.btnPrimary}
              type="submit"
              disabled={busyAction !== null}
            >
              {busyAction === 'verify' ? 'Doğrulanıyor…' : 'E-postayı doğrula'}
            </button>
            <button
              className={styles.btnSecondary}
              type="button"
              onClick={handleResend}
              disabled={busyAction !== null}
            >
              {busyAction === 'resend' ? 'Oluşturuluyor…' : 'Yeni doğrulama kodu oluştur'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
