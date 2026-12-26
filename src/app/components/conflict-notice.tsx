'use client';

import { differingFields, type DraftValues } from '@/lib/forms/conflict-merge';
import styles from '@/app/components/community-budget.module.css';

type Props<T extends DraftValues> = {
  mine: T;
  /** null when the record can no longer be edited (deleted, published or cancelled). */
  current: T | null;
  labels: Record<keyof T & string, string>;
  format?: (key: keyof T & string, value: unknown) => string;
  busy: boolean;
  onSaveMine: () => void;
  onTakeCurrent: () => void;
  onUseAsNew: () => void;
};

function plain(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Evet' : 'Hayır';
  return String(value ?? '') || '(boş)';
}

export function ConflictNotice<T extends DraftValues>({
  mine, current, labels, format, busy, onSaveMine, onTakeCurrent, onUseAsNew,
}: Props<T>) {
  const show = (key: keyof T & string, value: unknown) => format?.(key, value) ?? plain(value);
  return (
    <div className={`${styles.conflict} ${styles.fieldWide}`} role="alert">
      {current ? (
        <>
          <strong>Bu kayıt siz düzenlerken değişti. Yazdıklarınız formda duruyor.</strong>
          <ul className={styles.conflictList}>
            {differingFields(mine, current).map((key) => (
              <li key={key}>
                <strong>{labels[key]}</strong>
                <span>Sizinki: {show(key, mine[key])}</span>
                <span>Güncel kayıt: {show(key, current[key])}</span>
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={onSaveMine}>
              Yalnız benim değiştirdiklerimi kaydet
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={onTakeCurrent}>
              Güncel kaydı forma al
            </button>
          </div>
        </>
      ) : (
        <>
          <strong>Bu kayıt artık düzenlenemiyor (silinmiş, yayımlanmış veya iptal edilmiş). Yazdıklarınız formda duruyor.</strong>
          <div className={styles.actions}>
            <button type="button" className="btn btn-primary" onClick={onUseAsNew}>
              Yazdıklarımı yeni kayıt olarak kullan
            </button>
          </div>
        </>
      )}
    </div>
  );
}
