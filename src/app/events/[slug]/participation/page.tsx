import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getParticipationEvent } from '@/lib/selection/selection-service';
import { AppError } from '@/lib/errors/app-error';
import { ParticipationPanel } from '@/app/components/participation-panel';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}) {
  const {slug}=await params;
  const principal=await getAuthenticatedPrincipal(await headers());
  try { await getParticipationEvent(principal,slug); }
  catch (error) { if(error instanceof AppError && error.code==='NOT_FOUND')notFound(); throw error; }
  return <main className="site-shell"><Link href={'/events/'+slug+'/apply'}>Başvuruma dön</Link>
    {principal?<ParticipationPanel slug={slug}/>:<><h1>Katılım için giriş</h1><OrganizerSignInForm mode="applicant" eventSlug={slug}/></>}
  </main>;
}
