import type { OutboxMessageSummary } from '@/lib/applications/types';
import {
  formatTrDateTime,
  getMailboxLabel,
  getNotificationStatusMeta,
  getNotificationTypeLabel,
} from '@/app/components/applicant-labels';
import styles from '@/app/components/applicant.module.css';

type Props = {
  messages: OutboxMessageSummary[];
};

export function ApplicantNotifications({ messages }: Props) {
  return (
    <section className={styles.card} aria-labelledby="bildirimler-baslik">
      <div className={styles.cardHeader}>
        <div>
          <h2 id="bildirimler-baslik" className={styles.cardTitle}>
            Bildirim Geçmişi
          </h2>
          <p className={styles.cardSubtitle}>
            Başvurunuzla ilgili oluşturulan bildirim kayıtları aşağıda listelenir. Bu ortamda dış
            e-posta gönderimi yapılmaz; kayıtlar uygulama içinde tutulur.
          </p>
        </div>
      </div>

      {messages.length === 0 ? (
        <p className={styles.emptyState}>Henüz bir bildirim kaydı bulunmuyor.</p>
      ) : (
        <ul className={styles.notificationList}>
          {messages.map((msg) => {
            const statusMeta = getNotificationStatusMeta(msg.status);
            const createdLabel = formatTrDateTime(msg.createdAt);
            return (
              <li key={msg.id} className={styles.notificationItem}>
                <div className={styles.notificationMain}>
                  <p className={styles.notificationTitle}>
                    {getNotificationTypeLabel(msg.messageType)}
                  </p>
                  <p className={styles.notificationMeta}>
                    {msg.recipientEmail} · {getMailboxLabel(msg.mailboxChannel)}
                    {createdLabel ? ` · ${createdLabel}` : ''}
                  </p>
                </div>
                <span className={`${styles.badge} ${styles[`badge_${statusMeta.tone}`]}`}>
                  {statusMeta.label}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
