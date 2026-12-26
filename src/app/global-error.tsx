'use client';

import { useEffect } from 'react';

type GlobalErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

export default function GlobalError({ error, retry }: GlobalErrorProps) {
  useEffect(() => {
    if (error.digest) console.error('Uygulama hatası', error.digest);
  }, [error]);

  return (
    <html lang="tr">
      <body style={{ margin: 0, background: '#f5f7fb', color: '#17213d', fontFamily: 'system-ui, sans-serif' }}>
        <main style={{ boxSizing: 'border-box', maxWidth: 720, margin: '12vh auto', padding: 32 }} role="alert">
          <p style={{ color: '#58647a', fontWeight: 700 }}>Game Jam Platform</p>
          <h1 style={{ fontSize: 'clamp(2rem, 6vw, 3.5rem)', lineHeight: 1.1 }}>Bir sorun oluştu.</h1>
          <p style={{ color: '#58647a', lineHeight: 1.7 }}>
            Sayfa şu anda açılamıyor. Biraz sonra yeniden deneyebilirsin.
          </p>
          <button
            type="button"
            onClick={retry}
            style={{ border: 0, borderRadius: 999, padding: '12px 20px', background: '#263e82', color: '#fff', font: 'inherit', fontWeight: 700, cursor: 'pointer' }}
          >
            Yeniden dene
          </button>
        </main>
      </body>
    </html>
  );
}
