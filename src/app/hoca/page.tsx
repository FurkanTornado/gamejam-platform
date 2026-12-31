import { SiteHeader } from '@/app/components/site-header';
import { TeacherRoleStart } from '@/app/components/teacher-role-start';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

const demoRoles = [
  ['organizer', 'Organizatör', 'Etkinlik, başvuru, takım, yayın, sonuç, bütçe ve raporları yönet.'],
  ['instructor', 'Eğitmen', 'Eğitim oturumlarını, yoklamayı ve hakedişleri dene.'],
  ['jury', 'Jüri', 'Oyunu açıp puanlama akışını tamamla.'],
  ['participant', 'Katılımcı 1', 'Takım profili, oyun teslimi ve duyuru akışını dene.'],
  ['participant-2', 'Katılımcı 2', 'Başka takıma oy verme ve arşiv belgelerini dene.'],
  ['participant-3', 'Katılımcı 3', 'Sosyal alanı ve arşiv takım sayfalarını dene.'],
  ['applicant', 'Aday', 'Başvuru, belge yükleme ve e-posta doğrulamasını dene.'],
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
            {demoRoles.map(([roleKey, label, description]) => (
              <li key={roleKey} style={{ padding: 18, border: '1px solid var(--border-subtle)', borderRadius: 16, background: 'var(--surface-card)' }}>
                <h3>{label}</h3><p>{description}</p><TeacherRoleStart roleKey={roleKey} label={label} />
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
