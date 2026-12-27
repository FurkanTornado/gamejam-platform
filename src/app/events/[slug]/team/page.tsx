import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getTeamWorkspace } from "@/lib/teams/workspace-service";
import { findVisibleEventBySlugForPrincipal } from "@/lib/events/event-repository";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import { TeamWorkspacePanel } from "@/app/components/team-jam-panels";
import { EventSectionNav } from "@/app/components/event-section-nav";
import { SignOutButton } from "@/app/components/sign-out-button";
import { SiteHeader } from "@/app/components/site-header";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ teamId?: string }>;
}) {
  const { slug } = await params,
    query = await searchParams,
    principal = await getAuthenticatedPrincipal(await headers());
  const eventContext = await findVisibleEventBySlugForPrincipal(slug, principal);
  if (!principal)
    return (
      <>
        <SiteHeader />
        {eventContext && <EventSectionNav slug={eventContext.slug} eventId={eventContext.id} eventStatus={eventContext.status as 'draft' | 'published' | 'archived'} principal={null} current={null} />}
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <h1>Takım çalışma alanına giriş</h1>
            <OrganizerSignInForm mode="applicant" eventSlug={slug} section="team" />
          </section>
        </main>
      </>
    );
  try {
    const data = await getTeamWorkspace(principal, slug, query.teamId);
    return (
      <>
        <SiteHeader />
        <EventSectionNav slug={slug} eventId={data.eventId} eventStatus={eventContext?.status as 'draft' | 'published' | 'archived' ?? "draft"} principal={principal} current="team" />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <TeamWorkspacePanel slug={slug} initial={data} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN")
      return (
        <>
          <SiteHeader />
          <EventSectionNav slug={slug} eventId={principal.eventMemberships.find((membership) => membership.eventSlug === slug)?.eventId ?? ""} eventStatus={eventContext?.status as 'draft' | 'published' | 'archived' ?? "draft"} principal={principal} current="team" />
          <main id="icerik" tabIndex={-1} className="site-shell">
            <h1>Bu bölüm size açık değil</h1>
          </main>
        </>
      );
    throw error;
  }
}
