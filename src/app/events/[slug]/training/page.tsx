import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { TrainingPanel, TrainingSignInNotice } from '@/app/components/training-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params,principal=await getAuthenticatedPrincipal(await headers());
 if(!principal)return <main className="site-shell"><section className="management-panel sign-in-panel"><h1>Eğitimlere giriş</h1><TrainingSignInNotice/><OrganizerSignInForm mode="applicant" eventSlug={slug}/></section></main>;
 try{const data=await getTrainingDashboard(principal,slug);return <main className="site-shell"><nav className="editor-links" style={{paddingTop:'20px'}} aria-label="Sayfa bağlantıları"><Link className="back-link" href={`/events/${slug}`}>Etkinliğe dön</Link>{data.role!=='participant'&&<Link className="back-link" href={`/events/${slug}/payouts`}>Kişisel hakediş</Link>}</nav><TrainingPanel slug={slug} initial={data}/></main>;}catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
