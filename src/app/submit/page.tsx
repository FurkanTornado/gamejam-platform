import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SiteHeader } from '@/app/components/site-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { listCurrentParticipantTeamEvents } from '@/lib/teams/workspace-service';

export const dynamic = 'force-dynamic';

export default async function SubmitPage() {
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (!principal) {
    return (
      <>
        <SiteHeader />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <h1>Oyun ekle</h1>
            <p>
              Oyununuzu yarışmaya eklemek için hesabınıza giriş yapın. Katılımcı hesabı,
              yarışma sürerken takım çalışma alanına yönlendirilir.
            </p>
            <OrganizerSignInForm mode="general" returnTo="/submit" />
          </section>
        </main>
      </>
    );
  }

  const events = await listCurrentParticipantTeamEvents(principal);
  if (events.length === 1) redirect(`/events/${encodeURIComponent(events[0].slug)}/team`);

  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className="site-shell">
        <section className="management-panel">
          <h1>Oyun ekle</h1>
          {events.length > 1 ? (
            <>
              <p>Açık yarışmalardan takım alanına geçmek istediğini seç.</p>
              <nav aria-label="Takım çalışma alanları">
                <ul>
                  {events.map((event) => (
                    <li key={event.slug}>
                      <Link href={`/events/${encodeURIComponent(event.slug)}/team`}>{event.name}</Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </>
          ) : (
            <>
              <p>
                Şu anda devam eden bir yarışmada etkin takım üyeliğin görünmüyor. Katılımcıysan
                takım dağıtımı tamamlandıktan sonra buraya dönebilirsin. Etkin hesabındaki
                erişimleri <Link href="/sign-in">Hesabım</Link> sayfasında görebilirsin.
              </p>
            </>
          )}
        </section>
      </main>
    </>
  );
}
