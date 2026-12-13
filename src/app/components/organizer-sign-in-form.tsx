'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { getSignInReturnTo } from '@/lib/auth/sign-in-destination.mjs';

type OrganizerSignInFormProps =
  | { mode?: 'organizer' }
  | { mode: 'applicant'; eventSlug: string };

export function OrganizerSignInForm(props: OrganizerSignInFormProps) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const mode = props.mode ?? 'organizer';
  const returnTo = props.mode === 'applicant'
    ? getSignInReturnTo('applicant', props.eventSlug)
    : getSignInReturnTo('organizer');

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    <form className="organizer-sign-in" onSubmit={signIn}>
      <label>E-posta<input name="email" type="email" autoComplete="username" required /></label>
      <label>Parola<input name="password" type="password" autoComplete="current-password" required /></label>
      {message && <p className="form-message" role="status">{message}</p>}
      <button className="hero-cta" type="submit" disabled={busy}>
        {busy ? 'Giriş yapılıyor…' : mode === 'applicant' ? 'Başvuru sahibi olarak giriş yap' : 'Organizatör olarak giriş yap'}
      </button>
    </form>
  );
}
