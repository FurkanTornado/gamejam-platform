import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { TrainingPanel } from '@/app/components/training-panel';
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
  const data=await getTrainingDashboard(principal,slug);
  if(data.role!=='organizer')redirect(`/events/${data.event.slug}/training`);
  return <>
   <OrganizerHeader authenticated event={{slug:data.event.slug}}/>
   <main id="icerik" tabIndex={-1} className="site-shell">
    <TrainingPanel slug={data.event.slug} initial={data}/>
   </main>
  </>;
 }catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
