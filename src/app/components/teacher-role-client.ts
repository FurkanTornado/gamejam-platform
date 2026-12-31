export const TEACHER_ROLES = [
  { key: 'organizer', label: 'Organizatör', emailLocal: 'demo-organizer' },
  { key: 'instructor', label: 'Eğitmen', emailLocal: 'demo-instructor' },
  { key: 'jury', label: 'Jüri', emailLocal: 'demo-jury' },
  { key: 'participant', label: 'Katılımcı 1', emailLocal: 'demo-participant' },
  { key: 'participant-2', label: 'Katılımcı 2', emailLocal: 'demo-participant-2' },
  { key: 'participant-3', label: 'Katılımcı 3', emailLocal: 'demo-participant-3' },
  { key: 'applicant', label: 'Aday', emailLocal: 'demo-applicant' },
] as const;

/** Ends the previous role's session, opens the selected one and goes to its first page. */
export async function enterTeacherRole(key: string): Promise<void> {
  const post = (url: string, body: string) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, credentials: 'same-origin', cache: 'no-store',
  });
  const signedOut = await post('/api/auth/sign-out', '{}');
  if (!signedOut.ok) throw new Error('Önceki rolün oturumu kapatılamadı.');
  const signedIn = await post('/api/auth/demo-sign-in', JSON.stringify({ key }));
  if (!signedIn.ok) throw new Error('Seçilen rolle giriş yapılamadı.');
  const payload = await signedIn.json();
  window.location.assign(payload.redirectTo || '/');
}
