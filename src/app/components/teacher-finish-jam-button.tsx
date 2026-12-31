'use client';

import { useState } from 'react';

export function TeacherFinishJamButton({ slug }: { slug: string }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function finish() {
    if (!window.confirm('Yarışmayı şimdi bitirip jüri ve yayın adımını açmak istiyor musun?')) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/teacher/demo/events/${encodeURIComponent(slug)}/finish-jam`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin',
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || 'Demo yarışması tamamlanamadı.');
      setMessage(payload.alreadyEnded ? 'Yarışma zaten tamamlanmış.' : 'Yarışma bitti. Oyunları yayımlayabilirsin.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Demo yarışması tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="teacher-finish-jam">
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void finish()}>
      {busy ? 'Yarışma bitiriliyor…' : 'Hoca demosu: yarışmayı bitir'}
    </button>
    {message && <p role="status">{message}</p>}
  </div>;
}
