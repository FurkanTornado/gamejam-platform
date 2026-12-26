import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { getPayoutDashboard } from '@/lib/payouts/payout-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { PayoutPanel } from '@/app/components/payout-panel';
import { SignOutButton } from '@/app/components/sign-out-button';
import { SiteHeader } from '@/app/components/site-header';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const [principal,publicEvent]=await Promise.all([
  getAuthenticatedPrincipal(await headers()),
  getVisitorEventBySlug(slug),
 ]);
 const signInSlug=publicEvent?.slug??slug;
 if(!principal)return <><SiteHeader/><main id="icerik" tabIndex={-1} className="site-shell"><section className="management-panel sign-in-panel"><h1>Hakedişlere giriş</h1><OrganizerSignInForm mode="applicant" eventSlug={signInSlug} section="payouts"/></section></main></>;
 try{
  const [payouts,training]=await Promise.all([getPayoutDashboard(principal,slug),getTrainingDashboard(principal,slug)]);
  const canonicalSlug=payouts.event.slug;
  return <><SiteHeader/><main id="icerik" tabIndex={-1} className="site-shell">
   <div style={{paddingTop:'20px',display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'12px'}}>
    <nav className="editor-links" style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'12px'}} aria-label="Sayfa bağlantıları">
     {publicEvent&&<Link className="back-link" href={`/events/${encodeURIComponent(canonicalSlug)}`}>Etkinliğe dön</Link>}
     <EventSectionNav slug={canonicalSlug} eventId={payouts.event.id} principal={principal} current="payouts" showApply={Boolean(publicEvent&&publicEvent.status==='published')} showParticipation={Boolean(publicEvent)}/>
    </nav>
    <SignOutButton mode="applicant" eventSlug={canonicalSlug}/>
   </div>
   <PayoutPanel slug={canonicalSlug} initial={{...payouts,trainings:training.sessions,staffOptions:training.staffOptions}}/>
  </main></>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
