import styles from '@/app/loading.module.css';

export default function ApplicationLoading() {
  return (
    <main className={styles.page} aria-busy="true" aria-describedby="application-loading-message">
      <p className={styles.eyebrow}>Katılımcı alanı</p>
      <h1>Başvuru alanı hazırlanıyor</h1>
      <p id="application-loading-message" role="status" aria-live="polite">Etkinlik bilgileri yükleniyor. Lütfen bekle.</p>
      <div className={styles.bar} aria-hidden="true" />
    </main>
  );
}
