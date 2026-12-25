import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getTrainingDashboard } from '@/lib/training/training-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { TrainingPanel } from '@/app/components/training-panel';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params,principal=await getAuthenticatedPrincipal(await headers());
 if(!principal)return <main className="site-shell"><h1>Organizatör girişi</h1><OrganizerSignInForm/></main>;
 try{const data=await getTrainingDashboard(principal,slug);if(data.role!=='organizer')redirect(`/events/${slug}/training`);return <main className="site-shell"><p><Link href={`/organizer/events/${slug}`}>Etkinlik yönetimine dön</Link> · <Link href={`/organizer/events/${slug}/payouts`}>Hakediş yönetimi</Link></p><TrainingPanel slug={slug} initial={data}/></main>;}catch(error){if(error instanceof AppError&&error.code==='NOT_FOUND')notFound();throw error;}
}
