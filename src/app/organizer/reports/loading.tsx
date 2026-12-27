import { OrganizerHeader } from '@/app/components/organizer-header';
import styles from '@/app/loading.module.css';

export default function OrganizerReportsLoading() {
  return (
    <>
      <OrganizerHeader authenticated />
      <main className={styles.page} aria-busy="true" aria-describedby="reports-loading-message">
        <p className={styles.eyebrow}>Organizatör alanı</p>
        <h1>Raporlar hazırlanıyor</h1>
        <p id="reports-loading-message" role="status" aria-live="polite">Etkinlik raporları yükleniyor. Lütfen bekle.</p>
        <div className={styles.bar} aria-hidden="true" />
      </main>
    </>
  );
}
