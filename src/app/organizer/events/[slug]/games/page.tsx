import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getOrganizerGames } from "@/lib/games/game-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerHeader } from "@/app/components/organizer-header";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import { OrganizerGamesPanel } from "@/app/components/organizer-games-panel";
export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params, principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) return <><OrganizerHeader authenticated={false} /><main id="icerik" tabIndex={-1} className="site-shell"><section className="management-panel sign-in-panel"><h1>Organizatör girişi</h1><OrganizerSignInForm /></section></main></>;
  try { const data = await getOrganizerGames(principal, slug); return <><OrganizerHeader authenticated event={{ slug }} /><OrganizerGamesPanel slug={slug} initial={data} /></>; }
  catch (error) { if (error instanceof AppError && error.code === "NOT_FOUND") notFound(); if (error instanceof AppError && error.code === "FORBIDDEN") redirect("/organizer/events"); throw error; }
}
