import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getJamMonitor } from "@/lib/jam/jam-service";
import { getSupportTickets } from "@/lib/jam/support-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import {
  JamManagementPanel,
  SupportManagementPanel,
} from "@/app/components/team-jam-panels";
import { OrganizerHeader } from "@/app/components/organizer-header";
import { isDemoTeacherMode } from "@/lib/demo/teacher-mode.mjs";
import { TeacherFinishJamButton } from "@/app/components/teacher-finish-jam-button";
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
      <OrganizerHeader authenticated={false} />
      <main id="icerik" tabIndex={-1} className="site-shell">
        <section className="management-panel sign-in-panel">
          <h1>Organizatör girişi</h1>
          <OrganizerSignInForm />
        </section>
      </main>
      </>
    );
  try {
    const [data, support] = await Promise.all([
      getJamMonitor(principal, slug),
      getSupportTickets(principal, slug),
    ]);
    return (
      <>
      <OrganizerHeader authenticated event={{ slug }} />
      <main id="icerik" tabIndex={-1} className="site-shell">
        <JamManagementPanel slug={slug} initial={data} />
        {isDemoTeacherMode() && <TeacherFinishJamButton slug={slug} />}
        <SupportManagementPanel slug={slug} initial={support} />
      </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") redirect("/organizer/events");
    throw error;
  }
}
