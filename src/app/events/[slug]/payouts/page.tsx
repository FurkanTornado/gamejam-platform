import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { getPayoutDashboard } from '@/lib/payouts/payout-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { PayoutPanel } from '@/app/components/payout-panel';
import { SiteHeader } from '@/app/components/site-header';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const principal=await getAuthenticatedPrincipal(await headers());
 const eventContext=await findVisibleEventBySlugForPrincipal(slug,principal);
 const signInSlug=eventContext?.slug??slug;
 if(!principal)return <><SiteHeader/>{eventContext&&<EventSectionNav slug={eventContext.slug} eventId={eventContext.id} eventStatus={eventContext.status as 'draft'|'published'|'archived'} principal={null} current={null}/>}<main id="icerik" tabIndex={-1} className="site-shell"><section className="management-panel sign-in-panel"><h1>Hakedişlere giriş</h1><OrganizerSignInForm mode="applicant" eventSlug={signInSlug} section="payouts"/></section></main></>;
 try{
  const [payouts,training]=await Promise.all([getPayoutDashboard(principal,slug),getTrainingDashboard(principal,slug)]);
  const canonicalSlug=payouts.event.slug;
  return <><SiteHeader/><EventSectionNav slug={canonicalSlug} eventId={payouts.event.id} eventStatus={(eventContext?.status ?? 'draft') as 'draft' | 'published' | 'archived'} principal={principal} current="payouts"/><main id="icerik" tabIndex={-1} className="site-shell">
   <PayoutPanel slug={canonicalSlug} initial={{...payouts,trainings:training.sessions,staffOptions:training.staffOptions}}/>
  </main></>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
