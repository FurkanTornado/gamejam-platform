'use client';

import { useEffect, useState } from 'react';
import styles from '@/app/components/event-countdown.module.css';

type EventCountdownProps = {
  target: string;
  variant?: 'strip' | 'inline';
};

type CountdownState =
  | { phase: 'countdown'; remaining: number }
  | { phase: 'today' }
  | { phase: 'past' };

function getIstanbulDateString(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function EventCountdown({ target, variant = 'strip' }: EventCountdownProps) {
  const [state, setState] = useState<CountdownState | null>(null);

  const isDateFormat = /^\d{4}-\d{2}-\d{2}$/.test(target);
  const targetTime = isDateFormat ? new Date(`${target}T00:00:00+03:00`).getTime() : Number.NaN;
  const isValid = isDateFormat && Number.isFinite(targetTime);

  useEffect(() => {
    if (!isValid) return;
    const update = () => {
      const now = new Date();
      const diff = targetTime - now.getTime();
      if (diff > 0) {
        setState({ phase: 'countdown', remaining: diff });
        return;
      }
      const istanbulToday = getIstanbulDateString(now);
      setState({ phase: istanbulToday === target ? 'today' : 'past' });
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isValid, target, targetTime]);

  if (!isValid) return null;

  if (state?.phase === 'today' || state?.phase === 'past') {
    return (
      <p className={variant === 'strip' ? styles.doneMessage : styles.inlineText}>
        {state.phase === 'today' ? 'Etkinlik günü geldi.' : 'Etkinlik tarihi geçti.'}
      </p>
    );
  }

  const remaining = state?.phase === 'countdown' ? state.remaining : null;
  const days = remaining === null ? null : Math.floor(remaining / 86_400_000);
  const hours = remaining === null ? null : Math.floor((remaining % 86_400_000) / 3_600_000);
  const minutes = remaining === null ? null : Math.floor((remaining % 3_600_000) / 60_000);
  const seconds = remaining === null ? null : Math.floor((remaining % 60_000) / 1000);

  if (variant === 'inline') {
    if (remaining === null) {
      return <p className={styles.inlineText}>Geri sayım hesaplanıyor…</p>;
    }
    return (
      <p className={styles.inlineText}>
        Etkinliğe <strong>{days}</strong> gün <strong>{hours}</strong> saat{' '}
        <strong>{minutes}</strong> dakika <strong>{seconds}</strong> saniye
      </p>
    );
  }

  const pad = (value: number | null) => (value === null ? '--' : String(value).padStart(2, '0'));

  return (
    <div aria-label="Etkinlik gününe kalan süre">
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
    </div>
  );
}
