'use client';

import { useState } from 'react';
import { enterTeacherRole } from '@/app/components/teacher-role-client';

export function TeacherRoleStart({ roleKey, label }: { roleKey: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function start() {
    setBusy(true); setMessage('');
    try {
      await enterTeacherRole(roleKey);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Rol açılamadı.');
      setBusy(false);
    }
  }
  return <>
    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start()}>
      {busy ? 'Açılıyor…' : `${label} olarak başla`}
    </button>
    {message && <p role="alert">{message}</p>}
  </>;
}
