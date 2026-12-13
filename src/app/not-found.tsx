import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="error-shell" role="status">
      <span className="empty-icon" aria-hidden="true">?</span>
      <p className="eyebrow">ETKİNLİK BULUNAMADI</p>
      <h1>Bu etkinlik burada yok.</h1>
      <p>Etkinlik kaldırılmış veya ziyaretçilere açık olmayabilir.</p>
      <Link className="hero-cta" href="/">Yayındaki etkinliklere dön</Link>
    </main>
  );
}
