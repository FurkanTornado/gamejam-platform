import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { getTeamManagement } from "@/lib/teams/formation-service";
import { getCreativeInputs } from "@/lib/teams/input-service";
import { AppError } from "@/lib/errors/app-error";
import { OrganizerSignInForm } from "@/app/components/organizer-sign-in-form";
import { TeamManagementPanel } from "@/app/components/team-jam-panels";
import { OrganizerHeader } from "@/app/components/organizer-header";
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
    const [teams, inputs] = await Promise.all([
      getTeamManagement(principal, slug),
      getCreativeInputs(principal, slug),
    ]);
    return (
      <>
      <OrganizerHeader authenticated event={{ slug }} />
      <main id="icerik" tabIndex={-1} className="site-shell">
        <TeamManagementPanel
          slug={slug}
          initial={{
            ...teams,
            responses: inputs.responses,
            missing: inputs.missing,
          }}
        />
      </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") redirect("/organizer/events");
    throw error;
  }
}
