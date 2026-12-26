import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getSupportTickets } from "@/lib/jam/support-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import { SupportManagementPanel } from "@/app/components/team-jam-panels";
import { EventSectionNav } from "@/app/components/event-section-nav";
import { SignOutButton } from "@/app/components/sign-out-button";
import { SiteHeader } from "@/app/components/site-header";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params,
    principal = await getAuthenticatedPrincipal(await headers());
  if (!principal)
    return (
      <>
        <SiteHeader />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <h1>Etkinlik desteğine giriş</h1>
            <OrganizerSignInForm mode="applicant" eventSlug={slug} section="support" />
          </section>
        </main>
      </>
    );
  try {
    const support = await getSupportTickets(principal, slug);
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
              <Link className="back-link" href={`/events/${slug}/team`}>
                Takım alanı
              </Link>
              <EventSectionNav slug={slug} eventId={support.eventId} principal={principal} current="support" showApply={false} />
            </nav>
            <SignOutButton mode="applicant" eventSlug={slug} />
          </div>
          <SupportManagementPanel slug={slug} initial={support} />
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
