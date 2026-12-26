import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getTeamWorkspace } from "@/lib/teams/workspace-service";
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
  if (!principal)
    return (
      <>
        <SiteHeader />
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
        <main id="icerik" tabIndex={-1} className="site-shell">
          <div
            style={{
              paddingTop: "20px",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <nav
              className="editor-links"
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}
              aria-label="Sayfa bağlantıları"
            >
              <Link className="back-link" href={`/events/${slug}`}>
                Etkinliğe dön
              </Link>
              <EventSectionNav slug={slug} eventId={data.eventId} principal={principal} current="team" showApply={false} />
            </nav>
            <SignOutButton mode="applicant" eventSlug={slug} />
          </div>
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
          <main id="icerik" tabIndex={-1} className="site-shell">
            <div
              style={{
                paddingTop: "20px",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <Link className="back-link" href={`/events/${slug}`}>
                Etkinliğe dön
              </Link>
              <SignOutButton mode="applicant" eventSlug={slug} />
            </div>
            <h1>Bu bölüm size açık değil</h1>
          </main>
        </>
      );
    throw error;
  }
}
