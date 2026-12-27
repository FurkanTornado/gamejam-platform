import styles from '@/app/loading.module.css';

export default function GamesLoading() {
  return (
    <main className={styles.page} aria-busy="true" aria-describedby="games-loading-message">
      <p className={styles.eyebrow}>Oyun keşfi</p>
      <h1>Oyunlar hazırlanıyor</h1>
      <p id="games-loading-message" role="status" aria-live="polite">Yayımlanmış oyunlar yükleniyor. Lütfen bekle.</p>
      <div className={styles.bar} aria-hidden="true" />
    </main>
  );
}
