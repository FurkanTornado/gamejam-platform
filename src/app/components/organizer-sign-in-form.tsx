'use client';

import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { getSignInReturnTo } from '@/lib/auth/sign-in-destination.mjs';
import styles from '@/app/components/organizer-screens.module.css';

type ApplicantSignInSection = 'apply' | 'participation' | 'training' | 'payouts' | 'team' | 'support' | 'announcements' | 'social';

type OrganizerSignInFormProps =
  | { mode?: 'organizer' }
  | { mode: 'applicant'; eventSlug: string; section?: ApplicantSignInSection };

export function OrganizerSignInForm(props: OrganizerSignInFormProps) {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const mode = props.mode ?? 'organizer';
  const returnTo = props.mode === 'applicant'
    ? getSignInReturnTo('applicant', props.eventSlug, props.section ?? 'apply')
    : getSignInReturnTo('organizer');

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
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

  return (
    <form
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
          disabled={busy}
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
          disabled={busy}
        />
      </div>
      {message && (
        <p id={errorId} className={`form-message ${styles.bannerError}`} role="alert">
          {message}
        </p>
      )}
      <button className={`hero-cta ${styles.btnPrimary} ${styles.signInSubmit}`} type="submit" disabled={busy}>
        {busy ? 'Giriş yapılıyor…' : mode === 'applicant' ? 'Başvuru sahibi olarak giriş yap' : 'Organizatör olarak giriş yap'}
      </button>
    </form>
  );
}
