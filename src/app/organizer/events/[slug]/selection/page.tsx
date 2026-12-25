import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { SelectionPanel } from '@/app/components/selection-panel';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}) {
  const {slug}=await params;
  const principal=await getAuthenticatedPrincipal(await headers());
  if(!principal)return <>
    <OrganizerHeader authenticated={false} />
    <main id="icerik" tabIndex={-1} className="site-shell">
      <section className="management-panel sign-in-panel">
        <h1>Organizatör girişi</h1>
        <OrganizerSignInForm />
      </section>
    </main>
  </>;
  let eventSlug:string;
  try {
    const context = await authorizeEventAction(principal,slug,'event:manage_settings');
    eventSlug = context.event.slug;
  }
  catch(e) { if(e instanceof AppError && e.code==='NOT_FOUND')notFound();
    if(e instanceof AppError && e.code==='FORBIDDEN')redirect('/organizer/events');throw e; }
  return <>
    <OrganizerHeader authenticated event={{ slug: eventSlug }} />
    <main id="icerik" tabIndex={-1} className="site-shell">
      <SelectionPanel slug={eventSlug}/>
    </main>
  </>;
}
