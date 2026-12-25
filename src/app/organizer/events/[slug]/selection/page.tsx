import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import { AppError } from '@/lib/errors/app-error';
import { SelectionPanel } from '@/app/components/selection-panel';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{slug:string}>}) {
  const {slug}=await params;
  const principal=await getAuthenticatedPrincipal(await headers());
  if(!principal)return <main className="site-shell"><h1>Organizatör girişi</h1><OrganizerSignInForm /></main>;
  try { await authorizeEventAction(principal,slug,'event:manage_settings'); }
  catch(e) { if(e instanceof AppError && e.code==='NOT_FOUND')notFound();
    if(e instanceof AppError && e.code==='FORBIDDEN')redirect('/organizer/events');throw e; }
  return <main className="site-shell"><Link href={'/organizer/events/'+slug+'/applications'}>Başvuru ve belgeler</Link>
    <SelectionPanel slug={slug}/></main>;
}
