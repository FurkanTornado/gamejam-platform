import Link from 'next/link';
import { headers } from 'next/headers';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { OrganizerEventDashboard } from '@/app/components/organizer-event-dashboard';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SignOutButton } from '@/app/components/sign-out-button';
import { listOrganizerEvents } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';

export default async function OrganizerEventsPage() {
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) {
    return (
      <main className="site-shell organizer-shell">
        <header className="site-header"><Link className="brand" href="/">Game Jam Platform</Link><Link className="nav-link" href="/">Etkinliklere dön</Link></header>
        <section className="management-panel sign-in-panel"><p className="eyebrow">YEREL ORGANİZATÖR ALANI</p><h1>Organizatör girişi</h1><p>Etkinlik ayarlarını görmek için etkin ve oturum açabilen hesabınla giriş yap.</p><OrganizerSignInForm /></section>
      </main>
    );
  }

  const events = await listOrganizerEvents(principal);
  const canCreate = principal.globalRoles.includes('system_admin') || principal.eventMemberships.some(
    (membership) => membership.status === 'active' && membership.roleCode === 'organizer',
  );

  return (
    <main className="site-shell organizer-shell">
      <header className="site-header">
        <Link className="brand" href="/">Game Jam Platform</Link>
        <nav aria-label="Organizatör gezinme">
          <Link className="nav-link" href="/">Ziyaretçi görünümü</Link>
          <SignOutButton mode="organizer" />
        </nav>
      </header>
      <section className="archive-intro"><p className="eyebrow">ETKİNLİK YÖNETİMİ</p><h1>Organizatör alanı</h1><p>Etkinlik ayarlarını, yayın durumunu ve temaları buradan yönet.</p></section>
      <OrganizerEventDashboard events={events} canCreate={canCreate} />
    </main>
  );
}
