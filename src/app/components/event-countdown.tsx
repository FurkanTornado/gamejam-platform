'use client';

import { useEffect, useState } from 'react';

export function EventCountdown({ target }: { target: string }) {
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    const targetTime = new Date(`${target}T00:00:00Z`).getTime();
    const update = () => setRemaining(Math.max(0, targetTime - Date.now()));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [target]);

  if (remaining === null) return <p className="event-countdown">Geri sayım yükleniyor…</p>;
  if (remaining === 0) return <p className="event-countdown">Etkinlik günü geldi.</p>;
  const days = Math.floor(remaining / 86_400_000);
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1000);
  return <p className="event-countdown">Etkinliğe <strong>{days}</strong> gün <strong>{hours}</strong> saat <strong>{minutes}</strong> dakika <strong>{seconds}</strong> saniye</p>;
}
