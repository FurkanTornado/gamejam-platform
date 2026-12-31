import Link from 'next/link';
import { SiteHeader } from '@/app/components/site-header';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

const demoRoles = [
  ['Organizatör', 'Etkinlik, başvuru, takım, yayın, sonuç, bütçe ve raporları yönet.', '/organizer/events'],
  ['Eğitmen', 'Eğitim oturumlarını, yoklamayı ve hakedişleri dene.', '/events/demo-yarismasi-suruyor/training'],
  ['Jüri', 'Oyunu açıp puanlama akışını tamamla.', '/events/demo-yarismasi-suruyor/jury'],
  ['Katılımcı 1', 'Takım profili, oyun teslimi ve duyuru akışını dene.', '/events/demo-yarismasi-suruyor/team'],
  ['Katılımcı 2', 'Başka takıma oy verme ve arşiv belgelerini dene.', '/events/demo-yarismasi-suruyor/team'],
  ['Katılımcı 3', 'Sosyal alanı ve arşiv takım sayfalarını dene.', '/events/demo-yarismasi-suruyor/team'],
  ['Aday', 'Başvuru, belge yükleme ve e-posta doğrulamasını dene.', '/events/demo-basvuru-acik/apply'],
];

export default function TeacherWelcomePage() {
  if (!isDemoTeacherMode()) notFound();
  return (
    <>
      <SiteHeader />
      <main id="icerik" className="site-shell" tabIndex={-1}>
        <section className="management-panel" style={{ maxWidth: 920, margin: '48px auto' }}>
          <p className="eyebrow">Hoca demosu</p>
          <h1>Hoş geldin</h1>
          <p>Bir rol seçerek platformu deneyebilirsin. Rol değiştirince önceki oturum kapanır ve yeni rolün başlangıç sayfası açılır.</p>
          <ol>
            <li>Aday olarak başvuru yap, belge ekle ve demo e-postasındaki bağlantıyla doğrula.</li>
            <li>Organizatör olarak başvuruyu incele, kabul et; ardından eğitmenle yoklama ve hakedişi dene.</li>
            <li>Takım ve oyun oluştur, yayınla; jüri puanlaması ile katılımcı oyunu tamamla.</li>
            <li>Sonuç, sertifika, duyuru, sosyal alan, sponsor/bütçe ve raporları dene.</li>
          </ol>
          <h2>Roller</h2>
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,260px),1fr))' }}>
            {demoRoles.map(([label, description, href]) => (
              <li key={label} style={{ padding: 18, border: '1px solid var(--border-subtle)', borderRadius: 16, background: 'var(--surface-card)' }}>
                <h3>{label}</h3><p>{description}</p><p>Başlangıç: <Link href={href}>{href}</Link></p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
