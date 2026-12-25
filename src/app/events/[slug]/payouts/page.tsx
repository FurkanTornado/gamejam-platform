import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getPayoutDashboard } from '@/lib/payouts/payout-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { PayoutPanel } from '@/app/components/payout-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params,principal=await getAuthenticatedPrincipal(await headers());
 if(!principal)return <main className="site-shell"><section className="management-panel sign-in-panel"><h1>Hakedişlere giriş</h1><OrganizerSignInForm mode="applicant" eventSlug={slug}/></section></main>;
 try{const [payouts,training]=await Promise.all([getPayoutDashboard(principal,slug),getTrainingDashboard(principal,slug)]);return <main className="site-shell"><nav className="editor-links" style={{paddingTop:'20px'}} aria-label="Sayfa bağlantıları"><Link className="back-link" href={`/events/${slug}/training`}>Eğitimlere dön</Link></nav><PayoutPanel slug={slug} initial={{...payouts,trainings:training.sessions,staffOptions:training.staffOptions}}/></main>;}catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
