import { headers } from 'next/headers';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getLatestPublishedWinnerDestination } from '@/lib/jury/jury-service';
import { SiteHeaderClient } from '@/app/components/site-header-client';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export async function SiteHeader({
  winnerPage = false,
  winnerOverlay = false,
}: {
  winnerPage?: boolean;
  winnerOverlay?: boolean;
} = {}) {
  let authenticated = false;
  let winnerHref: string | null = null;
  const teacherDemo = isDemoTeacherMode();

  try {
    const requestHeaders = await headers();
    const [principal, destination] = await Promise.all([
      getAuthenticatedPrincipal(requestHeaders).catch(() => null),
      getLatestPublishedWinnerDestination().catch(() => null),
    ]);
    authenticated = Boolean(principal);
    winnerHref = destination;
  } catch {
    // The public header remains available while session or result storage recovers.
  }

  return (
    <SiteHeaderClient
      authenticated={authenticated}
      winnerHref={winnerHref}
      winnerPage={winnerPage}
      winnerOverlay={winnerOverlay && !teacherDemo}
    />
  );
}
