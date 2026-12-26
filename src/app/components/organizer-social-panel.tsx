'use client';

import { useState } from 'react';
import type { SocialPostDto } from '@/lib/social/social-repository';
import styles from '@/app/components/community-budget.module.css';

type ReportRow = {
  id: string;
  targetType: 'post' | 'comment';
  targetId: string;
  reporterName: string;
  reason: string;
  status: 'open' | 'reviewed' | 'dismissed';
  resolutionNote: string;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

type HistoryRow = {
  id: string;
  targetType: string;
  targetId: string;
  action: string;
  actorName: string;
  reason: string;
  createdAt: string;
};

type DashboardData = {
  event: { id: string; slug: string; name: string };
  posts: SocialPostDto[];
  reports: ReportRow[];
  reportsTruncated?: boolean;
  history: HistoryRow[];
  historyTruncated?: boolean;
};

const ACTION_LABELS: Record<string, string> = {
  hidden: 'Gizlendi',
  restored: 'Geri açıldı',
  report_reviewed: 'Bildirim incelendi',
  report_dismissed: 'Bildirim reddedildi',
  post_deleted: 'Paylaşım silindi',
  comment_deleted: 'Yorum silindi',
};

const TARGET_LABELS: Record<string, string> = { post: 'Paylaşım', comment: 'Yorum', report: 'Bildirim' };

export function OrganizerSocialPanel({ slug, initial }: { slug: string; initial: DashboardData }) {
  const [data, setData] = useState(initial);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [reportNotes, setReportNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/reports`, {
      cache: 'no-store',
    });
    if (res.ok) setData(await res.json());
  }

  async function moderate(
    targetType: 'post' | 'comment',
    targetId: string,
    action: 'hide' | 'restore',
  ) {
    const key = `${targetType}:${targetId}`;
    const reason = (reasons[key] ?? '').trim();
    if (!reason) {
      setError('Gizleme veya geri açma için gerekçe yazmalısınız.');
      return;
    }
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const path =
        targetType === 'post'
          ? `/api/events/${encodeURIComponent(slug)}/social/posts/${encodeURIComponent(targetId)}`
          : `/api/events/${encodeURIComponent(slug)}/social/comments/${encodeURIComponent(targetId)}`;
      const res = await fetch(path, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, reason }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Moderasyon işlemi başarısız.');
      setReasons((prev) => ({ ...prev, [key]: '' }));
      await refresh();
      setSuccess(action === 'hide' ? 'İçerik gizlendi.' : 'İçerik geri açıldı.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function resolveReport(reportId: string, decision: 'reviewed' | 'dismissed') {
    const note = (reportNotes[reportId] ?? '').trim();
    if (!note) {
      setError('Bildirimi sonuçlandırmak için inceleme notu yazmalısınız.');
      return;
    }
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(
        `/api/events/${encodeURIComponent(slug)}/social/reports/${encodeURIComponent(reportId)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision, note }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Bildirim güncellenemedi.');
      setReportNotes((prev) => ({ ...prev, [reportId]: '' }));
      await refresh();
      setSuccess('Bildirim sonuçlandırıldı.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.pageWrap}>
      <div>
        <h1 className={styles.pageTitle}>Sosyal alan moderasyonu</h1>
        <p className={styles.pageLead}>
          {data.event.name} · İçerik bildirimlerini inceleyin, gerekçeyle gizleyin veya geri açın.
        </p>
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

      <section className={styles.panel} aria-labelledby="reports-title">
        <h2 id="reports-title" className={styles.panelTitle}>İçerik bildirimleri</h2>
        <p className={styles.emptyState}>
          {data.reportsTruncated
            ? `En yeni 100 bildirim gösteriliyor; ${data.reports.length} kayıt listede.`
            : `${data.reports.length} bildirim gösteriliyor.`}
        </p>
        {data.reports.length === 0 ? (
          <p className={styles.emptyState}>Açık veya geçmiş içerik bildirimi yok.</p>
        ) : (
          <div className={styles.cardList}>
            {data.reports.map((report) => (
              <article key={report.id} className={styles.card}>
                <div className={styles.headerRow}>
                  <strong>
                    {report.targetType === 'post' ? 'Paylaşım' : 'Yorum'} #{report.targetId}
                  </strong>
                  <span
                    className={`${styles.badge} ${
                      report.status === 'open' ? styles.badgeDraft : styles.badgeLive
                    }`}
                  >
                    {report.status === 'open'
                      ? 'Açık'
                      : report.status === 'reviewed'
                        ? 'İncelendi'
                        : 'Reddedildi'}
                  </span>
                </div>
                <div className={styles.metaRow}>
                  <span>Bildiren: {report.reporterName}</span>
                  <time dateTime={report.createdAt}>
                    {new Date(report.createdAt).toLocaleString('tr-TR', {
                      timeZone: 'Europe/Istanbul',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </time>
                </div>
                <p className={styles.bodyText}>{report.reason}</p>
                {report.status === 'open' ? (
                  <div className={styles.actions}>
                    <input
                      className={styles.input}
                      style={{ maxWidth: 320 }}
                      type="text"
                      placeholder="İnceleme notu"
                      value={reportNotes[report.id] ?? ''}
                      onChange={(e) =>
                        setReportNotes((prev) => ({ ...prev, [report.id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className={`btn btn-primary ${styles.btnSmall}`}
                      disabled={busy}
                      onClick={() => resolveReport(report.id, 'reviewed')}
                    >
                      İncelendi işaretle
                    </button>
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      disabled={busy}
                      onClick={() => resolveReport(report.id, 'dismissed')}
                    >
                      Geçersiz say
                    </button>
                  </div>
                ) : (
                  <p className={styles.metaRow}>
                    {report.resolvedByName} — {report.resolutionNote}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="mod-posts-title">
        <h2 id="mod-posts-title" className={styles.panelTitle}>Paylaşımlar ve yorumlar</h2>
        {data.posts.length === 0 ? (
          <p className={styles.emptyState}>Henüz paylaşım bulunmuyor.</p>
        ) : (
          <div className={styles.cardList}>
            {data.posts.map((post) => {
              const pKey = `post:${post.id}`;
              const isHidden = post.moderationStatus === 'hidden';
              return (
                <article key={post.id} className={styles.card}>
                  <div className={styles.headerRow}>
                    <strong>
                      {post.authorName} · Paylaşım #{post.id}
                    </strong>
                    <span className={`${styles.badge} ${isHidden ? styles.badgeDanger : styles.badgeLive}`}>
                      {isHidden ? 'Gizli' : 'Görünür'}
                    </span>
                  </div>
                  <p className={styles.bodyText}>{post.caption || '(Açıklamasız paylaşım)'}</p>
                  {isHidden && post.hiddenReason && (
                    <p className={styles.noticeError}>Gizleme gerekçesi: {post.hiddenReason}</p>
                  )}
                  <div className={styles.actions}>
                    <input
                      className={styles.input}
                      style={{ maxWidth: 320 }}
                      type="text"
                      placeholder={isHidden ? 'Geri açma gerekçesi' : 'Gizleme gerekçesi'}
                      value={reasons[pKey] ?? ''}
                      onChange={(e) => setReasons((prev) => ({ ...prev, [pKey]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      disabled={busy}
                      onClick={() => moderate('post', post.id, isHidden ? 'restore' : 'hide')}
                    >
                      {isHidden ? 'Geri aç' : 'Gizle'}
                    </button>
                  </div>
                  {post.comments.length > 0 && (
                    <div className={styles.commentList}>
                      {post.comments.map((comment) => {
                        const cKey = `comment:${comment.id}`;
                        const cHidden = comment.moderationStatus === 'hidden';
                        return (
                          <div key={comment.id} className={styles.commentItem}>
                            <div className={styles.headerRow}>
                              <span>
                                <strong>{comment.authorName}</strong> (#{comment.id})
                              </span>
                              <span className={`${styles.badge} ${cHidden ? styles.badgeDanger : styles.badgeLive}`}>
                                {cHidden ? 'Gizli' : 'Görünür'}
                              </span>
                            </div>
                            <p className={styles.bodyText}>{comment.body}</p>
                            <div className={styles.actions}>
                              <input
                                className={styles.input}
                                style={{ maxWidth: 260 }}
                                type="text"
                                placeholder="Gerekçe"
                                value={reasons[cKey] ?? ''}
                                onChange={(e) =>
                                  setReasons((prev) => ({ ...prev, [cKey]: e.target.value }))
                                }
                              />
                              <button
                                type="button"
                                className={`btn btn-ghost ${styles.btnSmall}`}
                                disabled={busy}
                                onClick={() => moderate('comment', comment.id, cHidden ? 'restore' : 'hide')}
                              >
                                {cHidden ? 'Yorumu geri aç' : 'Yorumu gizle'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="mod-history-title">
        <h2 id="mod-history-title" className={styles.panelTitle}>Moderasyon geçmişi</h2>
        <p className={styles.emptyState}>
          {data.historyTruncated
            ? `En yeni 100 kayıt gösteriliyor; ${data.history.length} kayıt listede.`
            : `${data.history.length} moderasyon kaydı gösteriliyor.`}
        </p>
        {data.history.length === 0 ? (
          <p className={styles.emptyState}>Henüz moderasyon kaydı yok.</p>
        ) : (
          <div className={styles.historyList}>
            {data.history.map((h) => (
              <div key={h.id}>
                <strong>{ACTION_LABELS[h.action] ?? 'İşlem'}</strong> · {TARGET_LABELS[h.targetType] ?? 'Kayıt'} #{h.targetId} · {h.actorName} ·{' '}
                {new Date(h.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} —{' '}
                {h.reason}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
