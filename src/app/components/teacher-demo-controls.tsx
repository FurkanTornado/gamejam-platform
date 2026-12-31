'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

const ROLES = [
  { key: 'organizer', label: 'Organizatör', emailLocal: 'demo-organizer' },
  { key: 'instructor', label: 'Eğitmen', emailLocal: 'demo-instructor' },
  { key: 'jury', label: 'Jüri', emailLocal: 'demo-jury' },
  { key: 'participant', label: 'Katılımcı 1', emailLocal: 'demo-participant' },
  { key: 'participant-2', label: 'Katılımcı 2', emailLocal: 'demo-participant-2' },
  { key: 'participant-3', label: 'Katılımcı 3', emailLocal: 'demo-participant-3' },
  { key: 'applicant', label: 'Aday', emailLocal: 'demo-applicant' },
] as const;

export function TeacherDemoControls({ initialRoleKey = '', initialRoleLabel = '' }: { initialRoleKey?: string; initialRoleLabel?: string }) {
  const pathname = usePathname();
  const [currentRole, setCurrentRole] = useState(initialRoleLabel);
  const [nextRole, setNextRole] = useState(initialRoleKey || 'organizer');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const response = await fetch('/api/me', { cache: 'no-store' }).catch(() => null);
      if (!response?.ok) { if (alive) setCurrentRole(''); return; }
      const payload = await response.json().catch(() => null);
      const emailLocal = typeof payload?.user?.email === 'string' ? payload.user.email.split('@', 1)[0] : '';
      const role = ROLES.find((entry) => entry.emailLocal === emailLocal);
      if (alive && role) { setCurrentRole(role.label); setNextRole(role.key); }
    };
    void load();
    return () => { alive = false; };
  }, [pathname]);

  useEffect(() => {
    let lastSent = 0;
    const ping = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastSent < 60_000) return;
      lastSent = Date.now();
      void fetch('/__teacher/activity', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
    };
    const onInteraction = () => ping();
    document.addEventListener('pointerdown', onInteraction, { passive: true });
    document.addEventListener('keydown', onInteraction, { passive: true });
    document.addEventListener('input', onInteraction, { passive: true });
    window.addEventListener('pageshow', onInteraction, { passive: true });
    const limitLargeUpload = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
      const oversized = Array.from(input.files ?? []).find((file) => file.size > 100 * 1024 * 1024);
      if (!oversized) return;
      input.value = '';
      setMessage(`“${oversized.name}” 100 MB sınırını aşıyor. Yüklemeden önce daha küçük bir dosya seç.`);
    };
    document.addEventListener('change', limitLargeUpload, true);
    const isGamePage = pathname.includes('/games/') || pathname.includes('/game/preview/');
    const timer = isGamePage ? window.setInterval(ping, 60_000) : null;
    return () => {
      document.removeEventListener('pointerdown', onInteraction);
      document.removeEventListener('keydown', onInteraction);
      document.removeEventListener('input', onInteraction);
      window.removeEventListener('pageshow', onInteraction);
      document.removeEventListener('change', limitLargeUpload, true);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [pathname]);

  async function switchRole() {
    const selected = ROLES.find((role) => role.key === nextRole);
    if (!selected) return;
    setBusy(true); setMessage('');
    try {
      if (currentRole) {
        const signedOut = await fetch('/api/auth/sign-out', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin',
        });
        if (!signedOut.ok) throw new Error('Önceki rolün oturumu kapatılamadı.');
      }
      const response = await fetch('/api/auth/demo-sign-in', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: selected.key }), credentials: 'same-origin', cache: 'no-store',
      });
      if (!response.ok) throw new Error('Seçilen rolle giriş yapılamadı.');
      const payload = await response.json();
      window.location.assign(payload.redirectTo || '/');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Rol değiştirilemedi.');
      setBusy(false);
    }
  }

  async function resetDemo() {
    if (!window.confirm('Demo verisini ve yüklenen dosyaları ilk hâline döndürmek istiyor musun?')) return;
    setBusy(true); setMessage('Demo hazırlanıyor…');
    try {
      const response = await fetch('/__teacher/reset', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin', cache: 'no-store',
      });
      if (!response.ok && response.status !== 202) throw new Error('Sıfırlama başlatılamadı.');
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        const health = await fetch('/healthz', { cache: 'no-store' }).catch(() => null);
        if (health?.ok) { window.location.assign('/'); return; }
        if (health?.status === 503) {
          const state = await health.json().catch(() => null);
          if (state?.status === 'error') throw new Error('Yeni kopya hazırlanamadı. Önceki demo çalışmaya devam ediyor.');
        }
      }
      throw new Error('Demo hazırlanması beklenenden uzun sürüyor. Sayfayı yenileyip durumu kontrol et.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sıfırlama başarısız oldu.');
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true); setMessage('');
    try {
      const appSignOut = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' });
      if (!appSignOut.ok) throw new Error('Uygulama oturumu kapatılamadı.');
      const gateSignOut = await fetch('/__teacher/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' });
      if (!gateSignOut.ok) throw new Error('Hoca oturumu kapatılamadı.');
      window.location.assign('/');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Çıkış tamamlanamadı. Tekrar deneyin.'); setBusy(false);
    }
  }

  return (
    <aside className="teacher-demo-banner" role="note" aria-label="Hoca demosu bilgisi">
      <p className="teacher-demo-notice">Hoca demosu: bütün özellikler açık, yaptıkların sonra ilk hâline döner. Gerçek kişisel bilgi veya belge girme.</p>
      <div className="teacher-demo-actions">
        <span className="teacher-demo-current">{currentRole ? `Rol: ${currentRole}` : 'Rol seçilmedi'}</span>
        <a className="teacher-demo-inbox-link" href="/demo-email">Demo e-posta kutusu</a>
        <label className="teacher-demo-role-label" htmlFor="teacher-role">Rol değiştir</label>
        <select id="teacher-role" value={nextRole} onChange={(event) => setNextRole(event.target.value)} disabled={busy}>
          {ROLES.map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
        </select>
        <button type="button" onClick={() => void switchRole()} disabled={busy}>{busy ? 'Bekle…' : 'Seç'}</button>
        <button type="button" onClick={() => void resetDemo()} disabled={busy}>Demoyu sıfırla</button>
        <button type="button" onClick={() => void signOut()} disabled={busy}>Çıkış yap</button>
      </div>
      {message && <p className="teacher-demo-message" role="status">{message}</p>}
    </aside>
  );
}
