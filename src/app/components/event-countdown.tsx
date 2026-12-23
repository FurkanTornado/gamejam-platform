'use client';

import { useEffect, useState } from 'react';
import styles from '@/app/components/event-countdown.module.css';

type EventCountdownProps = {
  target: string;
  variant?: 'strip' | 'inline';
};

export function EventCountdown({ target, variant = 'strip' }: EventCountdownProps) {
  const [remaining, setRemaining] = useState<number | null>(null);

  const targetTime = new Date(`${target}T00:00:00+03:00`).getTime();
  const isValid = Number.isFinite(targetTime);

  useEffect(() => {
    if (!isValid) return;
    const update = () => setRemaining(Math.max(0, targetTime - Date.now()));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isValid, targetTime]);

  if (!isValid) return null;

  if (remaining === 0) {
    return (
      <p className={variant === 'strip' ? styles.doneMessage : styles.inlineText}>
        Etkinlik günü geldi.
      </p>
    );
  }

  const days = remaining === null ? null : Math.floor(remaining / 86_400_000);
  const hours = remaining === null ? null : Math.floor((remaining % 86_400_000) / 3_600_000);
  const minutes = remaining === null ? null : Math.floor((remaining % 3_600_000) / 60_000);
  const seconds = remaining === null ? null : Math.floor((remaining % 60_000) / 1000);

  if (variant === 'inline') {
    if (remaining === null) {
      return <p className={styles.inlineText}>Geri sayım hesaplanıyor… (TSİ 00:00)</p>;
    }
    return (
      <p className={styles.inlineText}>
        Etkinliğe <strong>{days}</strong> gün <strong>{hours}</strong> saat{' '}
        <strong>{minutes}</strong> dakika <strong>{seconds}</strong> saniye (TSİ 00:00)
      </p>
    );
  }

  const pad = (value: number | null) => (value === null ? '--' : String(value).padStart(2, '0'));

  return (
    <div aria-label="Etkinlik gününe kalan süre (Türkiye saati gece yarısı)">
      <div className={styles.strip} aria-live="off">
        <div className={styles.unit}>
          <span className={styles.value}>{days === null ? '--' : String(days)}</span>
          <span className={styles.label}>Gün</span>
        </div>
        <div className={styles.unit}>
          <span className={styles.value}>{pad(hours)}</span>
          <span className={styles.label}>Saat</span>
        </div>
        <div className={styles.unit}>
          <span className={styles.value}>{pad(minutes)}</span>
          <span className={styles.label}>Dakika</span>
        </div>
        <div className={styles.unit}>
          <span className={styles.value}>{pad(seconds)}</span>
          <span className={styles.label}>Saniye</span>
        </div>
      </div>
      <p className={styles.caption}>Hedef: etkinlik günü başlangıcı, TSİ 00:00 (+03:00)</p>
    </div>
  );
}
