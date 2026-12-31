'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSignInReturnTo } from '@/lib/auth/sign-in-destination.mjs';

type SignOutButtonProps =
  | { mode: 'applicant'; eventSlug: string }
  | { mode: 'organizer' };

export function SignOutButton(props: SignOutButtonProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const returnTo = props.mode === 'applicant'
    ? getSignInReturnTo('applicant', props.eventSlug)
    : getSignInReturnTo('organizer');

  async function signOut() {
    setBusy(true);
    setMessage('');

    try {
      const response = await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        credentials: 'same-origin',
      });

      if (!response.ok) {
        setMessage('Çıkış yapılamadı. Lütfen tekrar deneyin.');
        return;
      }

      if (document.documentElement.dataset.teacherDemo === 'true') {
        const gateResponse = await fetch('/__teacher/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
          credentials: 'same-origin',
        });
        if (!gateResponse.ok) {
          setMessage('Uygulama oturumu kapandı, hoca oturumu kapatılamadı. Tekrar deneyin.');
          return;
        }
        window.location.assign('/');
        return;
      }

      router.replace(returnTo);
      router.refresh();
    } catch {
      setMessage('Çıkış isteği tamamlanamadı. Yerel uygulama bağlantısını kontrol edin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sign-out-control">
      <button
        className="nav-link sign-out-button"
        type="button"
        onClick={signOut}
        disabled={busy}
      >
        {busy ? 'Çıkış yapılıyor…' : 'Çıkış yap'}
      </button>
      {message && <p className="form-message" role="alert">{message}</p>}
    </div>
  );
}
