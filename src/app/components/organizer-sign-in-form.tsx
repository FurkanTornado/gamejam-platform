'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function OrganizerSignInForm() {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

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
          callbackURL: '/organizer/events',
        }),
      });
      if (!response.ok) {
        setMessage('Giriş yapılamadı. E-posta ve parolayı kontrol edin; hesabın etkin olması gerekir.');
        return;
      }
      router.replace('/organizer/events');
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
      <button className="hero-cta" type="submit" disabled={busy}>{busy ? 'Giriş yapılıyor…' : 'Organizatör olarak giriş yap'}</button>
    </form>
  );
}
