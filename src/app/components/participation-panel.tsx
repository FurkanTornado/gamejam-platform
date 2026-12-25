'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatIstanbulDeadline } from '@/lib/selection/selection-time';
import styles from '@/app/components/participation.module.css';

type InvitationState = {
  // Never render `code` in DOM, attributes, or aria labels.
  code: string;
  expiresAt: string;
};

type Props = {
  slug: string;
  eventName?: string;
};

export function ParticipationPanel({ slug, eventName }: Props) {
  const [invitation, setInvitation] = useState<InvitationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<'confirm' | 'decline' | null>(null);
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const [outcome, setOutcome] = useState<'confirmed' | 'declined' | null>(null);
  const [error, setError] = useState('');

  const declineTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cancelDeclineRef = useRef<HTMLButtonElement | null>(null);

  const endpoint = `/api/events/${encodeURIComponent(slug)}/participation`;
  const applyHref = `/events/${encodeURIComponent(slug)}/apply`;

  const loadInvitation = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? 'Davet bilgisi yüklenemedi.');
      }
      const data = (await response.json()) as { invitation: InvitationState | null };
      setInvitation(data.invitation ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Davet bilgisi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    void loadInvitation();
  }, [loadInvitation]);

  useEffect(() => {
    if (!confirmingDecline) return;
    cancelDeclineRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmingDecline(false);
        declineTriggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmingDecline]);

  async function respond(decision: 'confirm' | 'decline') {
    if (!invitation) return;
    setSubmitting(decision);
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: invitation.code, decision }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(data.error?.message ?? 'Yanıtınız kaydedilemedi.');
      }
      setInvitation(null);
      setConfirmingDecline(false);
      setOutcome(decision === 'confirm' ? 'confirmed' : 'declined');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bağlantı hatası oluştu. Lütfen tekrar deneyin.');
      if (decision === 'decline') {
        setConfirmingDecline(false);
      }
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="katilim-baslik">
      <div>
        <p className={styles.eyebrow}>Katılım daveti</p>
        <h1 id="katilim-baslik" className={styles.title}>
          {eventName ? `${eventName} — Katılım Yanıtı` : 'Katılım Daveti'}
        </h1>
      </div>

      {loading && (
        <div className={styles.skeletonGroup} role="status" aria-live="polite">
          <p className={styles.lead}>Davet bilgileriniz yükleniyor…</p>
          <div className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} aria-hidden="true" />
          <div className={styles.skeletonBlock} aria-hidden="true" />
        </div>
      )}

      {!loading && error && (
        <div className={`${styles.statusBox} ${styles.statusDanger}`} role="alert">
          <p className={styles.statusTitle}>İşlem tamamlanamadı</p>
          <p className={styles.statusText}>{error}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => void loadInvitation()}
            >
              Tekrar dene
            </button>
          </div>
        </div>
      )}

      {!loading && outcome === 'confirmed' && (
        <div className={`${styles.statusBox} ${styles.statusSuccess}`} role="status">
          <p className={styles.statusTitle}>Katılımınız onaylandı</p>
          <p className={styles.statusText}>
            Bu etkinlikte yeriniz ayrıldı. Güncel duyuruları ve etkinlik detaylarını başvuru
            sayfanızdan takip edebilirsiniz.
          </p>
        </div>
      )}

      {!loading && outcome === 'declined' && (
        <div className={`${styles.statusBox} ${styles.statusNeutral}`} role="status">
          <p className={styles.statusTitle}>Davet reddedildi</p>
          <p className={styles.statusText}>
            Katılım davetinizi reddettiğiniz için başvurunuz geri çekildi ve kontenjan başka bir
            adaya açılabilecek.
          </p>
        </div>
      )}

      {!loading && !error && !outcome && !invitation && (
        <div className={`${styles.statusBox} ${styles.statusNeutral}`} role="status">
          <p className={styles.statusTitle}>Bekleyen katılım daveti bulunmuyor</p>
          <p className={styles.statusText}>
            Şu anda yanıtlamanız gereken aktif bir davet yok. Başvurunuzun güncel durumunu
            başvuru sayfanızdan görebilirsiniz.
          </p>
        </div>
      )}

      {!loading && !outcome && invitation && (
        <>
          <p className={styles.lead}>
            Etkinliğe katılmak için onay verebilir veya yerinizi başka bir adaya devretmek için
            daveti reddedebilirsiniz.
          </p>

          <div className={styles.deadlineCard}>
            <p className={styles.deadlineLabel}>Son yanıt tarihi</p>
            <p className={styles.deadlineValue}>{formatIstanbulDeadline(invitation.expiresAt)}</p>
          </div>

          {!confirmingDecline ? (
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.btnConfirm}
                disabled={submitting !== null}
                onClick={() => void respond('confirm')}
              >
                {submitting === 'confirm' ? 'Onaylanıyor…' : 'Katılımı onayla'}
              </button>
              <button
                ref={declineTriggerRef}
                type="button"
                className={styles.btnDecline}
                disabled={submitting !== null}
                onClick={() => setConfirmingDecline(true)}
              >
                Daveti reddet
              </button>
            </div>
          ) : (
            <div
              className={styles.confirmBox}
              role="region"
              aria-labelledby="ret-onay-baslik"
            >
              <p id="ret-onay-baslik" className={styles.confirmTitle}>
                Daveti reddetmek istediğinizden emin misiniz?
              </p>
              <p className={styles.confirmText}>
                Daveti reddettiğinizde başvurunuz geri çekilir ve kontenjan başka bir adaya
                aktarılır. Bu işlem geri alınamaz.
              </p>
              <div className={styles.confirmActions}>
                <button
                  type="button"
                  className={styles.btnDeclineSolid}
                  disabled={submitting !== null}
                  onClick={() => void respond('decline')}
                >
                  {submitting === 'decline' ? 'Kaydediliyor…' : 'Evet, daveti reddet'}
                </button>
                <button
                  ref={cancelDeclineRef}
                  type="button"
                  className={styles.btnSecondary}
                  disabled={submitting !== null}
                  onClick={() => {
                    setConfirmingDecline(false);
                    declineTriggerRef.current?.focus();
                  }}
                >
                  Vazgeç
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <div className={styles.footerLinks}>
        <Link className={styles.btnSecondary} href={applyHref}>
          Başvuruma dön
        </Link>
        <Link className={styles.backLink} href="/">
          Etkinliklere göz at <span aria-hidden="true">→</span>
        </Link>
      </div>
    </section>
  );
}
