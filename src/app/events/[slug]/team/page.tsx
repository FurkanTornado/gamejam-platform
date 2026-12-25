import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getTeamWorkspace } from "@/lib/teams/workspace-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import { TeamWorkspacePanel } from "@/app/components/team-jam-panels";
import { EventSectionNav } from "@/app/components/event-section-nav";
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
      <main id="icerik" tabIndex={-1} className="site-shell">
        <section className="management-panel sign-in-panel">
          <h1>Takım çalışma alanına giriş</h1>
          <OrganizerSignInForm mode="applicant" eventSlug={slug} section="team" />
        </section>
      </main>
    );
  try {
    const data = await getTeamWorkspace(principal, slug, query.teamId);
    return (
      <main id="icerik" tabIndex={-1} className="site-shell">
        <EventSectionNav slug={slug} eventId={data.eventId} principal={principal} current="team" showApply={false} />
        <nav
          className="editor-links"
          style={{ paddingTop: "20px" }}
          aria-label="Sayfa bağlantıları"
        >
          <Link className="back-link" href={`/events/${slug}`}>
            Etkinliğe dön
          </Link>
        </nav>
        <TeamWorkspacePanel slug={slug} initial={data} />
      </main>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") return <main id="icerik" tabIndex={-1} className="site-shell"><h1>Bu bölüm size açık değil</h1><Link href={`/events/${slug}`}>Etkinliğe dön</Link></main>;
    throw error;
  }
}
