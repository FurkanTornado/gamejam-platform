import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getPayoutDashboard } from '@/lib/payouts/payout-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { PayoutPanel } from '@/app/components/payout-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params,principal=await getAuthenticatedPrincipal(await headers());
 if(!principal)return <>
  <OrganizerHeader authenticated={false}/>
  <main id="icerik" tabIndex={-1} className="site-shell">
   <section className="management-panel sign-in-panel">
    <h1>Organizatör girişi</h1>
    <OrganizerSignInForm/>
   </section>
  </main>
 </>;
 try{
  const [payouts,training]=await Promise.all([getPayoutDashboard(principal,slug),getTrainingDashboard(principal,slug)]);
  if(payouts.role!=='organizer')redirect(`/events/${payouts.event.slug}/payouts`);
  return <>
   <OrganizerHeader authenticated event={{slug:payouts.event.slug}}/>
   <main id="icerik" tabIndex={-1} className="site-shell">
    <PayoutPanel slug={payouts.event.slug} initial={{...payouts,trainings:training.sessions,staffOptions:training.staffOptions}}/>
   </main>
  </>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
