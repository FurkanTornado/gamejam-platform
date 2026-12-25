import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getJamMonitor } from "@/lib/jam/jam-service";
import { getSupportTickets } from "@/lib/jam/support-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import {
  JamManagementPanel,
  SupportManagementPanel,
} from "@/app/components/team-jam-panels";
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
      <main className="site-shell">
        <section className="management-panel sign-in-panel">
          <h1>Organizatör girişi</h1>
          <OrganizerSignInForm />
        </section>
      </main>
    );
  try {
    const [data, support] = await Promise.all([
      getJamMonitor(principal, slug),
      getSupportTickets(principal, slug),
    ]);
    return (
      <main className="site-shell">
        <nav
          className="editor-links"
          style={{ paddingTop: "20px" }}
          aria-label="Sayfa bağlantıları"
        >
          <Link className="back-link" href={`/organizer/events/${slug}`}>
            Etkinlik yönetimine dön
          </Link>
          <Link className="back-link" href={`/organizer/events/${slug}/teams`}>
            Takım yönetimi
          </Link>
          <Link className="back-link" href={`/events/${slug}/support`}>
            Destek talepleri
          </Link>
        </nav>
        <JamManagementPanel slug={slug} initial={data} />
        <SupportManagementPanel slug={slug} initial={support} />
      </main>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
}
