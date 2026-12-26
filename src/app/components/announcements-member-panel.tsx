'use client';

import { useState } from 'react';
import {
  ANNOUNCEMENT_ROLE_LABELS,
  formatIstanbulDateTime,
  type MemberAnnouncementItem,
} from '@/lib/announcements/announcement-types';
import styles from '@/app/components/community-budget.module.css';

type Props = {
  slug: string;
  eventName: string;
  initialItems: MemberAnnouncementItem[];
  initialUnreadCount: number;
};

export function AnnouncementsMemberPanel({
  slug,
  eventName,
  initialItems,
  initialUnreadCount,
}: Props) {
  const [items, setItems] = useState(initialItems);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function refresh() {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      throw new Error(json?.error?.message || 'Duyurular yenilenemedi.');
    }
    const data = await res.json();
    setItems(data.items ?? []);
    setUnreadCount(data.unreadCount ?? 0);
  }

  async function markRead(id: string) {
    setError('');
    setSuccess('');
    setBusyId(id);
    try {
      const res = await fetch(
        `/api/events/${encodeURIComponent(slug)}/announcements/${encodeURIComponent(id)}`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error?.message || 'Okundu işaretlenemedi.');
      }
      await refresh();
      setSuccess('Duyuru okundu olarak işaretlendi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    setError('');
    setSuccess('');
    setBusyAll(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'mark_all_read' }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error?.message || 'Duyurular işaretlenemedi.');
      }
      await refresh();
      setSuccess('Tüm duyurular okundu olarak işaretlendi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusyAll(false);
    }
  }

  return (
    <div className={styles.pageWrap}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.pageTitle}>Duyurular ve bildirimler</h1>
          <p className={styles.pageLead}>
            {eventName} için rolünüze gönderilmiş güncel duyurular.
          </p>
        </div>
        <div className={styles.actions}>
          <span className={`${styles.badge} ${unreadCount > 0 ? styles.badgeAccent : ''}`} role="status">
            {unreadCount} okunmamış
          </span>
          {unreadCount > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={markAllRead}
              disabled={busyAll}
            >
              {busyAll ? 'İşaretleniyor...' : 'Tümünü okundu işaretle'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.noticeSuccess} role="status">
          {success}
        </p>
      )}

      <section className={styles.panel} aria-label="Duyuru listesi">
        {items.length === 0 ? (
          <p className={styles.emptyState}>
            Rolünüz için yayımlanmış bir duyuru bulunmuyor.
          </p>
        ) : (
          <div className={styles.cardList}>
            {items.map((item) => (
              <article
                key={item.id}
                className={`${styles.card} ${!item.isRead ? styles.cardUnread : ''}`}
              >
                <div className={styles.headerRow}>
                  <h2 className={styles.subTitle}>{item.title}</h2>
                  {item.isRead ? (
                    <span className={`${styles.badge} ${styles.badgeLive}`}>Okundu</span>
                  ) : (
                    <span className={`${styles.badge} ${styles.badgeAccent}`}>Yeni</span>
                  )}
                </div>
                <div className={styles.metaRow}>
                  <time dateTime={item.publishedAt}>{formatIstanbulDateTime(item.publishedAt)}</time>
                  <span>
                    Hedef:{' '}
                    {item.targetRoles
                      .map((role) => ANNOUNCEMENT_ROLE_LABELS[role] ?? role)
                      .join(', ')}
                  </span>
                </div>
                <p className={styles.bodyText}>{item.body}</p>
                {!item.isRead && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => markRead(item.id)}
                      disabled={busyId === item.id}
                    >
                      {busyId === item.id ? 'Kaydediliyor...' : 'Okundu işaretle'}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
