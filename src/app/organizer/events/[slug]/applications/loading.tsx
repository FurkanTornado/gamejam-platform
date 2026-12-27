import { OrganizerHeader } from '@/app/components/organizer-header';
import styles from '@/app/loading.module.css';

export default function ApplicationsLoading() {
  return (
    <>
      <OrganizerHeader authenticated />
      <main className={styles.page} aria-busy="true" aria-describedby="organizer-applications-loading-message">
        <p className={styles.eyebrow}>Organizatör alanı</p>
        <h1>Başvurular hazırlanıyor</h1>
        <p id="organizer-applications-loading-message" role="status" aria-live="polite">Başvuru bilgileri yükleniyor. Lütfen bekle.</p>
        <div className={styles.bar} aria-hidden="true" />
      </main>
    </>
  );
}
