import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { TrainingPanel, TrainingSignInNotice } from '@/app/components/training-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const [principal,publicEvent]=await Promise.all([
  getAuthenticatedPrincipal(await headers()),
  getVisitorEventBySlug(slug),
 ]);
 const signInSlug=publicEvent?.slug??slug;
 if(!principal)return <main id="icerik" tabIndex={-1} className="site-shell"><section className="management-panel sign-in-panel"><h1>Eğitimlere giriş</h1><TrainingSignInNotice slug={signInSlug}/><OrganizerSignInForm mode="applicant" eventSlug={signInSlug} section="training"/></section></main>;
 try{
  const data=await getTrainingDashboard(principal,slug);
  const canonicalSlug=data.event.slug;
  return <main id="icerik" tabIndex={-1} className="site-shell">
   <nav className="editor-links" style={{paddingTop:'20px',display:'flex',flexWrap:'wrap',alignItems:'center',gap:'12px'}} aria-label="Sayfa bağlantıları">
    {publicEvent&&<Link className="back-link" href={`/events/${encodeURIComponent(canonicalSlug)}`}>Etkinliğe dön</Link>}
    <EventSectionNav slug={canonicalSlug} eventId={data.event.id} principal={principal} current="training" showApply={Boolean(publicEvent&&publicEvent.status==='published')} showParticipation={Boolean(publicEvent)}/>
   </nav>
   <TrainingPanel slug={canonicalSlug} initial={data}/>
  </main>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
