'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="error-shell" role="alert">
      <span className="empty-icon" aria-hidden="true">!</span>
      <p className="eyebrow">BİR ŞEYLER TERS GİTTİ</p>
      <h1>Etkinlikleri yükleyemedik.</h1>
      <p>Biraz sonra yeniden deneyebilirsin.</p>
      <button className="hero-cta" onClick={() => reset()}>Yeniden dene</button>
    </main>
  );
}
