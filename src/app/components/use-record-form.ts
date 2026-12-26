'use client';

import { useState } from 'react';
import { mergeDraft, type DraftValues } from '@/lib/forms/conflict-merge';

export type RecordVersion<T> = { revision: number; values: T };
export type RecordEdit<T> = { id: string; revision: number; base: T };

/** Form state for creating or editing one record, including recovery from a save conflict. */
export function useRecordForm<T extends DraftValues>(empty: () => T) {
  const [values, setValues] = useState<T>(empty);
  const [edit, setEdit] = useState<RecordEdit<T> | null>(null);
  const [conflict, setConflict] = useState<{ current: RecordVersion<T> | null } | null>(null);

  return {
    values,
    edit,
    conflict,
    set(patch: Partial<T>) {
      setValues((prev) => ({ ...prev, ...patch }));
    },
    start(id: string, record: RecordVersion<T>) {
      setEdit({ id, revision: record.revision, base: record.values });
      setValues(record.values);
      setConflict(null);
    },
    reset() {
      setEdit(null);
      setValues(empty());
      setConflict(null);
    },
    /** Call after a failed save with the freshly loaded record. */
    detectConflict(used: RecordEdit<T>, current: RecordVersion<T> | null) {
      if (!current || current.revision !== used.revision) setConflict({ current });
    },
    takeCurrent() {
      if (!edit || !conflict?.current) return;
      this.start(edit.id, conflict.current);
    },
    /** Lays this editor's own changes over the current record; returns what has to be saved. */
    mergeMine(): { values: T; edit: RecordEdit<T> } | null {
      if (!edit || !conflict?.current) return null;
      const merged = mergeDraft(edit.base, values, conflict.current.values);
      const next = { id: edit.id, revision: conflict.current.revision, base: conflict.current.values };
      setValues(merged);
      setEdit(next);
      setConflict(null);
      return { values: merged, edit: next };
    },
    useAsNew() {
      setEdit(null);
      setConflict(null);
    },
  };
}
