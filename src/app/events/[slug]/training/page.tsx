import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SiteHeader } from '@/app/components/site-header';
import { TrainingPanel, TrainingSignInNotice } from '@/app/components/training-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const principal=await getAuthenticatedPrincipal(await headers());
 const eventContext=await findVisibleEventBySlugForPrincipal(slug,principal);
 const signInSlug=eventContext?.slug??slug;
 if(!principal)return <><SiteHeader/>{eventContext&&<EventSectionNav slug={eventContext.slug} eventId={eventContext.id} eventStatus={eventContext.status as 'draft'|'published'|'archived'} principal={null} current={null}/>}<main id="icerik" tabIndex={-1} className="site-shell"><section className="management-panel sign-in-panel"><h1>Eğitimlere giriş</h1><TrainingSignInNotice slug={signInSlug}/><OrganizerSignInForm mode="applicant" eventSlug={signInSlug} section="training"/></section></main></>;
 try{
  const data=await getTrainingDashboard(principal,slug);
  const canonicalSlug=data.event.slug;
  return <><SiteHeader/><EventSectionNav slug={canonicalSlug} eventId={data.event.id} eventStatus={(eventContext?.status ?? 'draft') as 'draft' | 'published' | 'archived'} principal={principal} current="training"/><main id="icerik" tabIndex={-1} className="site-shell">
   <TrainingPanel slug={canonicalSlug} initial={data}/>
  </main></>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
