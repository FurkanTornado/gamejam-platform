'use client';

import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { PublicDemoAccount } from '@/lib/auth/demo-accounts';
import { getSignInReturnTo } from '@/lib/auth/sign-in-destination.mjs';
import styles from '@/app/components/organizer-screens.module.css';

type ApplicantSignInSection =
  | 'apply'
  | 'participation'
  | 'training'
  | 'payouts'
  | 'team'
  | 'support'
  | 'announcements'
  | 'social'
  | 'jury'
  | 'vote'
  | 'results'
  | 'certificates';

export type OrganizerSignInFormClientProps = (
  | { mode?: 'organizer' }
  | { mode: 'general'; returnTo: '/sign-in' | '/submit' }
  | { mode: 'applicant'; eventSlug: string; section?: ApplicantSignInSection }
) & {
  demoAccounts: PublicDemoAccount[];
  readOnly: boolean;
};

export function OrganizerSignInFormClient(props: OrganizerSignInFormClientProps) {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();
  const demoHeadingId = useId();
  const demoHintId = useId();
  const demoErrorId = useId();
  const [message, setMessage] = useState('');
  const [demoMessage, setDemoMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyDemoKey, setBusyDemoKey] = useState<string | null>(null);
  const isBusy = busy || busyDemoKey !== null;
  const mode = props.mode ?? 'organizer';
  const returnTo = props.mode === 'applicant'
    ? getSignInReturnTo('applicant', props.eventSlug, props.section ?? 'apply')
    : props.mode === 'general'
      ? props.returnTo
      : getSignInReturnTo('organizer');

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) return;
    setBusy(true);
    setMessage('');
    setDemoMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password'),
          callbackURL: returnTo,
        }),
      });
      if (!response.ok) {
        setMessage('Giriş yapılamadı. E-posta ve parolayı kontrol edin; hesabın etkin olması gerekir.');
        return;
      }
      router.replace(returnTo);
      router.refresh();
    } catch {
      setMessage('Giriş isteği tamamlanamadı. Yerel uygulama bağlantısını kontrol edin.');
    } finally {
      setBusy(false);
    }
  }

  async function signInWithDemo(key: string) {
    if (isBusy) return;
    setBusyDemoKey(key);
    setDemoMessage('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/demo-sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      const data = await response.json().catch(() => null) as {
        redirectTo?: unknown;
        error?: { message?: unknown };
      } | null;
      if (!response.ok) {
        const serverMessage = typeof data?.error?.message === 'string' && data.error.message.trim()
          ? data.error.message
          : 'Demo hesabı ile giriş yapılamadı.';
        setDemoMessage(serverMessage);
        return;
      }
      const target = typeof data?.redirectTo === 'string'
        && data.redirectTo.startsWith('/')
        && !data.redirectTo.startsWith('//')
        ? data.redirectTo
        : returnTo;
      router.replace(target);
      router.refresh();
    } catch {
      setDemoMessage('Demo giriş isteği tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.');
    } finally {
      setBusyDemoKey(null);
    }
  }

  const hasDemoAccounts = props.demoAccounts.length > 0;

  return (
    <>
      {hasDemoAccounts && (
        <section
          className={styles.demoPicker}
          aria-labelledby={demoHeadingId}
          aria-describedby={demoMessage ? `${demoHintId} ${demoErrorId}` : demoHintId}
        >
          <h2 id={demoHeadingId} className={styles.demoPickerHeading}>Hazır hesapla dene</h2>
          <p id={demoHintId} className={styles.demoPickerHint}>
            Parola yazmadan bir demo rolü seçerek ilgili ekranı açabilirsiniz.
          </p>
          <div className={styles.demoPickerList}>
            {props.demoAccounts.map((account) => {
              const isCurrent = busyDemoKey === account.key;
              return (
                <button
                  key={account.key}
                  type="button"
                  className={styles.demoAccountButton}
                  disabled={isBusy}
                  aria-busy={isCurrent || undefined}
                  onClick={() => signInWithDemo(account.key)}
                >
                  <span className={styles.demoAccountText}>
                    <span className={styles.demoAccountRole}>{account.label}</span>
                    <span className={styles.demoAccountDesc}> — {account.description}</span>
                  </span>
                  <span className={styles.demoAccountAction} aria-hidden="true">
                    {isCurrent ? 'Giriş…' : 'Gir →'}
                  </span>
                </button>
              );
            })}
          </div>
          {demoMessage && (
            <p id={demoErrorId} className={`form-message ${styles.bannerError}`} role="alert">
              {demoMessage}
            </p>
          )}
        </section>
      )}
      {hasDemoAccounts && !props.readOnly && (
        <p className={styles.demoDividerLabel}>Veya e-posta ve parolayla giriş yap</p>
      )}
      {!props.readOnly && <form
        className={`organizer-sign-in ${styles.signInForm}`}
        onSubmit={signIn}
        aria-describedby={message ? errorId : undefined}
      >
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={emailId}>E-posta</label>
          <input
            id={emailId}
            className={styles.input}
            name="email"
            type="email"
            autoComplete="username"
            required
            disabled={isBusy}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={passwordId}>Parola</label>
          <input
            id={passwordId}
            className={styles.input}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            disabled={isBusy}
          />
        </div>
        {message && (
          <p id={errorId} className={`form-message ${styles.bannerError}`} role="alert">
            {message}
          </p>
        )}
        <button className={`hero-cta ${styles.btnPrimary} ${styles.signInSubmit}`} type="submit" disabled={isBusy}>
          {busy ? 'Giriş yapılıyor…' : mode === 'applicant' ? 'Başvuru sahibi olarak giriş yap' : mode === 'general' ? 'Giriş yap' : 'Organizatör olarak giriş yap'}
        </button>
      </form>}
    </>
  );
}
